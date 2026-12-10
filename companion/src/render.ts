/**
 * The production renderer (C-03 … C-08).
 *
 * One job is: prepare media → mix the audio offline → walk the timeline frame by
 * frame → pipe raw RGBA into FFmpeg → verify the container → write the YouTube
 * package. Every step reports progress and can be cancelled; nothing is written
 * to the user's folder until the file verifies.
 *
 * Frames are never collected: the loop holds one RGBA buffer at a time and the
 * FFmpeg stdin backpressure decides the pace of rendering. That is what keeps a
 * 60-minute render flat in memory.
 */

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { copyFile, mkdir, rm, stat } from 'node:fs/promises';
import { statSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import type { Image } from 'skia-canvas';
import { buildTimeline, clipAt, type Timeline } from '../../src/core/audio/timeline';
import type { TrackClip } from '../../src/core/audio/types';
import { normalizationFor, renderMix, type MixPlan } from '../../src/core/audio/mixdown';
import type { ProjectState } from '../../src/core/project/types';
import type { BackgroundVideoLayer } from '../../src/core/scene/types';
import { compOf, type CompSize } from '../../src/core/scene/defaults';
import { renderFrame } from '../../src/core/render/frame';
import { frameSourcesAt, visualizerConfigOf, visualizerWarmup, type ClipAnalysisAudio } from '../../src/core/render/sources';
import { videoSampleAt } from '../../src/core/render/videoTiming';
import { layerActive } from '../../src/core/render/scene';
import type { VisualizerFrame } from '../../src/core/visualizer/frame';
import type { LrcLine } from '../../src/upstream/sona/LrcParser';
import { parseLrc } from '../../src/upstream/sona';
import {
  audioArgs,
  detectCapabilities,
  encoderArgs,
  ENCODERS,
  ffprobeJson,
  resolveTools,
  verifyOutput,
  type CapabilityReport,
  type EncoderId,
  type QualityPreset,
  type ToolPaths,
  type VerifyReport,
} from './ffmpeg';
import { decodePcm, extractArtwork, measurePeak, readLrcSidecar, toMono, wavInfo, WavWriter, type ClipPcm } from './audio';
import { clearImageCache, createSurface, installGrainSurface, loadImage, registerFonts, type Surface } from './canvas';
import { BackgroundVideoSource, materializeBackgroundVideo, probeBackgroundVideo } from './video';
import { safeMediaName, type CompanionConfig } from './config';
import { writePackage, type PackageResult } from './ytpackage';

// ── export profiles ────────────────────────────────────────────────────────

export type ExportPresetId = 'youtube-standard' | 'youtube-hq' | 'youtube-4k' | 'youtube-shorts' | 'social-square' | 'custom';
export type AspectPolicy = 'fit' | 'fill' | 'crop';

export interface ExportPreset {
  id: ExportPresetId;
  label: string;
  width: number;
  height: number;
  fps: 24 | 30 | 60;
  note: string;
}

export const EXPORT_PRESETS: ExportPreset[] = [
  { id: 'youtube-standard', label: 'YouTube Standard', width: 1920, height: 1080, fps: 30, note: '1080p30 · 16:9' },
  { id: 'youtube-hq', label: 'YouTube High Quality', width: 2560, height: 1440, fps: 30, note: '1440p30 · 16:9' },
  { id: 'youtube-4k', label: 'YouTube 4K', width: 3840, height: 2160, fps: 30, note: '2160p30 · 16:9' },
  { id: 'youtube-shorts', label: 'YouTube Shorts', width: 1080, height: 1920, fps: 30, note: '1080×1920 · 9:16' },
  { id: 'social-square', label: 'Social Square', width: 1080, height: 1080, fps: 30, note: '1080×1080 · 1:1' },
  { id: 'custom', label: 'Custom', width: 1920, height: 1080, fps: 30, note: '직접 지정' },
];

export interface ExportSettings {
  outputDirectory: string;
  fileName: string;
  preset: ExportPresetId;
  width: number;
  height: number;
  fps: number;
  quality: QualityPreset;
  encoder: 'auto' | EncoderId;
  aspectPolicy: AspectPolicy;
  youtubePackage: boolean;
  thumbnailTime: number | null;
  description: string;
  copyright: string;
  /**
   * Optional slice of the timeline. Long acceptance renders are measured in
   * segments because a single 60-minute run exceeds the session budget of the
   * machine that runs the QA; each segment is still a full render of that range.
   */
  segment?: { startSeconds: number; endSeconds: number } | null;
  /** Reuse an already mixed WAV instead of mixing again (segment runs). */
  mixPath?: string | null;
  /** Timeline second the reused mix starts at (0 for a full mix). */
  mixFrom?: number | null;
}

export interface ExportRequest {
  project: ProjectState;
  /** Directory holding the source audio files (matched by `TrackClip.fileName`). */
  mediaDirectory: string;
  /** Optional explicit clipId → file path map (relink). */
  mediaFiles?: Record<string, string>;
  /** Server-managed artwork snapshots, keyed by clip ID. */
  artworkFiles?: Record<string, string>;
  settings: ExportSettings;
}

export type JobPhase = 'pending' | 'preparing' | 'rendering' | 'encoding' | 'finalizing' | 'completed' | 'failed' | 'cancelled';

export interface RenderProgress {
  phase: JobPhase;
  message: string;
  framesDone: number;
  framesTotal: number;
  fps: number;
  elapsedMs: number;
  remainingMs: number | null;
  outputBytes: number;
  speed: number;
  peakMemoryMb: number;
}

export interface VideoDecodeReport {
  codec: string | null;
  duration: number;
  decodeWidth: number;
  decodeHeight: number;
  /** Decoder processes started: one per continuous run, one per loop wrap. */
  restarts: number;
  framesRead: number;
  framesReused: number;
  framesSkipped: number;
  peakBufferedBytes: number;
}

export interface RenderResult {
  phase: 'completed' | 'failed' | 'cancelled';
  outputPath: string | null;
  verify: VerifyReport | null;
  package: PackageResult | null;
  frames: number;
  durationSeconds: number;
  renderMs: number;
  encodeMs: number;
  totalMs: number;
  peakMemoryMb: number;
  /** CPU time used by the render process (user + system), for CPU utilisation. */
  cpuMs: number;
  encoder: EncoderId | null;
  /** Background-video decoder evidence, when the scene had a video layer. */
  video: VideoDecodeReport | null;
  fallbacks: Array<{ from: string; to: EncoderId; reason: string }>;
  error: string | null;
  warnings: string[];
  tempFiles: string[];
}

export class RenderError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
  }
}

export interface RenderHooks {
  onProgress?: (progress: RenderProgress) => void;
  onWarning?: (message: string) => void;
  isCancelled?: () => boolean;
  jobId: string;
}

// ── settings validation ────────────────────────────────────────────────────

export const MAX_FPS = 60;
export const MIN_FPS = 1;

/** Every value that reaches FFmpeg is checked here first (C-01). */
export function normalizeSettings(settings: ExportSettings): ExportSettings {
  const preset = EXPORT_PRESETS.find((entry) => entry.id === settings.preset) ?? EXPORT_PRESETS[0];
  const width = Math.round(Number(settings.width) || preset.width);
  const height = Math.round(Number(settings.height) || preset.height);
  if (width < 256 || width > 7680 || width % 2 !== 0) throw new RenderError(`invalid width ${width}`, 'invalid-width');
  if (height < 256 || height > 4320 || height % 2 !== 0) throw new RenderError(`invalid height ${height}`, 'invalid-height');
  const fps = Math.round(Number(settings.fps) || preset.fps);
  if (![24, 30, 60].includes(fps)) throw new RenderError(`invalid fps ${fps}`, 'invalid-fps');
  const quality = settings.quality;
  if (!['high', 'standard', 'small'].includes(quality)) throw new RenderError(`invalid quality ${quality}`, 'invalid-quality');
  const encoder = settings.encoder === 'auto' ? 'auto' : ENCODERS.find((entry) => entry.id === settings.encoder)?.id;
  if (!encoder) throw new RenderError(`unknown encoder ${settings.encoder}`, 'invalid-encoder');
  const aspectPolicy = settings.aspectPolicy;
  if (!['fit', 'fill', 'crop'].includes(aspectPolicy)) throw new RenderError(`invalid aspect policy ${aspectPolicy}`, 'invalid-aspect');
  let segment = settings.segment ?? null;
  if (segment) {
    const start = Number(segment.startSeconds);
    const end = Number(segment.endSeconds);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || start < 0) {
      throw new RenderError('invalid segment range', 'invalid-segment');
    }
    segment = { startSeconds: start, endSeconds: end };
  }
  return { ...settings, width, height, fps, encoder, aspectPolicy, quality, segment };
}

/** Rough output size for the Studio's "estimated size" line. */
export function estimateOutputBytes(durationSeconds: number, width: number, height: number, fps: number, quality: QualityPreset): number {
  const perPixel = { high: 0.09, standard: 0.055, small: 0.035 }[quality];
  const bits = width * height * fps * perPixel + 192_000;
  return Math.round((bits / 8) * Math.max(1, durationSeconds));
}

export function resolveOutputSize(settings: ExportSettings, project: ProjectState): { width: number; height: number; comp: CompSize; scaled: boolean; sameAspect: boolean } {
  const comp = compOf(project.aspect);
  const sameAspect = Math.abs(settings.width / settings.height - comp.width / comp.height) < 0.005;
  return { width: settings.width, height: settings.height, comp, scaled: true, sameAspect };
}

// ── media library ──────────────────────────────────────────────────────────

interface MediaEntry {
  file: string;
  pcm?: ClipPcm;
  art?: Image | null;
  lrc?: LrcLine[] | null;
}

export class MediaLibrary {
  private entries = new Map<string, MediaEntry>();
  private order: string[] = [];
  private pending = new Map<string, Promise<ClipPcm>>();

  constructor(
    private readonly ffmpeg: string,
    private readonly mediaDirectory: string,
    private readonly explicit: Record<string, string>,
    private readonly sampleRate: number,
    private readonly artworkFiles: Record<string, string> = {},
  ) {}

  fileFor(clip: TrackClip): string | null {
    // Project files are untrusted input: only a bare file name is ever joined
    // onto the media folder (D-04, path traversal).
    const name = safeMediaName(clip.fileName);
    const explicit = this.explicit[clip.id];
    if (explicit && existsSync(explicit)) {
      const rel = relative(this.mediaDirectory, explicit);
      if (rel && !rel.startsWith('..') && !isAbsolute(rel)) return explicit;
    }
    if (!name) return null;
    const direct = join(this.mediaDirectory, name);
    if (existsSync(direct)) return direct;
    const base = name.replace(/\.[^.\\/]+$/, '');
    for (const candidate of [base, `${base}.mp3`, `${base}.flac`, `${base}.m4a`, `${base}.wav`, `${base}.ogg`, `${base}.opus`]) {
      const path = join(this.mediaDirectory, candidate);
      if (existsSync(path)) return path;
    }
    return null;
  }

  missing(timeline: Timeline): string[] {
    return timeline.clips.filter((clip) => !this.fileFor(clip)).map((clip) => clip.fileName);
  }

  async pcm(clip: TrackClip): Promise<ClipPcm> {
    const cached = this.entries.get(clip.id)?.pcm;
    if (cached) return cached;
    const running = this.pending.get(clip.id);
    if (running) return running;
    const file = this.fileFor(clip);
    if (!file) throw new RenderError(`missing audio file for "${clip.title || clip.fileName}"`, 'missing-asset');
    const task = (async () => {
      const channels = await decodePcm(this.ffmpeg, file, this.sampleRate, 2);
      const peak = await measurePeak(this.ffmpeg, file);
      const frames = channels[0]?.length ?? 0;
      const pcm: ClipPcm = {
        sampleRate: this.sampleRate,
        channels,
        duration: frames / this.sampleRate,
        peak,
        normalization: normalizationFor(peak),
      };
      const entry = this.entries.get(clip.id) ?? { file };
      entry.pcm = pcm;
      this.entries.set(clip.id, entry);
      this.touch(clip.id);
      return pcm;
    })();
    this.pending.set(clip.id, task);
    try {
      return await task;
    } finally {
      this.pending.delete(clip.id);
    }
  }

  private touch(id: string): void {
    this.order = this.order.filter((entry) => entry !== id);
    this.order.push(id);
    while (this.order.length > 3) {
      const dropped = this.order.shift();
      if (dropped) {
        const entry = this.entries.get(dropped);
        if (entry) entry.pcm = undefined;
      }
    }
  }

  async artwork(clip: TrackClip, tempDir: string): Promise<Image | null> {
    const entry = this.entries.get(clip.id) ?? { file: this.fileFor(clip) ?? '' };
    this.entries.set(clip.id, entry);
    if (entry.art !== undefined) return entry.art;
    const artwork = this.artworkFiles[clip.id];
    if (artwork) {
      entry.art = await loadImage(artwork);
      return entry.art;
    }
    const file = this.fileFor(clip);
    if (!file) return null;
    const out = join(tempDir, `art-${clip.id}.png`);
    const ok = await extractArtwork(this.ffmpeg, file, out);
    entry.art = ok ? await loadImage(out) : null;
    return entry.art;
  }

  lrc(clip: TrackClip): LrcLine[] | null {
    const entry = this.entries.get(clip.id) ?? { file: this.fileFor(clip) ?? '' };
    this.entries.set(clip.id, entry);
    if (entry.lrc !== undefined) return entry.lrc;
    const file = this.fileFor(clip);
    const sidecar = file ? readLrcSidecar(file) : null;
    const text = sidecar ?? clip.lyrics ?? null;
    entry.lrc = text ? parseLrc(text).lines : null;
    return entry.lrc;
  }

  /** LRC lines by clip id, for the shared source resolver. */
  lrcById(clips: Map<string, TrackClip>, clipId: string): LrcLine[] | null {
    const clip = clips.get(clipId);
    return clip ? this.lrc(clip) : null;
  }

  analysisAudio(clipId: string): ClipAnalysisAudio | null {
    const pcm = this.entries.get(clipId)?.pcm;
    if (!pcm) return null;
    if (!pcm.mono) pcm.mono = toMono(pcm.channels);
    return { sampleRate: pcm.sampleRate, mono: pcm.mono };
  }

  clear(): void {
    this.entries.clear();
    this.order = [];
  }
}

// ── frame composition ──────────────────────────────────────────────────────

const DEFAULT_SAMPLE_RATE = 48000;

class Composer {
  private sceneSurface: Surface;
  private outSurface: Surface;

  constructor(
    private readonly output: { width: number; height: number },
    private readonly comp: CompSize,
    private readonly policy: AspectPolicy,
    private readonly sameAspect: boolean,
  ) {
    this.outSurface = createSurface(output.width, output.height);
    this.sceneSurface = createSurface(comp.width, comp.height);
  }

  draw(request: Parameters<typeof renderFrame>[1]): void {
    // An exported file never carries editor hints such as "NO ARTWORK".
    const frame = { ...request, showPlaceholders: false };
    if (this.sameAspect) {
      const scale = this.output.width / this.comp.width;
      const ctx = this.outSurface.ctx;
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      renderFrame(ctx, frame);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      return;
    }
    renderFrame(this.sceneSurface.ctx, frame);
    const ctx = this.outSurface.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, this.outSurface.width, this.outSurface.height);
    const scaleFit = Math.min(this.output.width / this.comp.width, this.output.height / this.comp.height);
    const scaleFill = Math.max(this.output.width / this.comp.width, this.output.height / this.comp.height);
    const scale = this.policy === 'fit' ? scaleFit : this.policy === 'crop' ? scaleFit : scaleFill;
    const drawW = this.comp.width * scale;
    const drawH = this.comp.height * scale;
    const x = (this.output.width - drawW) / 2;
    const y = (this.output.height - drawH) / 2;
    ctx.drawImage(this.sceneSurface.canvas as never, x, y, drawW, drawH);
  }

  rgba(): Buffer {
    return this.outSurface.rgba();
  }

  canvas() {
    return this.outSurface.canvas;
  }
}

// ── the runner ─────────────────────────────────────────────────────────────

export interface RendererEnvironment {
  config: CompanionConfig;
  tools: ToolPaths;
  capabilities: CapabilityReport;
}

export async function buildEnvironment(config: CompanionConfig): Promise<RendererEnvironment> {
  const tools = await resolveTools(config);
  if (!tools.ffmpeg) throw new RenderError('FFmpeg was not found. Install FFmpeg (or set FFMPEG) and start the companion again.', 'ffmpeg-missing');
  const capabilities = await detectCapabilities(tools);
  return { config, tools, capabilities };
}

function chooseEncoder(requested: 'auto' | EncoderId, capabilities: CapabilityReport): EncoderId {
  const verified = capabilities.encoders.filter((entry) => entry.verified);
  if (!verified.length) throw new RenderError('no verified H.264 encoder is available on this machine', 'no-encoder');
  if (requested === 'auto') {
    const preferred = verified.find((entry) => entry.id === capabilities.preferred);
    return (preferred?.id ?? verified[0].id) as EncoderId;
  }
  const match = verified.find((entry) => entry.id === requested);
  if (match) return match.id as EncoderId;
  throw new RenderError(`encoder ${requested} is not usable here (${capabilities.encoders.find((entry) => entry.id === requested)?.error ?? 'not verified'})`, 'encoder-unavailable');
}

function writeChunk(stream: NodeJS.WritableStream, chunk: Buffer): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const onError = (error: Error) => {
      stream.removeListener('drain', onDrain);
      reject(error);
    };
    const onDrain = () => {
      stream.removeListener('error', onError);
      resolvePromise();
    };
    stream.once('error', onError);
    if (stream.write(chunk)) {
      stream.removeListener('error', onError);
      resolvePromise();
    } else {
      stream.once('drain', onDrain);
    }
  });
}

function killTree(child: ChildProcessWithoutNullStreams | null): void {
  if (!child || child.exitCode !== null) return;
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
  }, 2000).unref?.();
}

export class RenderRunner {
  private activeChild: ChildProcessWithoutNullStreams | null = null;
  private activeVideo: BackgroundVideoSource | null = null;

  constructor(private readonly env: RendererEnvironment) {}

  /** Kills the running FFmpeg processes (cancel). The loop notices and unwinds. */
  abort(): void {
    killTree(this.activeChild);
    this.activeChild = null;
    // The video decoder is a second child process; cancelling must not leave it
    // decoding a clip nobody will watch (RC2 process cleanup).
    void this.activeVideo?.close();
    this.activeVideo = null;
  }

  async run(request: ExportRequest, hooks: RenderHooks): Promise<RenderResult> {
    const startedAt = Date.now();
    const settings = normalizeSettings(request.settings);
    const project = request.project;
    const timeline = buildTimeline(project.tracks);
    if (!timeline.clips.length) throw new RenderError('the project has no tracks to render', 'empty-timeline');
    const warnings: string[] = [];
    const fallbacks: Array<{ from: string; to: EncoderId; reason: string }> = [];
    const tempFiles: string[] = [];
    const tempDir = join(this.env.config.tempDir, hooks.jobId);
    let videoSource: BackgroundVideoSource | null = null;
    const videoReport = (): VideoDecodeReport | null =>
      videoSource
        ? {
            codec: videoSource.info.codec,
            duration: videoSource.info.duration,
            decodeWidth: videoSource.target.width,
            decodeHeight: videoSource.target.height,
            ...videoSource.stats,
          }
        : null;
    const peakMemoryMb = { value: 0 };
    const cpuStart = process.cpuUsage();
    const sampleMemory = () => {
      const used = process.memoryUsage();
      const mb = Math.round((used.rss / (1024 * 1024)) * 10) / 10;
      if (mb > peakMemoryMb.value) peakMemoryMb.value = mb;
    };

    const progress = (phase: JobPhase, message: string, extra: Partial<RenderProgress> = {}) => {
      sampleMemory();
      hooks.onProgress?.({
        phase,
        message,
        framesDone: 0,
        framesTotal: 0,
        fps: 0,
        elapsedMs: Date.now() - startedAt,
        remainingMs: null,
        outputBytes: 0,
        speed: 0,
        peakMemoryMb: peakMemoryMb.value,
        ...extra,
      });
    };

    let outputPath: string | null = null;
    let partialPath: string | null = null;
    try {
      await mkdir(tempDir, { recursive: true });
      progress('preparing', 'Preparing media and audio mix');

      installGrainSurface();
      const fonts = registerFonts(this.env.config.fontDirs);
      if (!fonts.registered.length) warnings.push('no template font was found; text falls back to the system default');

      const library = new MediaLibrary(
        this.env.tools.ffmpeg!,
        request.mediaDirectory,
        request.mediaFiles ?? {},
        DEFAULT_SAMPLE_RATE,
        request.artworkFiles,
      );
      const missing = library.missing(timeline);
      if (missing.length) throw new RenderError(`missing audio files: ${missing.join(', ')}`, 'missing-asset');

      // ── audio: offline mix to a float WAV, blocked and streamed ──────────
      const reuseMix = settings.mixPath && existsSync(settings.mixPath) ? settings.mixPath : null;
      const wavPath = reuseMix ?? join(tempDir, 'mix.wav');
      if (!reuseMix) tempFiles.push(wavPath);
      const mixStarted = Date.now();
      let mixPeak = 0;
      if (reuseMix) {
        const info = wavInfo(reuseMix);
        const mixFrom = settings.mixFrom ?? 0;
        const needed = (settings.segment ? settings.segment.endSeconds : timeline.total) - mixFrom;
        if (!info) throw new RenderError(`reused mix ${reuseMix} is not a readable WAV`, 'bad-mix');
        if (info.duration + 0.05 < needed) {
          throw new RenderError(`the reused mix covers ${info.duration.toFixed(2)}s from ${mixFrom}s but this render needs ${needed.toFixed(2)}s`, 'bad-mix');
        }
        warnings.push(`audio reused from ${reuseMix}`);
      }
      else {
      const writer = new WavWriter(wavPath, 2, DEFAULT_SAMPLE_RATE);
      await writer.open();
      await renderMix(
        timeline.clips,
        { sampleRate: DEFAULT_SAMPLE_RATE, channels: 2 },
        {
          write: async (block, frames) => {
            if (hooks.isCancelled?.()) throw new RenderError('cancelled', 'cancelled');
            await writer.writeBlock(block, frames);
          },
        },
        async (clip) => {
          const pcm = await library.pcm(clip);
          const normalization = project.normalize ? pcm.normalization : 1;
          mixPeak = Math.max(mixPeak, pcm.peak);
          return { channels: pcm.channels, sampleRate: pcm.sampleRate, normalization };
        },
        {
          onProgress: (done, total) => {
            if (hooks.isCancelled?.()) throw new RenderError('cancelled', 'cancelled');
            progress('preparing', `Mixing audio ${Math.round((done / Math.max(1, total)) * 100)}%`);
          },
        },
      );
      const wav = await writer.close();
      if (mixPeak > 0.999) warnings.push(`mix peak ${mixPeak.toFixed(3)} is at full scale; consider a quieter track volume`);
      if (!wav.frames) throw new RenderError('the audio mix is empty', 'empty-audio');
      }
      const mixMs = Date.now() - mixStarted;

      // ── background video frame source (RC2, WO-RC2-01) ──────────────────
      // One streaming decoder feeds the scene in timeline order. The clip's own
      // audio is never decoded; the mix stays the only audio track.
      const videoSetup = await this.openBackgroundVideo({
        project,
        mediaDirectory: request.mediaDirectory,
        tempDir,
        fps: settings.fps,
        comp: compOf(project.aspect),
        warnings,
      });
      videoSource = videoSetup?.source ?? null;
      this.activeVideo = videoSource;
      if (videoSetup) tempFiles.push(...videoSetup.tempFiles);
      const videoFrameAt = async (time: number): Promise<CanvasImageSource | null> => {
        const layer = videoSetup?.layer ?? null;
        if (!videoSource || !layer) return null;
        if (!layerActive(layer, time, timeline.total)) return null;
        const sample = videoSampleAt(layer.data, time, layer.start, videoSource.info.duration);
        if (!sample.active) return null;
        const canvas = await videoSource.frameAtSourceTime(sample.sourceTime);
        return (canvas as unknown as CanvasImageSource) ?? null;
      };
      if (videoSetup) {
        warnings.push(
          `background video decoded at ${videoSetup.source.target.width}x${videoSetup.source.target.height} (${videoSetup.source.info.codec ?? 'unknown'} ${videoSetup.source.info.duration.toFixed(2)}s, trim ${videoSetup.layer.data.trimStart.toFixed(2)}–${(videoSetup.layer.data.trimEnd || videoSetup.source.info.duration).toFixed(2)}s, ${videoSetup.layer.data.playbackRate}x)`,
        );
      }
      const backgroundImage = await (async () => {
        const layer = project.layers.find((item) => item.type === 'background-image');
        if (layer && layer.type === 'background-image' && layer.data.kind === 'image' && layer.data.imageUrl) {
          return loadImage(layer.data.imageUrl);
        }
        return null;
      })();

      const clipById = new Map(timeline.clips.map((clip) => [clip.id, clip as TrackClip]));
      const artworkByClip = new Map<string, Image | null>();
      const artworkFor = async (time: number) => {
        const clip = clipAt(timeline, time);
        if (!clip) return null;
        if (!artworkByClip.has(clip.id)) artworkByClip.set(clip.id, await library.artwork(clip, tempDir));
        return artworkByClip.get(clip.id) ?? null;
      };

      // ── encoder + output ────────────────────────────────────────────────
      const duration = timeline.total;
      const segment = settings.segment ?? null;
      const segmentStart = segment ? segment.startSeconds : 0;
      const segmentEnd = segment ? Math.min(segment.endSeconds, duration) : duration;
      const segmentDuration = Math.max(0.1, segmentEnd - segmentStart);
      const startFrame = Math.round(segmentStart * settings.fps);
      const framesTotal = Math.max(1, Math.round(segmentEnd * settings.fps) - startFrame);
      const encoder = chooseEncoder(settings.encoder, this.env.capabilities);
      const outputSize = resolveOutputSize(settings, project);
      if (!outputSize.sameAspect) warnings.push(`project aspect ${project.aspect} differs from ${settings.width}x${settings.height}; ${settings.aspectPolicy} policy applied`);
      const composer = new Composer({ width: outputSize.width, height: outputSize.height }, outputSize.comp, settings.aspectPolicy, outputSize.sameAspect);

      const outputDirectory = settings.outputDirectory;
      await mkdir(outputDirectory, { recursive: true });
      const finalPath = join(outputDirectory, `${settings.fileName}.mp4`);
      partialPath = join(outputDirectory, `.${settings.fileName}.partial.mp4`);

      const runEncode = async (useEncoder: EncoderId): Promise<{ code: number; stderr: string; lastProgress: string }> => {
        const args = [
          '-y', '-hide_banner', '-loglevel', 'error', '-nostats',
          '-f', 'rawvideo', '-pix_fmt', 'rgba',
          '-s', `${outputSize.width}x${outputSize.height}`,
          '-r', String(settings.fps), '-i', 'pipe:0',
          ...(() => {
            const seek = Math.max(0, segmentStart - (reuseMix ? settings.mixFrom ?? 0 : 0));
            return seek > 1e-4 ? ['-ss', seek.toFixed(4)] : [];
          })(),
          '-i', wavPath,
          '-map', '0:v:0', '-map', '1:a:0',
          ...encoderArgs(ENCODERS.find((entry) => entry.id === useEncoder)!, settings.quality, outputSize.width, outputSize.height, settings.fps),
          ...audioArgs(settings.quality),
          // The raw-video pipe ends after framesTotal frames. Trim the WAV
          // independently so older FFmpeg muxers can flush the AAC tail.
          '-af', `atrim=duration=${segmentDuration.toFixed(6)}`,
          '-metadata', `title=${project.name}`,
          '-metadata', 'comment=Created with SONALUX / HD2Lab',
          '-movflags', '+faststart',
          '-f', 'mp4', partialPath!,
        ];
        const child = spawn(this.env.tools.ffmpeg!, args, { stdio: ['pipe', 'pipe', 'pipe'] });
        this.activeChild = child;
        let stderr = '';
        let lastProgress = '';
        child.stdout.on('data', () => {});
        child.stderr.on('data', (chunk: Buffer) => {
          stderr += chunk.toString();
          if (stderr.length > 48_000) stderr = stderr.slice(-32_000);
          const lines = stderr.split('\n').filter(Boolean);
          lastProgress = lines[lines.length - 1] ?? lastProgress;
        });
        const done = new Promise<number>((resolvePromise) => child.on('close', (code) => resolvePromise(code ?? -1)));
        const profile = process.env.LJOMA_PROFILE === '1'
          ? { sources: 0, draw: 0, rgba: 0, write: 0, artwork: 0, frames: 0 }
          : null;
        const t0 = Date.now();
        let framesDone = 0;
        let previousFrame: VisualizerFrame | null = null;
        let lastReport = 0;
        let lastBytes = 0;

        try {
          // Warm the smoothing chain before the segment's first frame so a
          // segment boundary is not visible as a visualizer jump.
          const preRoll = segment ? Math.round(1.5 * settings.fps) : 0;
          for (let index = -preRoll; index < framesTotal; index += 1) {
            if (hooks.isCancelled?.()) {
              killTree(child);
              throw new RenderError('cancelled', 'cancelled');
            }
            const absoluteFrame = startFrame + index;
            const time = Math.max(0, absoluteFrame / settings.fps);
            const emitting = index >= 0;
            // Prefetch the next track's PCM a little before the boundary so the
            // decode does not stall the frame loop.
            const upcoming = timeline.clips.find((clip) => clip.start > time && clip.start - time < 12);
            if (upcoming) library.pcm(upcoming).catch(() => undefined);

            const pSources = profile ? performance.now() : 0;
            const sources = frameSourcesAt(
              project,
              timeline,
              (id) => library.analysisAudio(id),
              (id) => library.lrcById(clipById, id),
              time,
              previousFrame,
            );
            previousFrame = sources.visualizer;
            if (profile) profile.sources += performance.now() - pSources;

            // RC2: the scene draws the decoded frame of this moment exactly as
            // the preview draws the element's frame (same `videoSampleAt`).
            const videoFrame = videoSource ? await videoFrameAt(time) : null;
            const pDraw = profile ? performance.now() : 0;
            composer.draw({
              project,
              time,
              duration,
              visualizer: sources.visualizer,
              lyrics: sources.lyrics,
              tokens: sources.tokens,
              artwork: (await artworkFor(time)) as unknown as CanvasImageSource | null,
              background: backgroundImage as unknown as CanvasImageSource | null,
              backgroundVideo: videoFrame as unknown as CanvasImageSource | null,
              analysis: sources.analysis,
            });

            if (profile) profile.draw += performance.now() - pDraw;
            if (!emitting) continue;
            const pRgba = profile ? performance.now() : 0;
            const rgba = composer.rgba();
            if (profile) {
              profile.rgba += performance.now() - pRgba;
              profile.frames += 1;
            }
            const pWrite = profile ? performance.now() : 0;
            await writeChunk(child.stdin, rgba);
            if (profile) profile.write += performance.now() - pWrite;
            framesDone += 1;

            const now = Date.now();
            if (now - lastReport >= 500) {
              lastReport = now;
              const elapsed = (now - t0) / 1000;
              const fps = framesDone / Math.max(0.001, elapsed);
              try {
                const bytes = (await stat(partialPath!)).size;
                lastBytes = bytes;
              } catch {
                /* file not created yet */
              }
              hooks.onProgress?.({
                phase: 'encoding',
                message: lastProgress || 'Encoding',
                framesDone,
                framesTotal,
                fps: Math.round(fps * 10) / 10,
                elapsedMs: Date.now() - startedAt,
                remainingMs: fps > 0 ? Math.round(((framesTotal - framesDone) / fps) * 1000) : null,
                outputBytes: lastBytes,
                speed: Math.round(fps * 10) / 10,
                peakMemoryMb: peakMemoryMb.value,
              });
            }
          }
          child.stdin.end();
          const code = await done;
          if (profile && profile.frames) {
            const per = (value: number) => +(value / profile.frames).toFixed(2);
            process.stderr.write(
              `profile ms/frame — sources ${per(profile.sources)} · draw ${per(profile.draw)} · rgba ${per(profile.rgba)} · pipe ${per(profile.write)}\n`,
            );
          }
          return { code, stderr, lastProgress };
        } catch (error) {
          killTree(child);
          // A pipe failure is almost always FFmpeg having exited; its last words
          // are the only useful explanation for the user.
          const detail = stderr.split('\n').filter(Boolean).slice(-3).join(' | ');
          const message = error instanceof Error ? error.message : String(error);
          throw new RenderError(detail ? `${message} (ffmpeg: ${detail})` : message, error instanceof RenderError ? error.code : 'encode-failed');
        } finally {
          this.activeChild = null;
        }
      };

      progress('rendering', `Rendering ${framesTotal} frames at ${settings.fps} fps`);
      if (!process.env.LJOMA_SUPPRESS_FCM) process.env.LJOMA_SUPPRESS_FCM = '1';
      let encodeResult = await runEncode(encoder);
      if (encodeResult.code !== 0) {
        const reason = encodeResult.stderr.split('\n').filter(Boolean).slice(-1)[0] ?? `exit ${encodeResult.code}`;
        const fallback = this.env.capabilities.encoders.find((entry) => entry.verified && entry.kind === 'software' && entry.id !== encoder);
        if (!fallback) throw new RenderError(`FFmpeg failed: ${reason}`, 'encode-failed');
        fallbacks.push({ from: encoder, to: fallback.id as EncoderId, reason });
        warnings.push(`encoder ${encoder} failed (${reason}); retried with ${fallback.id}`);
        progress('rendering', `Encoder fallback → ${fallback.label}`);
        encodeResult = await runEncode(fallback.id as EncoderId);
      }
      if (encodeResult.code !== 0) {
        throw new RenderError(`FFmpeg failed: ${encodeResult.stderr.split('\n').filter(Boolean).slice(-1)[0] ?? `exit ${encodeResult.code}`}`, 'encode-failed');
      }

      progress('finalizing', 'Verifying container');
      const verify = await verifyOutput(this.env.tools.ffprobe, partialPath, {
        width: outputSize.width,
        height: outputSize.height,
        fps: settings.fps,
        duration: segmentDuration,
        frames: framesTotal,
      });
      if (!verify.ok) {
        await rm(partialPath, { force: true });
        throw new RenderError(`output failed verification: ${verify.problems.join('; ')}`, 'verify-failed');
      }
      await rm(finalPath, { force: true });
      await copyFile(partialPath, finalPath);
      await rm(partialPath, { force: true });
      outputPath = finalPath;

      let packageResult: PackageResult | null = null;
      if (settings.youtubePackage) {
        progress('finalizing', 'Writing YouTube package');
        const thumbnailTime = settings.thumbnailTime ?? Math.min(segmentStart + segmentDuration * 0.25, segmentStart + 5);
        const thumbFrame = await this.renderStill({
          project,
          timeline,
          library,
          backgroundImage,
          time: thumbnailTime,
          width: 1280,
          height: 720,
          policy: settings.aspectPolicy,
          artworkFor: async (time) => artworkByClip.get(clipAt(timeline, time)?.id ?? '') ?? null,
          videoFrame: await videoFrameAt(thumbnailTime),
        });
        packageResult = await writePackage({
          outputDirectory,
          fileName: settings.fileName,
          videoPath: finalPath,
          project,
          timeline,
          settings,
          thumbnail: thumbFrame,
          duration,
        });
      }

      const totalMs = Date.now() - startedAt;
      progress('completed', 'Completed', {
        framesDone: framesTotal,
        framesTotal,
        fps: Math.round((framesTotal / Math.max(0.001, (Date.now() - startedAt) / 1000)) * 10) / 10,
        outputBytes: fileSizeOf(finalPath),
      });
      return {
        phase: 'completed',
        outputPath,
        verify,
        package: packageResult,
        frames: framesTotal,
        durationSeconds: segmentDuration,
        renderMs: mixMs,
        encodeMs: totalMs - mixMs,
        totalMs,
        peakMemoryMb: peakMemoryMb.value,
        cpuMs: Math.round((process.cpuUsage(cpuStart).user + process.cpuUsage(cpuStart).system) / 1000),
        encoder,
        video: videoReport(),
        fallbacks,
        error: null,
        warnings,
        tempFiles,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const cancelled = error instanceof RenderError && error.code === 'cancelled';
      if (partialPath) await rm(partialPath, { force: true }).catch(() => undefined);
      progress(cancelled ? 'cancelled' : 'failed', cancelled ? 'Cancelled' : message);
      return {
        phase: cancelled ? 'cancelled' : 'failed',
        outputPath: null,
        verify: null,
        package: null,
        frames: 0,
        durationSeconds: timeline.total,
        renderMs: 0,
        encodeMs: 0,
        totalMs: Date.now() - startedAt,
        peakMemoryMb: peakMemoryMb.value,
        cpuMs: Math.round((process.cpuUsage(cpuStart).user + process.cpuUsage(cpuStart).system) / 1000),
        encoder: null,
        video: videoReport(),
        fallbacks,
        error: cancelled ? null : message,
        warnings,
        tempFiles,
      };
    } finally {
      await videoSource?.close().catch(() => undefined);
      this.activeVideo = null;
      clearImageCache();
      await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /**
   * Resolves and opens the background-video layer, or returns null when the
   * scene has none. A clip that cannot be read stops the job before the first
   * frame with a message a person can act on.
   */
  private async openBackgroundVideo(options: {
    project: ProjectState;
    mediaDirectory: string;
    tempDir: string;
    fps: number;
    comp: CompSize;
    warnings: string[];
  }): Promise<{ source: BackgroundVideoSource; layer: BackgroundVideoLayer; tempFiles: string[] } | null> {
    const layer = options.project.layers.find((item) => item.type === 'background-video' && item.visible);
    if (!layer || layer.type !== 'background-video' || !layer.data.videoUrl) return null;
    if (!this.env.tools.ffprobe) {
      throw new RenderError('FFprobe is required to read a background video; install it next to FFmpeg or set FFPROBE', 'ffprobe-missing');
    }
    const file = materializeBackgroundVideo(layer.data.videoUrl, {
      mediaDirectory: options.mediaDirectory,
      tempDir: options.tempDir,
      name: layer.data.fileName ?? 'background-video',
    });
    const info = await probeBackgroundVideo(this.env.tools.ffprobe, file);
    if (!info) {
      throw new RenderError(
        'the background video could not be read (FFprobe found no video stream — the codec may be unsupported by this FFmpeg build)',
        'video-unreadable',
      );
    }
    if (!info.duration) throw new RenderError('the background video has no duration', 'video-unreadable');
    if (layer.data.muted === false) {
      options.warnings.push('the background video\'s own audio is not used; the timeline mix is the only audio track');
    }
    const source = new BackgroundVideoSource({
      ffmpeg: this.env.tools.ffmpeg!,
      file,
      info,
      fps: options.fps,
      maxWidth: options.comp.width,
      maxHeight: options.comp.height,
    });
    const tempFiles = file.startsWith(options.tempDir) ? [file] : [];
    return { source, layer, tempFiles };
  }

  /** Renders one still (thumbnail / QA comparison) at an arbitrary size. */
  async renderStill(options: {
    project: ProjectState;
    timeline: Timeline;
    library: MediaLibrary;
    backgroundImage: unknown;
    time: number;
    width: number;
    height: number;
    policy: AspectPolicy;
    artworkFor: (time: number) => Promise<Image | null>;
    /** The decoded background-video frame at `time`, when the scene has one. */
    videoFrame?: CanvasImageSource | null;
  }): Promise<Buffer | null> {
    const comp = compOf(options.project.aspect);
    const sameAspect = Math.abs(options.width / options.height - comp.width / comp.height) < 0.005;
    const composer = new Composer({ width: options.width, height: options.height }, comp, options.policy, sameAspect);
    const stillLookup = (id: string) => options.library.analysisAudio(id);
    const stillConfig = visualizerConfigOf(options.project);
    const warm = stillConfig ? visualizerWarmup(stillLookup, options.timeline, stillConfig, options.time) : null;
    const sources = frameSourcesAt(
      options.project,
      options.timeline,
      stillLookup,
      (id) => options.library.lrcById(new Map(options.timeline.clips.map((clip) => [clip.id, clip])), id),
      options.time,
      warm,
    );
    composer.draw({
      project: options.project,
      time: options.time,
      duration: options.timeline.total,
      visualizer: sources.visualizer,
      lyrics: sources.lyrics,
      tokens: sources.tokens,
      artwork: (await options.artworkFor(options.time)) as unknown as CanvasImageSource | null,
      background: options.backgroundImage as unknown as CanvasImageSource | null,
      backgroundVideo: options.videoFrame ?? null,
      analysis: sources.analysis,
    });
    // Encode as JPEG through skia (small, and what YouTube wants for a thumb).
    try {
      const canvas = composer.canvas();
      return canvas.toBufferSync('image/jpeg', { quality: 0.9 }) as unknown as Buffer;
    } catch {
      return null;
    }
  }
}

/** Mixes a project's timeline to a float WAV (used by `ljoma-companion mix`). */
export async function mixProjectToWav(
  env: RendererEnvironment,
  options: { project: ProjectState; mediaDirectory: string; mediaFiles?: Record<string, string>;
  /** Server-managed artwork snapshots, keyed by clip ID. */
  artworkFiles?: Record<string, string>; outPath: string; fromSeconds?: number; toSeconds?: number },
): Promise<{ path: string; frames: number; duration: number; bytes: number; peak: number; fromSeconds: number }> {
  const timeline = buildTimeline(options.project.tracks);
  if (!timeline.clips.length) throw new RenderError('the project has no tracks', 'empty-timeline');
  const library = new MediaLibrary(env.tools.ffmpeg!, options.mediaDirectory, options.mediaFiles ?? {}, DEFAULT_SAMPLE_RATE);
  const missing = library.missing(timeline);
  if (missing.length) throw new RenderError(`missing audio files: ${missing.join(', ')}`, 'missing-asset');
  const writer = new WavWriter(options.outPath, 2, DEFAULT_SAMPLE_RATE);
  await writer.open();
  let peak = 0;
  try {
    const result = await renderMix(
      timeline.clips,
      { sampleRate: DEFAULT_SAMPLE_RATE, channels: 2 },
      { write: (block, frames) => writer.writeBlock(block, frames) },
      async (clip) => {
        const pcm = await library.pcm(clip);
        peak = Math.max(peak, pcm.peak);
        return { channels: pcm.channels, sampleRate: pcm.sampleRate, normalization: options.project.normalize ? pcm.normalization : 1 };
      },
      { fromSeconds: options.fromSeconds, toSeconds: options.toSeconds },
    );
    const wav = await writer.close();
    return { path: wav.path, frames: wav.frames, duration: result.duration, bytes: wav.bytes, peak, fromSeconds: result.fromSeconds };
  } catch (error) {
    await writer.abort();
    throw error;
  } finally {
    library.clear();
  }
}

/**
 * Renders one still to a file. Used for thumbnails, for the CLI's preview and by
 * the consistency QA, which compares this file with the Studio's canvas.
 */
export async function renderStillFile(
  env: RendererEnvironment,
  options: {
    project: ProjectState;
    mediaDirectory: string;
    mediaFiles?: Record<string, string>;
  /** Server-managed artwork snapshots, keyed by clip ID. */
  artworkFiles?: Record<string, string>;
    time: number;
    width: number;
    height: number;
    policy: AspectPolicy;
    outPath: string;
    format?: 'png' | 'jpeg';
  },
): Promise<{ path: string; width: number; height: number }> {
  const timeline = buildTimeline(options.project.tracks);
  if (!timeline.clips.length) throw new RenderError('the project has no tracks', 'empty-timeline');
  const library = new MediaLibrary(env.tools.ffmpeg!, options.mediaDirectory, options.mediaFiles ?? {}, DEFAULT_SAMPLE_RATE);
  installGrainSurface();
  const fonts = registerFonts(env.config.fontDirs);
  if (!fonts.registered.length) {
    /* the fallback font is still usable */
  }
  const backgroundImage = await (async () => {
    const layer = options.project.layers.find((item) => item.type === 'background-image');
    if (layer && layer.type === 'background-image' && layer.data.kind === 'image' && layer.data.imageUrl) {
      return loadImage(layer.data.imageUrl);
    }
    return null;
  })();
  const comp = compOf(options.project.aspect);
  const sameAspect = Math.abs(options.width / options.height - comp.width / comp.height) < 0.005;
  const composer = new Composer({ width: options.width, height: options.height }, comp, options.policy, sameAspect);
  const clip = clipAt(timeline, options.time);
  const pcm = clip ? await library.pcm(clip) : null;
  void pcm;
  const stillLookup = (id: string) => library.analysisAudio(id);
  const stillConfig = visualizerConfigOf(options.project);
  const warm = stillConfig ? visualizerWarmup(stillLookup, timeline, stillConfig, options.time) : null;
  const sources = frameSourcesAt(options.project, timeline, stillLookup, (id) => library.lrcById(new Map(timeline.clips.map((c) => [c.id, c as TrackClip])), id), options.time, warm);
  const artwork = clip ? await library.artwork(clip, join(env.config.tempDir, 'still')) : null;
  // A still of a video-background scene must show the video's own frame at that
  // moment; the QA compares this file with the Studio canvas and with the MP4.
  // The decoder stays open until the frame has been drawn: the picture lives in
  // its canvas, which `close()` releases.
  let stillVideoSource: BackgroundVideoSource | null = null;
  try {
    const layer = options.project.layers.find((item) => item.type === 'background-video' && item.visible);
    if (layer && layer.type === 'background-video' && layer.data.videoUrl && layerActive(layer, options.time, timeline.total)) {
      const tempDir = join(env.config.tempDir, 'still');
      await mkdir(tempDir, { recursive: true });
      const file = materializeBackgroundVideo(layer.data.videoUrl, { mediaDirectory: options.mediaDirectory, tempDir, name: layer.data.fileName ?? 'background-video' });
      const info = await probeBackgroundVideo(env.tools.ffprobe, file);
      if (!info?.duration) throw new RenderError('the background video could not be read for this still', 'video-unreadable');
      stillVideoSource = new BackgroundVideoSource({ ffmpeg: env.tools.ffmpeg!, file, info, fps: options.project.fps, maxWidth: comp.width, maxHeight: comp.height });
      const sample = videoSampleAt(layer.data, options.time, layer.start, info.duration);
      if (sample.active) await stillVideoSource.frameAtSourceTime(sample.sourceTime);
    }
    const stillVideo = (stillVideoSource?.frame ?? null) as CanvasImageSource | null;
    composer.draw({
      project: options.project,
      time: options.time,
      duration: timeline.total,
      visualizer: sources.visualizer,
      lyrics: sources.lyrics,
      tokens: sources.tokens,
      artwork: artwork as unknown as CanvasImageSource | null,
      background: backgroundImage as unknown as CanvasImageSource | null,
      backgroundVideo: stillVideo,
      analysis: sources.analysis,
    });
    await mkdir(join(env.config.tempDir, 'still'), { recursive: true });
    const format = options.format ?? 'png';
    const buffer = format === 'jpeg'
      ? (composer.canvas().toBufferSync('image/jpeg', { quality: 0.92 }) as unknown as Buffer)
      : (composer.canvas().toBufferSync('image/png') as unknown as Buffer);
    const { writeFile } = await import('node:fs/promises');
    await writeFile(options.outPath, buffer);
    return { path: options.outPath, width: options.width, height: options.height };
  } finally {
    await stillVideoSource?.close();
  }
}

function fileSizeOf(path: string | null): number {
  if (!path) return 0;
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

export { ffprobeJson };
export type { MixPlan };
