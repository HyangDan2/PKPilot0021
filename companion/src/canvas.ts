/**
 * Headless Canvas 2D for the companion (C-01, C-03).
 *
 * The renderer uses `skia-canvas`, which is the same Skia rasteriser Chromium
 * draws the preview with — CSS `font` stacks, `ctx.filter` blur, letter spacing
 * and every blend mode the scene engine uses behave the same way there as in the
 * Studio. Pixels leave the surface as raw RGBA (`toBufferSync('raw')`), which
 * can be piped straight into FFmpeg without an image encode.
 */

import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { Canvas, FontLibrary, Image } from 'skia-canvas';
import { registerImage } from '../../src/core/render/scene';
import { setTileCanvasFactory } from '../../src/core/render/effects';
import { runProcess } from './ffmpeg';

export interface Surface {
  canvas: Canvas;
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  /** Raw RGBA of the last drawn frame. */
  rgba(): Buffer;
}

export function createSurface(width: number, height: number): Surface {
  const canvas = new Canvas(width, height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  return {
    canvas,
    ctx,
    width,
    height,
    rgba: () => canvas.toBufferSync('raw') as Buffer,
  };
}

/**
 * Gives the shared render path a canvas for the grain tile. Without this the
 * grain effect — part of several templates — is skipped headlessly and the
 * export would differ from the preview.
 */
export function installGrainSurface(): void {
  setTileCanvasFactory((width, height) => {
    const canvas = new Canvas(width, height);
    return canvas as unknown as { width: number; height: number; getContext(type: '2d'): CanvasRenderingContext2D | null };
  });
}

// ── fonts ──────────────────────────────────────────────────────────────────

const FONT_FAMILIES: Array<{ family: string; match: RegExp }> = [
  { family: 'Pretendard', match: /pretendard/i },
  { family: 'Noto Sans KR', match: /notosanskr|notosanscjk/i },
  { family: 'Noto Sans', match: /^notosans[-_]?(regular|bold|medium|black|light)?\.(ttf|otf)$/i },
  { family: 'Inter', match: /inter[-_]/i },
  { family: 'Georgia', match: /georgia/i },
  // The scene's own fallbacks: the preview resolves these through the browser's
  // font stack, so the headless surface must resolve them the same way instead
  // of falling back to a serif default.
  { family: 'system-ui', match: /notosans[-_]?regular|notosanskr/i },
  { family: 'sans-serif', match: /notosans[-_]?regular|notosanskr/i },
];

function collectFontFiles(dir: string, depth = 0, out: string[] = []): string[] {
  if (depth > 3) return out;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) collectFontFiles(path, depth + 1, out);
    else if (['.ttf', '.otf', '.ttc'].includes(extname(entry.name).toLowerCase()) && out.length < 400) out.push(path);
  }
  return out;
}

export interface FontReport {
  registered: Array<{ family: string; files: number }>;
  families: string[];
}

/**
 * Registers family names the scene templates ask for. Without this a machine
 * that only ships a Latin font renders Korean lyrics as tofu, which would be a
 * preview/render difference invisible until export.
 */
export function registerFonts(dirs: string[]): FontReport {
  const files = dirs.filter((dir) => existsSync(dir)).flatMap((dir) => collectFontFiles(dir));
  const registered: Array<{ family: string; files: number }> = [];
  for (const { family, match } of FONT_FAMILIES) {
    const hits = files.filter((file) => match.test(file.split('/').pop() ?? ''));
    if (!hits.length) continue;
    try {
      FontLibrary.use(family, hits);
      registered.push({ family, files: hits.length });
    } catch {
      /* a broken font file must not stop the render */
    }
  }
  return { registered, families: [...FontLibrary.families] };
}

// ── images ─────────────────────────────────────────────────────────────────

const imageCache = new Map<string, Image>();

/** Loads a data URL or file path into a Canvas image (cached by source). */
export async function loadImage(src: string): Promise<Image | null> {
  if (!src) return null;
  const cached = imageCache.get(src);
  if (cached) return cached;
  const image = new Image();
  try {
    if (src.startsWith('data:')) {
      const comma = src.indexOf(',');
      const meta = src.slice(5, comma);
      const payload = src.slice(comma + 1);
      const bytes = meta.includes('base64') ? Buffer.from(payload, 'base64') : Buffer.from(decodeURIComponent(payload));
      image.src = bytes;
    } else if (existsSync(src)) {
      image.src = readFileSync(src);
    } else {
      return null;
    }
    imageCache.set(src, image);
    // The scene's own cache keys by the URL the project stores.
    registerImage(src, image as unknown as CanvasImageSource);
    return image;
  } catch {
    return null;
  }
}

/** Drops image memory once a job is finished. */
export function clearImageCache(): void {
  imageCache.clear();
}

// ── background video ───────────────────────────────────────────────────────

export interface VideoInfo {
  width: number;
  height: number;
  fps: number;
  duration: number;
  path: string;
}

/** Writes a data URL / project URL to a temp file FFmpeg can read. */
export function materializeVideo(source: string, targetPath: string): string | null {
  try {
    if (source.startsWith('blob:') || source.startsWith('http:') || source.startsWith('https:')) return null;
    if (source.startsWith('data:')) {
      const comma = source.indexOf(',');
      const meta = source.slice(5, comma);
      const payload = source.slice(comma + 1);
      const bytes = meta.includes('base64') ? Buffer.from(payload, 'base64') : Buffer.from(decodeURIComponent(payload));
      writeFileSync(targetPath, bytes);
      return targetPath;
    }
    if (existsSync(source)) return source;
    return null;
  } catch {
    return null;
  }
}

export async function probeVideo(ffprobe: string | null, file: string): Promise<VideoInfo | null> {
  if (!ffprobe) return null;
  const result = await runProcess(
    ffprobe,
    ['-v', 'error', '-select_streams', 'v:0', '-print_format', 'json', '-show_streams', '-show_format', file],
    { timeoutMs: 30_000 },
  );
  if (result.code !== 0) return null;
  try {
    const parsed = JSON.parse(result.stdout) as {
      streams?: Array<{ width?: number; height?: number; avg_frame_rate?: string; r_frame_rate?: string }>;
      format?: { duration?: string };
    };
    const stream = parsed.streams?.[0];
    if (!stream?.width || !stream.height) return null;
    const [num, den] = (stream.avg_frame_rate ?? '30/1').split('/').map(Number);
    return {
      width: stream.width,
      height: stream.height,
      fps: den ? num / den : 30,
      duration: Number(parsed.format?.duration ?? 0),
      path: file,
    };
  } catch {
    return null;
  }
}

/**
 * Sequential frame reader for the background-video layer.
 *
 * Frames are decoded once, in order, at the render frame rate: the render loop
 * walks time forward, so a single FFmpeg process can feed it frame by frame.
 * A backwards jump (or a big forward gap) restarts the decoder at that moment,
 * which is the only case that costs a seek.
 */
export class VideoFrameReader {
  private child: ReturnType<typeof spawn> | null = null;
  private pending: Buffer = Buffer.alloc(0);
  private lastFrame = -1;
  private closed = false;
  private surface: Surface;
  /** Frame bytes, used to bound how far ahead the decoder may run. */
  private frameSize = 0;
  private paused = false;

  constructor(private readonly ffmpeg: string, private readonly info: VideoInfo, fps: number) {
    this.fps = fps;
    this.surface = createSurface(info.width, info.height);
    this.frameSize = info.width * info.height * 4;
  }

  private fps: number;

  private async start(atSecond: number): Promise<void> {
    await this.stop();
    const args = [
      '-hide_banner', '-loglevel', 'error',
      '-ss', Math.max(0, atSecond).toFixed(4),
      '-i', this.info.path,
      '-an', '-sn',
      '-vf', `fps=${this.fps}`,
      '-f', 'rawvideo', '-pix_fmt', 'rgba',
      'pipe:1',
    ];
    const child = spawn(this.ffmpeg, args, { stdio: ['ignore', 'pipe', 'ignore'] });
    this.child = child;
    this.pending = Buffer.alloc(0);
    child.stdout.on('data', (chunk: Buffer) => {
      this.pending = this.pending.length ? Buffer.concat([this.pending, chunk]) : chunk;
      // A decoder that is asked for 8 MB frames produces them far faster than the
      // scene is drawn; without backpressure the buffer grew without limit and
      // the render appeared to hang (D-02 background video).
      if (!this.paused && this.pending.length > this.frameSize * 3) {
        this.paused = true;
        child.stdout.pause();
      }
    });
    child.on('close', () => {
      if (this.child === child) this.child = null;
    });
  }

  private async readOne(timeoutMs = 8000): Promise<Buffer | null> {
    const size = this.info.width * this.info.height * 4;
    const deadline = Date.now() + timeoutMs;
    while (this.pending.length < size) {
      if (!this.child) return null;
      if (Date.now() > deadline) return null;
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 4));
    }
    const frame = this.pending.subarray(0, size);
    this.pending = this.pending.subarray(size);
    if (this.paused && this.pending.length < this.frameSize * 2) {
      this.paused = false;
      const stream = this.child?.stdout;
      stream?.resume();
    }
    return Buffer.from(frame);
  }

  /** Frame for render frame index `index` (master clock, video is looped). */
  async frameAt(frameIndex: number): Promise<Canvas | null> {
    if (this.closed) return null;
    const needsRestart = this.lastFrame < 0 || frameIndex < this.lastFrame || frameIndex > this.lastFrame + 90;
    if (needsRestart) {
      const seconds = this.info.duration > 0 ? (frameIndex / this.fps) % this.info.duration : frameIndex / this.fps;
      await this.start(seconds);
      this.lastFrame = frameIndex;
    } else {
      for (let skip = this.lastFrame + 1; skip < frameIndex; skip += 1) {
        const dropped = await this.readOne();
        if (!dropped) break;
      }
      this.lastFrame = frameIndex;
    }
    const raw = await this.readOne();
    if (!raw) return null;
    const ctx = this.surface.ctx;
    // skia-canvas has no global ImageData, so the frame is built through the
    // surface's own allocator (D-02: a background video used to abort the export
    // with "ImageData is not defined").
    const image = ctx.createImageData(this.info.width, this.info.height);
    image.data.set(new Uint8ClampedArray(raw.buffer, raw.byteOffset, raw.length));
    ctx.putImageData(image as unknown as globalThis.ImageData, 0, 0);
    return this.surface.canvas;
  }

  async stop(): Promise<void> {
    const child = this.child;
    this.child = null;
    if (!child) return;
    child.kill('SIGKILL');
    await new Promise((resolvePromise) => {
      if (child.exitCode !== null) return resolvePromise(null);
      child.once('close', () => resolvePromise(null));
      setTimeout(() => resolvePromise(null), 1000);
    });
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.stop();
  }
}

/** File size helper used by the progress reporter. */
export function fileSize(path: string): number {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}
