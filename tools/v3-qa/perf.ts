/**
 * LJÓMA V3 Gate 1 — FIX-07 performance qualification (offline renderer).
 *
 * Every number here is measured, never assumed, and every scenario is compared
 * with the project's own frame budget instead of being reported as PASS. The
 * scenarios are the ones the work order names:
 *
 *   V2.4.1 baseline · Visualizer alone · each VFX alone · Visualizer + one VFX ·
 *   Visualizer + three VFX · still background · moving background ·
 *   MP4 export · 10-minute export
 *
 * It draws through the shipping path (`analyzeMono` → `renderFrame` →
 * `renderScene`) on the same Skia surface the Companion exports with, so the
 * numbers describe the product, not a benchmark harness.
 *
 *   node tools/qa-v3.mjs --mode perf                     matrix + a 10 s MP4 export
 *   node tools/qa-v3.mjs --mode perf:long                the above + a 10-minute export
 *   node tools/qa-v3.mjs --mode perf --segment 0 --segments 4 --preset veryfast
 *                                                        one segment of the 10-minute export
 */

import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cpus, platform, arch, totalmem } from 'node:os';
import { Canvas, Image } from 'skia-canvas';
import { analyzeMono } from '../../src/core/visualizer/fft';
import { analysisFromFrame } from '../../src/core/audio/analysis';
import { buildFrame, smoothFrame, type VisualizerFrame } from '../../src/core/visualizer/frame';
import { renderFrame } from '../../src/core/render/frame';
import { registerImage } from '../../src/core/render/scene';
import { createProject, type ProjectState } from '../../src/core/project/types';
import { DEFAULT_VISUALIZER, compOf, createVisualizerLayer, createVfxLayer, defaultEffects } from '../../src/core/scene/defaults';
import type { Layer, VisualizerConfig, VfxKind } from '../../src/core/scene/types';
import { classicPresets, v2PresetById } from '../../src/core/visualizer/v2/types';
import { installGrainSurface, registerFonts } from '../../companion/src/canvas';

const W = 1920;
const H = 1080;
const FPS = 30;
/** A 30 fps project has 33.3 ms per frame; a 60 fps preview has 16.7 ms. */
const BUDGET_30 = 1000 / 30;
const BUDGET_60 = 1000 / 60;

function decodeAudio(path: string, seconds = 20): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    const ffmpeg = process.env.FFMPEG_PATH ?? 'ffmpeg';
    const child = spawn(ffmpeg, ['-v', 'error', '-i', path, '-t', String(seconds), '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const chunks: Buffer[] = [];
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`ffmpeg ${code}: ${stderr.slice(-400)}`));
        return;
      }
      const buffer = Buffer.concat(chunks);
      const copy = new Float32Array(buffer.length / 4);
      for (let i = 0; i < copy.length; i += 1) copy[i] = buffer.readFloatLE(i * 4);
      resolve(copy);
    });
  });
}

// ── scenes ────────────────────────────────────────────────────────────────

function gradientBackground(from = '#101531', to = '#04050c'): Layer {
  return {
    id: 'bg-gradient',
    name: '배경',
    type: 'background-image',
    visible: true,
    locked: true,
    z: 0,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 1 },
    data: { kind: 'gradient', gradient: { from, to, angle: 152 }, imageUrl: null, fit: 'cover', blur: 0, dim: 0 },
  } as Layer;
}

function photoBackground(): Layer {
  return {
    id: 'bg-photo',
    name: '배경 사진',
    type: 'background-image',
    visible: true,
    locked: true,
    z: 0,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 1 },
    data: { kind: 'image', gradient: { from: '#111528', to: '#04050c', angle: 150 }, imageUrl: 'samples/backgrounds/aurora-sky.jpg', fit: 'cover', blur: 0, dim: 0.32, brightness: 1, offsetX: 0, offsetY: 0, zoom: 1 },
  } as Layer;
}

function videoBackground(): Layer {
  return {
    id: 'bg-video',
    name: '배경 영상',
    type: 'background-video',
    visible: true,
    locked: true,
    z: 1,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 1 },
    data: { videoUrl: 'samples/videos/aurora-motion.mp4', fileName: 'aurora-motion.mp4', fit: 'cover', blur: 0, dim: 0.26, brightness: 1, offsetX: 0, offsetY: 0, zoom: 1, muted: true, loop: true, syncOffset: 0, trimStart: 0, trimEnd: 0, playbackRate: 1 },
  } as Layer;
}

function vizLayer(config: VisualizerConfig, rect = { x: 0.16, y: 0.2, w: 0.68, h: 0.56 }, z = 5): Layer {
  const base = createVisualizerLayer(compOf('16:9'));
  return {
    ...base,
    id: 'viz-main',
    name: 'VISUALIZER',
    z,
    transform: { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2, w: rect.w, h: rect.h, rotation: 0, opacity: 1 },
    data: { ...config, smoothing: 0 },
  } as Layer;
}

function vfxLayer(id: string, kind: VfxKind, z: number): Layer {
  const layer = createVfxLayer(kind, compOf('16:9'), [], { id });
  return { ...layer, id, z } as Layer;
}

function projectOf(layers: Layer[]): ProjectState {
  const project = createProject('LJÓMA V3 PERF', '16:9');
  return { ...project, layers, effects: defaultEffects(), fps: FPS };
}

const chroma = (patch: Partial<VisualizerConfig> = {}): VisualizerConfig =>
  ({ ...DEFAULT_VISUALIZER, ...(v2PresetById('chroma')!.config as VisualizerConfig), barCount: 168, smoothing: 0, ...patch }) as VisualizerConfig;

const baseline = (): VisualizerConfig =>
  ({ ...DEFAULT_VISUALIZER, ...(classicPresets()[0].config as VisualizerConfig), smoothing: 0 }) as VisualizerConfig;

// ── rendering ─────────────────────────────────────────────────────────────

interface Scenario {
  id: string;
  label: string;
  project: ProjectState;
  config: VisualizerConfig;
  videoFrames?: CanvasImageSource[];
}

function videoFrames(dir: string, seconds: number): CanvasImageSource[] {
  mkdirSync(dir, { recursive: true });
  const ffmpeg = process.env.FFMPEG_PATH ?? 'ffmpeg';
  // Synchronous extraction: the frames must exist before the render starts.
  execFileSync(ffmpeg, ['-v', 'error', '-i', join(process.cwd(), 'public/samples/videos/aurora-motion.mp4'), '-t', String(seconds), '-vf', `fps=${FPS}`, '-y', join(dir, '%04d.png')]);
  return readdirSync(dir)
    .filter((name) => name.endsWith('.png'))
    .sort()
    .map((name) => {
      const image = new Image();
      image.src = readFileSync(join(dir, name));
      return image as unknown as CanvasImageSource;
    });
}

const canvas = new Canvas(W, H);
const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;

function draw(index: number, scenario: Scenario, audio: Float32Array, previous: VisualizerFrame | null, duration = 30) {
  const time = index / FPS;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const comp = compOf('16:9');
  ctx.scale(W / comp.width, H / comp.height);
  const source = analyzeMono(audio, 48000, time, scenario.config.fftSize ?? 2048);
  const built = buildFrame(source, scenario.config, time / duration, time);
  const frame = previous ? smoothFrame(previous, built, 0) : built;
  renderFrame(ctx, {
    project: scenario.project,
    time,
    duration,
    visualizer: frame,
    lyrics: null,
    tokens: { title: 'LJÓMA', artist: 'PERF', album: '', index: '1', total: '1', time: '0:00', playlist: '' },
    artwork: null,
    background: null,
    backgroundVideo: scenario.videoFrames?.length ? scenario.videoFrames[index % scenario.videoFrames.length] : null,
    analysis: analysisFromFrame(frame, time, time / duration),
    showPlaceholders: false,
  });
  // Force the raster to finish so the timing is the picture, not a queued command.
  ctx.getImageData(0, 0, 1, 1);
  return frame;
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * p)));
  return sorted[index];
}

function measure(scenario: Scenario, audio: Float32Array, frames = 150): Record<string, unknown> {
  let previous: VisualizerFrame | null = null;
  for (let i = 0; i < 20; i += 1) previous = draw(i, scenario, audio, previous);
  globalThis.gc?.();
  const heapBefore = process.memoryUsage().heapUsed;
  const times: number[] = [];
  for (let i = 0; i < frames; i += 1) {
    const started = process.hrtime.bigint();
    previous = draw(i, scenario, audio, previous);
    times.push(Number(process.hrtime.bigint() - started) / 1e6);
  }
  const sorted = times.slice().sort((a, b) => a - b);
  const mean = times.reduce((sum, value) => sum + value, 0) / times.length;
  const p50 = percentile(sorted, 0.5);
  const p95 = percentile(sorted, 0.95);
  globalThis.gc?.();
  const heapAfter = process.memoryUsage().heapUsed;
  return {
    frames,
    meanMs: Number(mean.toFixed(2)),
    p50Ms: Number(p50.toFixed(2)),
    p95Ms: Number(p95.toFixed(2)),
    worstMs: Number(sorted[sorted.length - 1].toFixed(2)),
    impliedFps: Number((1000 / mean).toFixed(1)),
    dropped30: times.filter((value) => value > BUDGET_30).length,
    dropped60: times.filter((value) => value > BUDGET_60).length,
    heapDeltaBytes: heapAfter - heapBefore,
    verdict: p95 <= BUDGET_30 ? 'PASS' : 'FAIL',
    note: p95 <= BUDGET_60 ? 'fits a 60 fps preview' : p95 <= BUDGET_30 ? 'fits the 30 fps project frame' : 'slower than the 30 fps budget',
  };
}

// ── MP4 export ────────────────────────────────────────────────────────────

function encode(
  file: string,
  audioPath: string | null,
  preset: string,
  frames: (write: (buffer: Buffer) => Promise<void>) => Promise<void>,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const ffmpeg = process.env.FFMPEG_PATH ?? 'ffmpeg';
    const args = ['-hide_banner', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', String(FPS), '-i', 'pipe:0'];
    if (audioPath) args.push('-ss', '0', '-i', audioPath, '-map', '0:v:0', '-map', '1:a:0', '-c:a', 'aac', '-b:a', '192k', '-shortest');
    args.push('-c:v', 'libx264', '-preset', preset, '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-y', file);
    const child = spawn(ffmpeg, args, { stdio: ['pipe', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
      if (stderr.length > 3000) stderr = stderr.slice(-3000);
    });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg ${code}: ${stderr}`))));
    const write = async (buffer: Buffer) => {
      if (!child.stdin.write(buffer)) await new Promise<void>((res) => child.stdin.once('drain', () => res()));
    };
    frames(write)
      .then(() => child.stdin.end())
      .catch((error) => {
        child.kill('SIGKILL');
        reject(error);
      });
  });
}

interface ExportRun {
  label: string;
  frames: number;
  wallSeconds: number;
  exportFps: number;
  realtimeFactor: number;
  heapGrowthBytes: number;
  file: string;
  verdict: string;
  preset: string;
}

async function exportRun(
  scenario: Scenario,
  audio: Float32Array,
  audioPath: string | null,
  file: string,
  options: { startFrame?: number; frames: number; preset?: string; label: string },
): Promise<ExportRun> {
  const startFrame = options.startFrame ?? 0;
  const total = options.frames;
  const preset = options.preset ?? 'medium';
  const heap: Array<{ at: number; heapUsed: number }> = [];
  const started = Date.now();
  let previous: VisualizerFrame | null = null;
  let rendered = 0;
  await encode(file, audioPath, preset, async (write) => {
    for (let index = startFrame; index < startFrame + total; index += 1) {
      previous = draw(index, scenario, audio, previous, 600);
      rendered += 1;
      await write(canvas.toBufferSync('raw') as Buffer);
      if (index % Math.max(1, Math.round(FPS * 30)) === 0) heap.push({ at: index, heapUsed: process.memoryUsage().heapUsed });
      if (index % (FPS * 30) === 0) {
        const fps = rendered / ((Date.now() - started) / 1000);
        console.log(`  ${options.label}: frame ${index} (${fps.toFixed(1)} fps)`);
      }
    }
  });
  const elapsed = (Date.now() - started) / 1000;
  const first = heap[0]?.heapUsed ?? 0;
  const last = heap[heap.length - 1]?.heapUsed ?? 0;
  return {
    label: options.label,
    frames: rendered,
    wallSeconds: Number(elapsed.toFixed(1)),
    exportFps: Number((rendered / elapsed).toFixed(1)),
    realtimeFactor: Number((rendered / elapsed / FPS).toFixed(2)),
    heapGrowthBytes: last - first,
    file,
    verdict: rendered === total ? 'PASS' : 'FAIL',
    preset,
  };
}

// ── scenarios ─────────────────────────────────────────────────────────────

function buildScenarios(outRoot: string): Scenario[] {
  const frames = videoFrames(join(outRoot, 'perf/work/video'), 12);
  const base = baseline();
  return [
    { id: 'v241-baseline', label: 'V2.4.1 baseline (no V3) · 1080p', project: projectOf([gradientBackground(), vizLayer(base)]), config: base },
    { id: 'visualizer-only', label: 'CHROMA (V3) · Visualizer only', project: projectOf([gradientBackground(), vizLayer(chroma())]), config: chroma() },
    { id: 'vfx-stardust', label: 'Stardust only', project: projectOf([gradientBackground(), vfxLayer('dust', 'stardust', 20)]), config: chroma() },
    { id: 'vfx-lens-flare', label: 'Lens Flare only', project: projectOf([gradientBackground(), vfxLayer('flare', 'lens-flare', 22)]), config: chroma() },
    { id: 'vfx-aurora-mist', label: 'Aurora Mist only', project: projectOf([gradientBackground(), vfxLayer('mist', 'aurora-mist', 4)]), config: chroma() },
    { id: 'visualizer-vfx-1', label: 'Visualizer + 1 VFX (Stardust)', project: projectOf([gradientBackground(), vizLayer(chroma()), vfxLayer('dust', 'stardust', 20)]), config: chroma() },
    {
      id: 'visualizer-vfx-3',
      label: 'Visualizer + 3 VFX (stacked)',
      project: projectOf([gradientBackground(), vfxLayer('mist', 'aurora-mist', 4), vizLayer(chroma()), vfxLayer('dust', 'stardust', 20), vfxLayer('flare', 'lens-flare', 22)]),
      config: chroma(),
    },
    {
      id: 'visualizer-vfx-3-still',
      label: 'Visualizer + 3 VFX + still background',
      project: projectOf([photoBackground(), vfxLayer('mist', 'aurora-mist', 4), vizLayer(chroma()), vfxLayer('dust', 'stardust', 20), vfxLayer('flare', 'lens-flare', 22)]),
      config: chroma(),
    },
    {
      id: 'visualizer-vfx-3-video',
      label: 'Visualizer + 3 VFX + moving background (video)',
      project: projectOf([videoBackground(), vfxLayer('mist', 'aurora-mist', 4), vizLayer(chroma()), vfxLayer('dust', 'stardust', 20), vfxLayer('flare', 'lens-flare', 22)]),
      config: chroma(),
      videoFrames: frames,
    },
  ];
}

const ENVIRONMENT = {
  renderer: 'Skia raster (skia-canvas) — the same surface the Companion MP4 export uses',
  platform: `${platform()} ${arch()}`,
  cpu: cpus()[0]?.model ?? 'unknown',
  cpuCores: cpus().length,
  totalMemoryBytes: totalmem(),
  node: process.version,
  resolution: `${W}x${H}`,
  projectFps: FPS,
  budget30Ms: Number(BUDGET_30.toFixed(2)),
  budget60Ms: Number(BUDGET_60.toFixed(2)),
  gpu: 'N/A — the headless export is CPU/Skia; GPU timing is not measurable in this environment (limitation, not a PASS)',
  audio: 'public/samples/audio/dynamic.mp3 (real 50 s sample)',
};

// ── entry ─────────────────────────────────────────────────────────────────

export interface PerfOptions {
  /** Also run the full 10-minute export in this call (slow). */
  long?: boolean;
  /** Run a single segment of the 10-minute export instead of the matrix. */
  segment?: { index: number; segments: number; preset?: string };
}

export async function perfMain(outRoot: string, options: PerfOptions = {}): Promise<void> {
  registerFonts(['/workspace/.tools/fonts', '/usr/share/fonts']);
  installGrainSurface();
  const dir = join(outRoot, 'perf');
  mkdirSync(dir, { recursive: true });
  const audioPath = join(process.cwd(), 'public/samples/audio/dynamic.mp3');
  const audio = await decodeAudio(audioPath, 20);
  registerImage('samples/backgrounds/aurora-sky.jpg', (() => {
    const image = new Image();
    image.src = readFileSync(join(process.cwd(), 'public/samples/backgrounds/aurora-sky.jpg'));
    return image as unknown as CanvasImageSource;
  })());
  const scenarios = buildScenarios(outRoot);
  const exportScenario = scenarios.find((item) => item.id === 'visualizer-vfx-3-still')!;

  // A segment of the 10-minute export: 600 s × 30 fps = 18 000 frames in total.
  if (options.segment) {
    const { index, segments, preset = 'veryfast' } = options.segment;
    const totalFrames = 600 * FPS;
    const perSegment = Math.ceil(totalFrames / segments);
    const start = index * perSegment;
    const frames = Math.min(perSegment, totalFrames - start);
    const file = join(dir, `export-10min-part${index}.mp4`);
    const run = await exportRun(exportScenario, audio, null, file, { startFrame: start, frames, preset, label: `10-min export · part ${index + 1}/${segments}` });
    console.log(`segment ${index}: ${run.exportFps} fps, ${run.wallSeconds}s wall, ${run.frames} frames → ${file}`);
    const manifestPath = join(dir, 'export-10min-parts.json');
    let manifest: Array<unknown> = [];
    try {
      manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Array<unknown>;
    } catch {
      manifest = [];
    }
    manifest[index] = run;
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
    return;
  }

  const results: Record<string, unknown> = {};
  for (const scenario of scenarios) {
    results[scenario.id] = { label: scenario.label, ...measure(scenario, audio) };
    const row = results[scenario.id] as Record<string, unknown>;
    console.log(`${scenario.id}: mean ${row.meanMs} ms · P95 ${row.p95Ms} ms · ${row.impliedFps} fps → ${row.verdict}`);
  }

  // MP4 export, 10 s, exactly the shipping encoder settings.
  const shortExport = await exportRun(exportScenario, audio, audioPath, join(dir, 'export-10s.mp4'), { frames: 10 * FPS, label: 'export 10 s', preset: 'medium' });
  console.log(`export 10 s: ${shortExport.exportFps} fps (${shortExport.wallSeconds}s wall)`);

  let longExport: ExportRun | null = null;
  if (options.long) {
    longExport = await exportRun(exportScenario, audio, audioPath, join(dir, 'export-10min.mp4'), { frames: 600 * FPS, label: 'export 10 min', preset: 'medium' });
    console.log(`export 10 min: ${longExport.exportFps} fps (${longExport.wallSeconds}s wall)`);
  }

  const report = { environment: { ...ENVIRONMENT, measuredAt: new Date().toISOString() }, scenarios: results, export: { short: shortExport, long: longExport } };
  writeFileSync(join(dir, 'perf.json'), JSON.stringify(report, null, 2));
  console.log(`perf → ${join(dir, 'perf.json')}`);
}
