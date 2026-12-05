/**
 * Background-video frame source for the offline renderer (RC2, WO-RC2-01).
 *
 * The render walks the master timeline forward one frame at a time, so the
 * video does not need random access: it needs the frame at `t`, then at
 * `t + 1/fps`, and so on. One persistent FFmpeg process decodes the clip in
 * order (`-ss` to the first needed frame, `-vf fps=<render fps>`) and writes raw
 * RGBA frames to stdout; frame *k* of that stream is the picture at
 * `seek + k / fps`, which is exactly how `videoSampleAt` computed the moment.
 *
 * Deliberate properties (the RC1 failure mode is written next to each):
 *
 *  - one process per continuous run, never one per frame — a `-ss` seek only
 *    happens at a discontinuity (loop wrap, backwards jump, a jump larger than
 *    the look-ahead window);
 *  - frames are read one at a time and the pipe is paused once a couple of
 *    frames are buffered, so memory stays flat on a 60-minute render and the
 *    decoder cannot run away from the scene renderer;
 *  - all frames are RGBA on stdout, never PNG files on disk: no pre-extraction,
 *    no per-frame encode;
 *  - the clip's own audio is never decoded (`-an`), so a background video can
 *    never leak a second audio track into the mix;
 *  - every argument is built here from validated numbers and an enumerated
 *    pixel format; no shell string, no caller-supplied filter graph.
 */

import { spawn } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { companionPublicDir } from './config';
import { Canvas } from 'skia-canvas';
import { sourceFrameIndex } from '../../src/core/render/videoTiming';
import { runProcess } from './ffmpeg';

export interface VideoInfo {
  width: number;
  height: number;
  fps: number;
  duration: number;
  path: string;
  codec: string | null;
}

/** How many decoded frames may wait in the buffer before the pipe is paused. */
const MAX_BUFFERED_FRAMES = 2;
/** A jump further ahead than this restarts the decoder instead of decoding through. */
const MAX_SKIP_SECONDS = 0.75;
/** Data URLs are project content, but not an excuse to write a 4 GB temp file. */
export const MAX_VIDEO_BYTES = 512 * 1024 * 1024;

export class VideoSourceError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
  }
}

// ── source resolution (untrusted project input) ────────────────────────────

export interface MaterializeOptions {
  /** Folder the person picked as the audio folder; relative names resolve here. */
  mediaDirectory: string;
  /** Scratch directory for a decoded data URL. */
  tempDir: string;
  /** Logical name used for the temp file (already checked by the caller). */
  name: string;
}

/**
 * Turns the layer's `videoUrl` into a file FFmpeg may open.
 *
 * Three shapes are accepted, and nothing else:
 *  - `data:` — the Studio stored the clip in the project; written to scratch.
 *  - a bare file name or a relative path — resolved inside the media folder the
 *    person chose (same rule as audio: `../../etc/passwd` is reduced to a name).
 *  - an absolute path — accepted only when it is inside that media folder.
 *
 * `blob:` and `http(s):` are refused: the companion does not fetch the network
 * and a blob URL from another process means nothing here.
 */
export function materializeBackgroundVideo(source: string | null | undefined, options: MaterializeOptions): string {
  if (!source || typeof source !== 'string') throw new VideoSourceError('the background video layer has no clip', 'video-missing');
  if (source.startsWith('blob:') || source.startsWith('http:') || source.startsWith('https:')) {
    throw new VideoSourceError('the background video URL cannot be read by the companion (use a file in the media folder)', 'video-url');
  }
  if (source.startsWith('data:')) {
    const comma = source.indexOf(',');
    if (comma < 0) throw new VideoSourceError('the background video data URL is malformed', 'video-data');
    const meta = source.slice(5, comma);
    const payload = source.slice(comma + 1);
    const bytes = meta.includes('base64') ? Buffer.from(payload, 'base64') : Buffer.from(decodeURIComponent(payload));
    if (!bytes.length) throw new VideoSourceError('the background video data URL is empty', 'video-data');
    if (bytes.length > MAX_VIDEO_BYTES) throw new VideoSourceError('the background video is larger than the 512 MB limit', 'video-too-large');
    const ext = /video\/(mp4|webm|mov|m4v|ogv)/i.exec(meta)?.[1]?.toLowerCase() ?? 'mp4';
    // The byte length in the name keeps two different clips from sharing one
    // scratch file when two jobs run at once; the same clip reuses the path.
    const stem = (options.name ?? 'background-video').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'background-video';
    const target = `${options.tempDir}/${stem}-${bytes.length}.${ext}`;
    writeFileSync(target, bytes);
    return target;
  }
  // FIX-06 — a bundled sample clip is stored as the app-relative URL
  // (`/PKPilot0021/samples/videos/aurora-motion.mp4`); the companion ships with
  // the same file inside public/samples/videos, so it opens that copy instead of
  // failing "not found in the media folder".
  const bundled = bundledSampleVideo(source);
  if (bundled) return bundled;
  const name = source.split(/[\\/]/).pop() ?? '';
  if (!name || name === '.' || name === '..') throw new VideoSourceError('the background video file name is not usable', 'video-path');
  const direct = `${options.mediaDirectory}/${name}`;
  if (existsSync(direct)) return direct;
  // An absolute path is only honoured inside the chosen media folder.
  if (source.startsWith('/') && existsSync(source)) {
    const relative = source.slice(options.mediaDirectory.length);
    if (source.startsWith(`${options.mediaDirectory}/`) && !relative.includes('..')) return source;
  }
  throw new VideoSourceError(`the background video "${name}" was not found in the media folder`, 'video-missing');
}

/** The bundled clip a sample URL names, when this install carries it. */
export function bundledSampleVideo(source: string): string | null {
  const match = /(?:^|\/)samples\/videos\/([A-Za-z0-9._-]+\.(?:mp4|webm|mov|m4v|ogv))$/i.exec(source);
  if (!match) return null;
  const file = join(companionPublicDir(join('samples', 'videos')), match[1]);
  return existsSync(file) ? file : null;
}

// ── probing ────────────────────────────────────────────────────────────────

export async function probeBackgroundVideo(ffprobe: string | null, file: string): Promise<VideoInfo | null> {
  if (!ffprobe) return null;
  const result = await runProcess(
    ffprobe,
    ['-v', 'error', '-select_streams', 'v:0', '-print_format', 'json', '-show_streams', '-show_format', file],
    { timeoutMs: 60_000 },
  );
  if (result.code !== 0) return null;
  try {
    const parsed = JSON.parse(result.stdout) as {
      streams?: Array<{ width?: number; height?: number; avg_frame_rate?: string; r_frame_rate?: string; codec_name?: string; duration?: string }>;
      format?: { duration?: string };
    };
    const stream = parsed.streams?.[0];
    if (!stream?.width || !stream.height) return null;
    const [num, den] = (stream.avg_frame_rate ?? stream.r_frame_rate ?? '30/1').split('/').map(Number);
    const duration = Number(parsed.format?.duration ?? stream.duration ?? 0);
    return {
      width: stream.width,
      height: stream.height,
      fps: Number.isFinite(num) && Number.isFinite(den) && den > 0 ? num / den : 30,
      duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
      path: file,
      codec: stream.codec_name ?? null,
    };
  } catch {
    return null;
  }
}

/** Even dimensions only: H.264 and every scaler expect them. */
function even(value: number): number {
  return Math.max(2, Math.round(value / 2) * 2);
}

export interface DecodeTarget {
  width: number;
  height: number;
  scaled: boolean;
}

/** Keeps the decoded picture inside the composition; never upscales. */
export function decodeTarget(info: { width: number; height: number }, maxWidth: number, maxHeight: number): DecodeTarget {
  const width = Math.max(2, Math.floor(maxWidth));
  const height = Math.max(2, Math.floor(maxHeight));
  if (info.width <= width && info.height <= height) return { width: even(info.width), height: even(info.height), scaled: false };
  const scale = Math.min(width / info.width, height / info.height, 1);
  return { width: even(info.width * scale), height: even(info.height * scale), scaled: true };
}

// ── the streaming reader ───────────────────────────────────────────────────

export interface VideoSourceStats {
  restarts: number;
  framesRead: number;
  framesReused: number;
  framesSkipped: number;
  peakBufferedBytes: number;
}

export interface BackgroundVideoSourceOptions {
  ffmpeg: string;
  file: string;
  info: VideoInfo;
  /** Decoder output rate: the render frame rate. */
  fps: number;
  maxWidth: number;
  maxHeight: number;
}

/**
 * Decodes the frames one render needs, in order, from one FFmpeg process.
 * `frameAtSourceTime` returns a canvas holding that frame. Each frame gets its
 * own small canvas because skia accumulates `putImageData` damage on a reused
 * one: the read-back of the composer grew from 4 ms to 130 ms per frame and
 * resident memory to 1.6 GB before this changed. The previous frame's canvas is
 * disposed when the next one is built (after the scene has drawn and read it),
 * which keeps the process flat at two frames of pixel memory.
 */
export class BackgroundVideoSource {
  readonly stats: VideoSourceStats = { restarts: 0, framesRead: 0, framesReused: 0, framesSkipped: 0, peakBufferedBytes: 0 };
  readonly target: DecodeTarget;
  private child: ReturnType<typeof spawn> | null = null;
  private chunks: Buffer[] = [];
  private buffered = 0;
  private frameBytes: number;
  private lastIndex = -1;
  private liveCanvas: Canvas | null = null;
  private closed = false;
  private ended = false;
  private stderr = '';
  private waiters: Array<() => void> = [];

  constructor(private readonly options: BackgroundVideoSourceOptions) {
    this.target = decodeTarget(options.info, options.maxWidth, options.maxHeight);
    this.frameBytes = this.target.width * this.target.height * 4;
  }

  get info(): VideoInfo {
    return this.options.info;
  }

  get decodeFps(): number {
    return this.options.fps;
  }

  /** The canvas of the most recent frame (valid until the next decode). */
  get frame(): Canvas | null {
    return this.liveCanvas;
  }

  private filterGraph(): string {
    const { target } = this;
    const { info } = this.options;
    const fps = `fps=${this.options.fps}`;
    if (target.width === even(info.width) && target.height === even(info.height)) return fps;
    return `${fps},scale=${target.width}:${target.height}:flags=bicubic`;
  }

  /** Starts a decoder whose first frame is `index` on the source timeline. */
  private startAt(index: number): void {
    this.stopChild();
    const seek = Math.max(0, (index - 0.25) / this.options.fps);
    const args = [
      '-hide_banner', '-loglevel', 'error', '-nostdin',
      '-ss', seek.toFixed(6),
      '-i', this.options.file,
      '-an', '-sn', '-dn',
      '-vf', this.filterGraph(),
      '-f', 'rawvideo', '-pix_fmt', 'rgba',
      'pipe:1',
    ];
    const child = spawn(this.options.ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    this.child = child;
    this.chunks = [];
    this.buffered = 0;
    this.ended = false;
    this.stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      if (this.child !== child) return;
      this.chunks.push(chunk);
      this.buffered += chunk.length;
      if (this.buffered > this.stats.peakBufferedBytes) this.stats.peakBufferedBytes = this.buffered;
      if (this.buffered >= this.frameBytes * MAX_BUFFERED_FRAMES) child.stdout?.pause();
      this.wake();
    });
    child.stdout.on('close', () => {
      if (this.child === child) this.ended = true;
    });
    child.stderr.on('data', (chunk: Buffer) => {
      this.stderr = `${this.stderr}${chunk.toString()}`.slice(-4000);
    });
    child.on('close', () => {
      if (this.child !== child) return;
      this.ended = true;
      this.child = null;
      this.wake();
    });
    child.on('error', () => {
      if (this.child === child) this.ended = true;
      this.wake();
    });
    this.stats.restarts += 1;
    this.lastIndex = index - 1;
  }

  private wake(): void {
    const waiters = this.waiters;
    this.waiters = [];
    for (const resolvePromise of waiters) resolvePromise();
  }

  private waitFor(ms: number): Promise<void> {
    return new Promise((resolvePromise) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((entry) => entry !== waiter);
        resolvePromise();
      }, ms);
      const waiter = () => {
        clearTimeout(timer);
        resolvePromise();
      };
      this.waiters.push(waiter);
    });
  }

  private takeFrame(): Buffer | null {
    if (this.buffered < this.frameBytes) return null;
    const out = Buffer.allocUnsafe(this.frameBytes);
    let offset = 0;
    while (offset < this.frameBytes) {
      const head = this.chunks[0];
      const need = this.frameBytes - offset;
      const take = Math.min(head.length, need);
      head.copy(out, offset, 0, take);
      offset += take;
      if (take === head.length) this.chunks.shift();
      else this.chunks[0] = head.subarray(take);
    }
    this.buffered -= this.frameBytes;
    if (this.buffered < this.frameBytes) this.child?.stdout?.resume();
    return out;
  }

  private async readFrame(timeoutMs: number): Promise<Buffer | null> {
    const deadline = Date.now() + timeoutMs;
    while (this.buffered < this.frameBytes) {
      if (this.closed) return null;
      if (this.ended) return null;
      const left = deadline - Date.now();
      if (left <= 0) throw new VideoSourceError('the background video decoder stopped producing frames', 'video-stalled');
      await this.waitFor(Math.min(250, left));
    }
    return this.takeFrame();
  }

  private disposeCanvas(canvas: Canvas | null): void {
    if (!canvas) return;
    try {
      canvas.dispose();
    } catch {
      /* already released */
    }
  }

  private toCanvas(raw: Buffer): Canvas {
    this.disposeCanvas(this.liveCanvas);
    const surface = new Canvas(this.target.width, this.target.height, { gpu: false });
    const ctx = surface.getContext('2d') as unknown as CanvasRenderingContext2D;
    const image = ctx.createImageData(this.target.width, this.target.height);
    image.data.set(new Uint8ClampedArray(raw.buffer, raw.byteOffset, raw.length));
    ctx.putImageData(image as unknown as globalThis.ImageData, 0, 0);
    this.liveCanvas = surface;
    return surface;
  }

  /**
   * The frame at `sourceTime` seconds into the file.
   * Returns null only when the clip has no frame there (an empty file).
   */
  async frameAtSourceTime(sourceTime: number): Promise<Canvas | null> {
    if (this.closed) return null;
    const index = sourceFrameIndex(sourceTime, this.options.fps);
    if (this.liveCanvas && index === this.lastIndex) {
      this.stats.framesReused += 1;
      return this.liveCanvas;
    }
    const maxSkip = Math.max(2, Math.round(this.options.fps * MAX_SKIP_SECONDS));
    const behind = index <= this.lastIndex;
    const farAhead = index - this.lastIndex > maxSkip;
    if (!this.child || behind || farAhead) this.startAt(index);
    if (index > this.lastIndex + 1) this.stats.framesSkipped += index - this.lastIndex - 1;
    let raw: Buffer | null = null;
    let retried = false;
    while (this.lastIndex < index) {
      const frame = await this.readFrame(this.lastIndex < 0 ? 15_000 : 8_000);
      if (!frame) {
        this.stopChild();
        // A decoder that reached the end of the file just before the moment we
        // asked for (a clip whose last frame is a hair early) gets one fresh
        // seek at that moment instead of freezing on the previous picture.
        if (!retried) {
          retried = true;
          this.startAt(index);
          continue;
        }
        return this.liveCanvas;
      }
      this.stats.framesRead += 1;
      this.lastIndex += 1;
      raw = frame;
    }
    if (!raw) return this.liveCanvas;
    return this.toCanvas(raw);
  }

  /** Kills the decoder. Safe to call from a cancel handler. */
  stopChild(): void {
    const child = this.child;
    this.child = null;
    this.ended = true;
    this.chunks = [];
    this.buffered = 0;
    this.wake();
    if (!child) return;
    try {
      child.kill('SIGTERM');
    } catch {
      /* already gone */
    }
    setTimeout(() => {
      try {
        if (child.exitCode === null) child.kill('SIGKILL');
      } catch {
        /* already gone */
      }
    }, 1000).unref?.();
  }

  /** True while an FFmpeg decoder for this source is alive. */
  get running(): boolean {
    return Boolean(this.child && this.child.exitCode === null);
  }

  async close(): Promise<void> {
    this.closed = true;
    this.stopChild();
    this.disposeCanvas(this.liveCanvas);
    this.liveCanvas = null;
  }
}

/** Small helper used by diagnostics: size of a file, 0 when absent. */
export function videoFileSize(path: string): number {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

/** Reads the first bytes of a materialised clip (QA: confirm what was written). */
export function sniffVideoHeader(path: string): string {
  try {
    return readFileSync(path).subarray(0, 12).toString('hex');
  } catch {
    return '';
  }
}
