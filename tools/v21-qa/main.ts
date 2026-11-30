/**
 * LJÓMA V2.1 Premium Visual Polish — UAT scenarios.
 *
 * Everything here renders through the shipping path — `analyzeMono` → `buildFrame`
 * → `smoothFrame` → `renderFrame` → `renderScene` → `drawVisualizer` — on the same
 * Skia rasteriser Chromium draws the preview with. Nothing re-implements a
 * visualizer; the harness only builds a scene and encodes it.
 *
 *   stills   one 1080p still per design (Before / After contact-sheet material)
 *   video    one 1080p MP4 per design, with the sample track's audio muxed in
 *   frames   a representative PNG frame per encoded MP4
 *
 * `--set before` renders the same four designs with the configurations the
 * baseline (release/v1.0.0-final) could express — the closest look each design
 * had before V2.1 — so the comparison uses one composition and one audio bed.
 *
 * Run through `tools/qa-premium-polish.mjs`, which bundles this file for node.
 */

import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { analyzeMono } from '../../src/core/visualizer/fft';
import { buildFrame, smoothFrame, type VisualizerFrame } from '../../src/core/visualizer/frame';
import { analysisFromFrame } from '../../src/core/audio/analysis';
import { renderFrame } from '../../src/core/render/frame';
import { createProject, type ProjectState } from '../../src/core/project/types';
import { DEFAULT_TEXT, DEFAULT_VISUALIZER, compOf, defaultEffects } from '../../src/core/scene/defaults';
import type { Layer, VisualizerConfig } from '../../src/core/scene/types';
import { V2_PRESETS } from '../../src/core/visualizer/v2/types';
import { canvasSurface, registerV2Fonts, writeContactSheet } from '../v2-qa/render';
import { Canvas, Image } from 'skia-canvas';
import { copyFileSync } from 'node:fs';
import { basename } from 'node:path';
import { compareImages } from '../qa-lib.mjs';

const WIDTH = 1920;
const HEIGHT = 1080;
const FPS = 30;

export interface Design {
  id: string;
  name: string;
  /** The design in the reference's own words. */
  note: string;
  /** Visualizer layer box, in composition fractions. */
  box: { x: number; y: number; w: number; h: number };
  /** The V2.1 look. */
  after: Partial<VisualizerConfig>;
  /** The closest look the baseline could draw (V2 ids that existed then). */
  before: Partial<VisualizerConfig>;
}

/** A built-in preset's config; empty when this checkout does not ship it. */
const presetConfig = (id: string): Partial<VisualizerConfig> =>
  V2_PRESETS.find((item) => item.id === id)?.config ?? {};

/** The four reference designs, in the order the work order lists them. */
export const DESIGNS: Design[] = [
  {
    id: 'pure',
    name: 'PURE',
    note: 'Circular · Fine Bar — 순백 · 얇은 Bar · 절제된 움직임',
    box: { x: 0.5, y: 0.47, w: 0.8, h: 0.86 },
    after: presetConfig('pure'),
    // Baseline: the closest existing ring of thin lines (Soft Breathing).
    before: {
      ...presetConfig('soft-breathing'),
      palette: 'ocean',
      colorMode: 'cycle',
      cycleSpeed: 0.16,
      radius: 0.55,
      barCount: 96,
      lineThickness: 0.34,
      intensity: 0.95,
      glow: 0.5,
      trail: 0.4,
      layerCount: 2,
    },
  },
  {
    id: 'silk',
    name: 'SILK',
    note: 'Multi-layer Thin Wave — 섬세한 다중 곡선 · 부드러운 색상',
    box: { x: 0.5, y: 0.5, w: 0.92, h: 0.62 },
    after: presetConfig('silk'),
    // Baseline: the thick filled ribbon (Aurora Silk).
    before: {
      ...presetConfig('aurora-silk'),
      palette: 'aurora',
      colorMode: 'gradient',
      gradientStops: ['#4DFFC8', '#8F7BFF', '#FF7BD5'],
      intensity: 1,
      glow: 0.62,
      trail: 0.55,
      layerCount: 3,
    },
  },
  {
    id: 'prism',
    name: 'PRISM',
    note: 'Elliptical · Rounded Bar — 촘촘한 타원형 Bar · 탄성 있는 움직임',
    box: { x: 0.5, y: 0.46, w: 0.66, h: 0.78 },
    after: presetConfig('prism'),
    // Baseline: the rounded elliptical ring (Idol Bounce).
    before: {
      ...presetConfig('idol-bounce'),
      palette: 'sakura',
      intensity: 1.05,
      glow: 0.55,
      trail: 0.2,
      layerCount: 1,
      barCount: 64,
      barWidth: 0.72,
      barSpacing: 0.24,
      cornerRadius: 0.9,
    },
  },
  {
    id: 'nova',
    name: 'NOVA',
    note: 'Sharp Radial Spectrum — 날카로운 파형 · 역동적인 발광',
    box: { x: 0.5, y: 0.47, w: 0.8, h: 0.8 },
    after: presetConfig('nova'),
    // Baseline: the bass-driven ring of solid bars (Bass Impact).
    before: {
      ...presetConfig('bass-impact'),
      palette: 'inferno',
      intensity: 1.15,
      speed: 1.1,
      glow: 0.7,
      trail: 0.25,
      layerCount: 1,
      barCount: 72,
      barWidth: 0.7,
      barSpacing: 0.2,
      direction: 'outward',
    },
  },
];

// ── the eight Classic presets (WO-06) ──────────────────────────────────────

/**
 * The eight presets the Inspector labels Classic, corrected to the V2.1 look.
 *
 * `after` reads the shipped preset, so this table can never drift from the app.
 * `before` is the four-word look the same preset had on `7eb9941` — frozen here
 * because the app no longer carries it, and the Before sheet has to keep showing
 * what a user has today. Geometry never moves: only the render style, the palette
 * and the motion values are corrected.
 */
export const CLASSIC_DESIGNS: Design[] = [
  {
    id: 'soft-breathing',
    name: 'Soft Breathing',
    note: 'Elliptical · Fine Bar — 저채도 라벤더 · 얇은 호흡 링',
    box: { x: 0.5, y: 0.47, w: 0.8, h: 0.86 },
    after: presetConfig('soft-breathing'),
    before: {
      preset: 'linear', geometry: 'circular', renderStyle: 'line', motionStyle: 'serene', palette: 'ocean',
      radius: 0.55, barCount: 96, lineThickness: 0.34, intensity: 0.95, speed: 0.55,
      glow: 0.5, trail: 0.4, layerCount: 2, barWidth: 0.5, barSpacing: 0.3,
      direction: 'outward', colorMode: 'cycle', cycleSpeed: 0.16, gradientStops: undefined, sensitivity: 0.8,
    },
  },
  {
    id: 'aurora-silk',
    name: 'Aurora Silk',
    note: 'Ribbon · Thin Wave — 은은한 실버 · 한 번의 긴 곡선',
    box: { x: 0.5, y: 0.5, w: 0.92, h: 0.62 },
    after: presetConfig('aurora-silk'),
    before: {
      preset: 'linear', geometry: 'ribbon', renderStyle: 'filled-wave', motionStyle: 'dreamy', palette: 'aurora',
      barCount: 128, intensity: 1, speed: 0.7, glow: 0.62, trail: 0.55, layerCount: 3,
      barWidth: 0.55, barSpacing: 0.25, smoothness: 0.7, colorMode: 'gradient', gradientAngle: 12,
      gradientStops: ['#4DFFC8', '#8F7BFF', '#FF7BD5'], sensitivity: 0.8,
    },
  },
  {
    id: 'idol-bounce',
    name: 'Idol Bounce',
    note: 'Elliptical · Rounded Bar — 페일 로즈 캡슐 · 탄성 있는 링',
    box: { x: 0.5, y: 0.46, w: 0.66, h: 0.78 },
    after: presetConfig('idol-bounce'),
    before: {
      preset: 'linear', geometry: 'elliptical', renderStyle: 'rounded-bar', motionStyle: 'bouncy', palette: 'sakura',
      radius: 0.62, barCount: 64, barWidth: 0.72, barSpacing: 0.24, cornerRadius: 0.9,
      direction: 'outward', intensity: 1.05, speed: 1.15, glow: 0.55, trail: 0.2, layerCount: 1,
      colorMode: 'gradient', gradientAngle: 0, gradientStops: undefined, sensitivity: 0.8,
    },
  },
  {
    id: 'city-groove',
    name: 'City Groove',
    note: 'Mirror · Fine Bar — 웜 뉴트럴 · 좌우로 흐르는 헤어라인',
    box: { x: 0.5, y: 0.5, w: 0.88, h: 0.4 },
    after: presetConfig('city-groove'),
    before: {
      preset: 'linear', geometry: 'mirror', renderStyle: 'bar', motionStyle: 'groovy', palette: 'sunset',
      barCount: 64, barWidth: 0.58, barSpacing: 0.34, direction: 'both', intensity: 1, speed: 1,
      glow: 0.45, trail: 0.3, layerCount: 2, colorMode: 'cycle', cycleSpeed: 0.22,
      gradientStops: undefined, sensitivity: 0.8,
    },
  },
  {
    id: 'bass-impact',
    name: 'Bass Impact',
    note: 'Elliptical · Spike — 페일 코퍼 스파이크 · 강한 타격',
    box: { x: 0.5, y: 0.47, w: 0.8, h: 0.8 },
    after: presetConfig('bass-impact'),
    before: {
      preset: 'linear', geometry: 'circular', renderStyle: 'bar', motionStyle: 'powerful', palette: 'inferno',
      radius: 0.42, barCount: 72, barWidth: 0.7, barSpacing: 0.2, direction: 'outward',
      intensity: 1.15, speed: 1.1, glow: 0.7, trail: 0.25, layerCount: 1, colorMode: 'gradient',
      gradientAngle: 90, gradientStops: ['#FFD54A', '#FF3B1F', '#FF8A00'], sensitivity: 0.8,
    },
  },
  {
    id: 'digital-beat',
    name: 'Digital Beat',
    note: 'Linear · Dot — 페일 민트 · 한 줄의 점등',
    box: { x: 0.5, y: 0.5, w: 0.86, h: 0.42 },
    after: presetConfig('digital-beat'),
    before: {
      preset: 'linear', geometry: 'linear', renderStyle: 'block', motionStyle: 'bouncy', palette: 'cosmic',
      barCount: 48, barWidth: 0.62, barSpacing: 0.36, direction: 'outward', intensity: 1, speed: 1.2,
      glow: 0.4, trail: 0.15, layerCount: 1, colorMode: 'gradient', gradientAngle: 0,
      gradientStops: undefined, sensitivity: 0.8,
    },
  },
  {
    id: 'stardust',
    name: 'Stardust',
    note: 'Elliptical · Dot — 페일 아이스 입자 · 느린 유영',
    box: { x: 0.5, y: 0.46, w: 0.66, h: 0.78 },
    after: presetConfig('stardust'),
    before: {
      preset: 'linear', geometry: 'elliptical', renderStyle: 'dot', motionStyle: 'dreamy', palette: 'cosmic',
      radius: 0.58, barCount: 96, barWidth: 0.62, barSpacing: 0.2, direction: 'both', intensity: 0.95,
      speed: 0.6, glow: 0.8, trail: 0.5, layerCount: 3, colorMode: 'cycle', cycleSpeed: 0.12,
      gradientStops: undefined, sensitivity: 0.8,
    },
  },
  {
    id: 'cinematic-rise',
    name: 'Cinematic Rise',
    note: 'Tunnel · Line — 실버 원근 링 · 느린 상승',
    box: { x: 0.5, y: 0.47, w: 0.66, h: 0.74 },
    after: presetConfig('cinematic-rise'),
    before: {
      preset: 'linear', geometry: 'tunnel', renderStyle: 'line', motionStyle: 'dramatic', palette: 'aurora',
      barCount: 64, lineThickness: 0.3, intensity: 1.1, speed: 0.65, glow: 0.7, trail: 0.55,
      layerCount: 3, radius: 0.3, colorMode: 'gradient', gradientAngle: 90,
      gradientStops: undefined, sensitivity: 0.8,
    },
  },
];

// ── scene ──────────────────────────────────────────────────────────────────

/** The one dark background both sets are drawn on (WO-05: same background). */
function background(): Layer {
  return {
    id: 'bg',
    name: '배경',
    type: 'background-image',
    visible: true,
    locked: false,
    z: 0,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 1 },
    data: {
      kind: 'gradient',
      gradient: { from: '#070a14', to: '#010208', angle: 152 },
      imageUrl: null,
      fit: 'cover',
      blur: 0,
      dim: 0,
    },
  } as Layer;
}

function visualizerLayer(design: Design, config: Partial<VisualizerConfig>): Layer {
  const box = design.box;
  return {
    id: 'viz',
    name: design.name,
    type: 'visualizer',
    visible: true,
    locked: false,
    z: 20,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: { x: box.x, y: box.y, w: box.w, h: box.h, rotation: 0, opacity: 1 },
    data: { ...DEFAULT_VISUALIZER, smoothing: 0, ...config } as VisualizerConfig,
  } as Layer;
}

function titleLayer(design: Design): Layer {
  return {
    id: 'title',
    name: '타이틀',
    type: 'text',
    visible: true,
    locked: false,
    z: 30,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: { x: 0.5, y: 0.93, w: 0.9, h: 0.06, rotation: 0, opacity: 1 },
    data: {
      ...DEFAULT_TEXT,
      content: `${design.name} — ${design.note.split(' — ')[0]}`,
      size: 26,
      weight: 500,
      letterSpacing: 6,
      uppercase: true,
      color: 'rgba(226,234,246,0.72)',
      shadow: false,
    },
  } as Layer;
}

export function designProject(design: Design, config: Partial<VisualizerConfig>, withTitle = true): ProjectState {
  const project = createProject('LJÓMA V2.1 UAT', '16:9');
  const layers: Layer[] = [background(), visualizerLayer(design, config)];
  if (withTitle) layers.push(titleLayer(design));
  return { ...project, layers, effects: defaultEffects(), fps: FPS };
}

// ── audio ──────────────────────────────────────────────────────────────────

/** A 16-bit WAV of the same samples, so the MP4 carries the track itself. */
export function writeWav(file: string, samples: Float32Array, sampleRate = 48000): void {
  const bytes = Buffer.alloc(44 + samples.length * 2);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(36 + samples.length * 2, 4);
  bytes.write('WAVE', 8);
  bytes.write('fmt ', 12);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(sampleRate, 24);
  bytes.writeUInt32LE(sampleRate * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i += 1) {
    const value = Math.max(-1, Math.min(1, samples[i]));
    bytes.writeInt16LE(Math.round(value * 32767), 44 + i * 2);
  }
  writeFileSync(file, bytes);
}

// ── rendering ──────────────────────────────────────────────────────────────

/** The visualizer frame at `time`, with the render loop's smoothing chain. */
function frameAt(config: VisualizerConfig, audio: Float32Array, time: number, sampleRate = 48000, warmFrom = 0): VisualizerFrame {
  const fps = FPS;
  let previous: VisualizerFrame | null = null;
  const from = Math.max(0, Math.round(warmFrom * fps));
  const until = Math.round(time * fps);
  let frame = buildFrame(analyzeMono(audio, sampleRate, from / fps, config.fftSize), config, 0, from / fps);
  for (let index = from + 1; index <= until; index += 1) {
    const moment = index / fps;
    const built = buildFrame(analyzeMono(audio, sampleRate, moment, config.fftSize), config, 0, moment);
    frame = smoothFrame(previous ?? frame, built, config.smoothing);
    previous = frame;
  }
  return frame;
}

function drawScene(ctx: CanvasRenderingContext2D, project: ProjectState, frame: VisualizerFrame, time: number, duration: number): void {
  renderFrame(ctx, {
    project,
    time,
    duration,
    visualizer: frame,
    lyrics: null,
    tokens: { title: 'LJÓMA', artist: 'V2.1 UAT', album: '', index: '1', total: '1', time: '0:00', playlist: '' },
    artwork: null,
    background: null,
    backgroundVideo: null,
    analysis: analysisFromFrame(frame, time, duration > 0 ? time / duration : 0),
    showPlaceholders: false,
  });
}

export function renderStill(
  design: Design,
  config: Partial<VisualizerConfig>,
  audio: Float32Array,
  time: number,
  duration: number,
  file: string,
): VisualizerFrame {
  const project = designProject(design, config);
  const comp = compOf('16:9');
  const surface = canvasSurface(WIDTH, HEIGHT);
  const visualizer = project.layers.find((layer) => layer.type === 'visualizer')!.data as VisualizerConfig;
  const frame = frameAt(visualizer, audio, time);
  surface.ctx.setTransform(1, 0, 0, 1, 0, 0);
  surface.ctx.clearRect(0, 0, WIDTH, HEIGHT);
  surface.ctx.setTransform(WIDTH / comp.width, 0, 0, HEIGHT / comp.height, 0, 0);
  drawScene(surface.ctx, project, frame, time, duration);
  surface.save(file);
  return frame;
}

function grabFrame(ffmpeg: string, video: string, file: string, time: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(time), '-i', video, '-frames:v', '1', file]);
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`frame ${code}: ${stderr.slice(-400)}`))));
  });
}

function ffmpegPipe(args: string[], input: () => Buffer | null, total: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(args[0], args.slice(1), { stdio: ['pipe', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
      if (stderr.length > 4000) stderr = stderr.slice(-4000);
    });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg ${code}: ${stderr}`))));
    void (async () => {
      for (let index = 0; index < total; index += 1) {
        const buffer = input();
        if (!buffer) break;
        if (!child.stdin.write(buffer)) await new Promise((res) => child.stdin.once('drain', res));
      }
      child.stdin.end();
    })().catch(reject);
  });
}

export interface VideoResult {
  file: string;
  frames: number;
  seconds: number;
}

/** Renders one MP4 (video + the sample track's audio) for a design. */
export async function renderVideo(
  design: Design,
  config: Partial<VisualizerConfig>,
  options: { audio: Float32Array; seconds: number; ffmpeg: string; outDir: string; videoDir: string },
): Promise<VideoResult> {
  const { audio, seconds, ffmpeg, outDir } = options;
  const project = designProject(design, config);
  const visualizer = project.layers.find((layer) => layer.type === 'visualizer')!.data as VisualizerConfig;
  const total = Math.round(seconds * FPS);
  const surface = canvasSurface(WIDTH, HEIGHT);
  const comp = compOf('16:9');
  mkdirSync(outDir, { recursive: true });
  const silent = join(outDir, `${design.id}-silent.mp4`);
  const wav = join(outDir, `${design.id}-audio.wav`);
  writeWav(wav, audio);

  let previous: VisualizerFrame | null = null;
  let index = 0;
  const nextFrame = (): Buffer | null => {
    if (index >= total) return null;
    const time = index / FPS;
    const built = buildFrame(analyzeMono(audio, 48000, time, visualizer.fftSize), visualizer, total > 0 ? time / seconds : 0, time);
    const frame = previous ? smoothFrame(previous, built, visualizer.smoothing) : built;
    previous = frame;
    index += 1;
    surface.ctx.setTransform(1, 0, 0, 1, 0, 0);
    surface.ctx.clearRect(0, 0, WIDTH, HEIGHT);
    surface.ctx.setTransform(WIDTH / comp.width, 0, 0, HEIGHT / comp.height, 0, 0);
    drawScene(surface.ctx, project, frame, time, seconds);
    return surface.rgba();
  };

  await ffmpegPipe(
    [
      ffmpeg,
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgba',
      '-s',
      `${WIDTH}x${HEIGHT}`,
      '-r',
      String(FPS),
      '-i',
      'pipe:0',
      '-an',
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      '18',
      '-pix_fmt',
      'yuv420p',
      '-y',
      silent,
    ],
    nextFrame,
    total,
  );

  mkdirSync(options.videoDir, { recursive: true });
  const file = join(options.videoDir, `${design.id}.mp4`);
  await new Promise<void>((resolve, reject) => {
    const child = spawn(ffmpeg, [
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      silent,
      '-i',
      wav,
      '-c:v',
      'copy',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-shortest',
      '-movflags',
      '+faststart',
      '-y',
      file,
    ]);
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`mux ${code}: ${stderr.slice(-800)}`))));
  });
  return { file, frames: total, seconds };
}

// ── entry ──────────────────────────────────────────────────────────────────

export interface RunOptions {
  mode: 'stills' | 'video' | 'frames' | 'compare' | 'export' | 'all' | 'classic';
  set: 'before' | 'after';
  out: string;
  audioFile: string;
  ffmpeg: string;
  seconds: number;
  start: number;
  time: number;
  designs: string[];
  root: string;
}

export async function main(options: RunOptions): Promise<void> {
  registerV2Fonts();
  const out = options.out;
  mkdirSync(out, { recursive: true });
  const designs = DESIGNS.filter((design) => options.designs.includes(design.id));
  const configOf = (design: Design) => {
    const config = options.set === 'after' ? design.after : design.before;
    if (!Object.keys(config).length) {
      throw new Error(`this checkout does not ship the V2.1 preset for ${design.name}`);
    }
    return config;
  };

  // Decoding is synchronous from the caller's point of view only when awaited;
  // see `loadAudio` below.
  const audio = await loadAudio(options.audioFile, options.ffmpeg, options.start, options.seconds);
  const stillsDir = join(out, options.set, 'stills');
  mkdirSync(stillsDir, { recursive: true });

  if (options.mode === 'stills' || options.mode === 'all') {
    const files: string[] = [];
    for (const design of designs) {
      const file = join(stillsDir, `${design.id}.png`);
      renderStill(design, configOf(design), audio, options.time, options.seconds, file);
      files.push(file);
      console.log(`still  ${design.name} → ${file}`);
    }
    writeContactSheet(files, 2, join(out, options.set, 'contact-sheet.png'), 960, 540);
  }

  if (options.mode === 'classic') {
    renderClassic({
      out,
      audio,
      time: options.time,
      seconds: options.seconds,
      ids: options.designs,
    });
    return;
  }

  if (options.mode === 'compare') {
    const files = renderCompare(out, designs);
    console.log(`compare → ${files.join(', ')}`);
    return;
  }

  if (options.mode === 'export') {
    const results: ExportParity[] = [];
    for (const design of designs) {
      const parity = await exportAndCompare(design, configOf(design), {
        out,
        audioFile: options.audioFile,
        ffmpeg: options.ffmpeg,
        start: options.start,
        seconds: options.seconds,
        time: options.time,
        root: options.root,
      });
      results.push(parity);
      console.log(
        `export ${design.name} → ${parity.video} · parity PSNR ${parity.psnr.toFixed(1)} dB · 구조 ${parity.structuralPsnr.toFixed(1)} dB · changed ${(parity.changedRatio * 100).toFixed(2)}%`,
      );
    }
    writeFileSync(join(out, 'export', 'parity.json'), JSON.stringify(results, null, 2));
    return;
  }

  if (options.mode === 'video' || options.mode === 'all') {
    const videoDir = join(out, options.set, 'videos');
    const framesDir = join(out, options.set, 'frames');
    mkdirSync(framesDir, { recursive: true });
    for (const design of designs) {
      const started = Date.now();
      const result = await renderVideo(design, configOf(design), {
        audio,
        seconds: options.seconds,
        ffmpeg: options.ffmpeg,
        outDir: join(out, 'tmp'),
        videoDir,
      });
      // A representative frame, taken from the encoded MP4 itself, so the PNG
      // proves what the file actually plays (WO-05).
      await grabFrame(options.ffmpeg, result.file, join(framesDir, `${design.id}.png`), options.time);
      console.log(`video  ${design.name} → ${result.file} (${result.frames} frames, ${((Date.now() - started) / 1000).toFixed(1)}s)`);
    }
  }
}

/**
 * Before | After for the eight Classic presets, and the two sheets the work
 * order asks for:
 *
 *   classic-8/<id>.png            the V2.1 still of every preset
 *   classic-8/before/<id>.png     the same preset on 7eb9941
 *   classic-8-after-sheet.png      all eight After stills, captioned
 *   classic-8-before-after-sheet.png   the eight pairs, before | after
 */
export function renderClassic(options: {
  out: string;
  audio: Float32Array;
  time: number;
  seconds: number;
  ids: string[];
}): void {
  const dir = join(options.out, 'classic-8');
  const beforeDir = join(dir, 'before');
  mkdirSync(beforeDir, { recursive: true });
  const designs = CLASSIC_DESIGNS.filter((design) => options.ids.includes(design.id));
  const afterFiles: string[] = [];
  const beforeFiles: string[] = [];
  const captions: string[] = [];
  for (const design of designs) {
    const afterFile = join(dir, `${design.id}.png`);
    renderStill(design, design.after, options.audio, options.time, options.seconds, afterFile);
    const beforeFile = join(beforeDir, `${design.id}.png`);
    renderStill(design, design.before, options.audio, options.time, options.seconds, beforeFile);
    afterFiles.push(afterFile);
    beforeFiles.push(beforeFile);
    captions.push(`${design.name} — ${design.note}`);
    console.log(`classic ${design.name} → ${afterFile}`);
  }
  writeCaptionSheet(afterFiles, captions, join(options.out, 'classic-8-after-sheet.png'), 4, 960, 540, (design) => 'V2.1');
  writePairSheet(beforeFiles, afterFiles, designs, join(options.out, 'classic-8-before-after-sheet.png'));
}

/** A captioned contact sheet: one still per cell, its name on a dark band. */
function writeCaptionSheet(
  files: string[],
  captions: string[],
  file: string,
  columns: number,
  cellWidth: number,
  cellHeight: number,
  tag: (item: string) => string,
): void {
  const rows = Math.ceil(files.length / columns);
  const band = 46;
  const canvas = new Canvas(cellWidth * columns, (cellHeight + band) * rows);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = '#05060d';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  files.forEach((source, index) => {
    const x = (index % columns) * cellWidth;
    const y = Math.floor(index / columns) * (cellHeight + band);
    const image = new Image();
    image.src = readFileSync(source);
    ctx.drawImage(image as unknown as CanvasImageSource, x, y, cellWidth, cellHeight);
    ctx.fillStyle = '#05060d';
    ctx.fillRect(x, y + cellHeight, cellWidth, band);
    ctx.fillStyle = 'rgba(236,242,252,0.88)';
    ctx.font = `500 19px Pretendard, "Noto Sans KR", system-ui, sans-serif`;
    ctx.fillText(captions[index] ?? '', x + 18, y + cellHeight + 30);
    ctx.fillStyle = 'rgba(236,242,252,0.4)';
    ctx.font = `600 15px Pretendard, "Noto Sans KR", system-ui, sans-serif`;
    ctx.fillText(tag(source), x + cellWidth - 78, y + cellHeight + 30);
  });
  writeFileSync(file, canvas.toBufferSync('png') as Buffer);
}

/** The eight presets side by side: 7eb9941 on the left, V2.1 on the right. */
function writePairSheet(before: string[], after: string[], designs: Design[], file: string): void {
  const cellW = 640;
  const cellH = 360;
  const band = 40;
  const width = cellW * 2;
  const height = (cellH + band) * designs.length;
  const canvas = new Canvas(width, height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = '#05060d';
  ctx.fillRect(0, 0, width, height);
  designs.forEach((design, index) => {
    const y = index * (cellH + band);
    [before[index], after[index]].forEach((source, column) => {
      const image = new Image();
      image.src = readFileSync(source);
      ctx.drawImage(image as unknown as CanvasImageSource, column * cellW, y, cellW, cellH);
      ctx.fillStyle = column === 0 ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.92)';
      ctx.font = `600 18px Pretendard, "Noto Sans KR", system-ui, sans-serif`;
      ctx.fillText(column === 0 ? 'BEFORE · 7eb9941' : 'AFTER · V2.1', column * cellW + 20, y + 32);
    });
    ctx.fillStyle = '#05060d';
    ctx.fillRect(0, y + cellH, width, band);
    ctx.fillStyle = 'rgba(236,242,252,0.88)';
    ctx.font = `500 18px Pretendard, "Noto Sans KR", system-ui, sans-serif`;
    ctx.fillText(`${design.name} — ${design.note}`, 18, y + cellH + 27);
  });
  writeFileSync(file, canvas.toBufferSync('png') as Buffer);
}

/**
 * Before | After sheets: the same design, the same second of the same track, the
 * same background — one picture each side, captioned.
 */
export function renderCompare(out: string, designs: Design[]): string[] {
  const dir = join(out, 'compare');
  mkdirSync(dir, { recursive: true });
  const width = 1920;
  const cellW = width / 2;
  const cellH = 1080 * (cellW / 1920);
  const height = Math.round(cellH + 96);
  const files: string[] = [];
  for (const design of designs) {
    const canvas = new Canvas(width, height);
    const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
    ctx.fillStyle = '#05060d';
    ctx.fillRect(0, 0, width, height);
    const rows: Array<[string, string]> = [
      ['BEFORE', join(out, 'before', 'stills', `${design.id}.png`)],
      ['AFTER', join(out, 'after', 'stills', `${design.id}.png`)],
    ];
    rows.forEach(([label, file], index) => {
      const image = new Image();
      image.src = readFileSync(file);
      const x = index * cellW;
      ctx.drawImage(image as unknown as CanvasImageSource, x, 0, cellW, cellH);
      ctx.fillStyle = index === 0 ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.9)';
      ctx.font = `600 22px Pretendard, "Noto Sans KR", system-ui, sans-serif`;
      ctx.fillText(label, x + 40, 50);
      ctx.font = `500 22px Pretendard, "Noto Sans KR", system-ui, sans-serif`;
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      ctx.fillText(index === 0 ? 'V2 (release/v1.0.0-final 806dddf)' : 'V2.1 Premium Polish', x + 40, 80);
    });
    ctx.fillStyle = 'rgba(232,238,255,0.9)';
    ctx.font = `600 30px Pretendard, "Noto Sans KR", system-ui, sans-serif`;
    ctx.fillText(`${design.name} — ${design.note}`, 40, cellH + 62);
    const file = join(dir, `${design.id}.png`);
    writeFileSync(file, canvas.toBufferSync('png') as Buffer);
    files.push(file);
  }
  return files;
}

// ── the real Companion export ─────────────────────────────────────────────

function withTrack(
  design: Design,
  config: Partial<VisualizerConfig>,
  audioFile: string,
  start: number,
  seconds: number,
  sourceDuration: number,
): ProjectState {
  const project = designProject(design, config);
  return {
    ...project,
    name: `LJOMA V2.1 ${design.name}`,
    tracks: [
      {
        id: 'trk-uat',
        fileName: basename(audioFile),
        title: design.name,
        artist: 'LJÓMA V2.1 UAT',
        album: '',
        trackNo: null,
        year: null,
        codec: 'mp3',
        container: 'mp3',
        duration: sourceDuration,
        sampleRate: 48000,
        channels: 2,
        bitrate: null,
        trimStart: start,
        trimEnd: Math.min(sourceDuration, start + seconds),
        volume: 1,
        fadeIn: 0,
        fadeOut: 0,
        crossfade: 0,
        lyrics: null,
        missing: false,
      },
    ] as ProjectState['tracks'],
  };
}

export interface ExportParity {
  design: string;
  video: string;
  still: string;
  psnr: number;
  structuralPsnr: number;
  changedRatio: number;
}

/**
 * Exports a design through the Companion itself — the shipping MP4 pipeline —
 * and compares the frame at `time` in that file with the still the preview
 * renderer draws at the same moment (the WO-05 Preview/Export parity check).
 */
export async function exportAndCompare(
  design: Design,
  config: Partial<VisualizerConfig>,
  options: { out: string; audioFile: string; ffmpeg: string; start: number; seconds: number; time: number; root: string },
): Promise<ExportParity> {
  const dir = join(options.out, 'export');
  const media = join(dir, 'media');
  mkdirSync(media, { recursive: true });
  const projectFile = join(dir, `${design.id}.ljoma.json`);
  const sourceDuration = await mediaDuration(options.audioFile, options.ffmpeg);
  const project = withTrack(design, config, options.audioFile, options.start, options.seconds, sourceDuration);
  writeFileSync(projectFile, JSON.stringify(project, null, 2));
  copyFileSync(options.audioFile, join(media, basename(options.audioFile)));

  const renderDir = join(dir, `${design.id}-render`);
  await runProcess(
    process.execPath,
    [
      join(options.root, 'companion/dist/companion.mjs'),
      'render',
      '--project',
      projectFile,
      '--media',
      media,
      '--out',
      renderDir,
      '--preset',
      'youtube-standard',
      '--width',
      '1920',
      '--height',
      '1080',
      '--fps',
      '30',
      '--encoder',
      'libx264',
      '--name',
      `ljoma-v21-${design.id}`,
    ],
    { ...process.env, FFMPEG: options.ffmpeg },
  );

  const produced = readdirSync(renderDir).find((file) => file.endsWith('.mp4'));
  if (!produced) throw new Error('the Companion wrote no MP4');
  const video = join(renderDir, produced);
  const frame = join(dir, `${design.id}-frame.png`);
  await runProcess(options.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(options.time), '-i', video, '-frames:v', '1', frame]);
  const still = join(options.out, 'after', 'stills', `${design.id}.png`);
  const diff = await compareImages(still, frame, 1920, 1080);
  return { design: design.id, video, still, psnr: diff.psnr, structuralPsnr: diff.structuralPsnr, changedRatio: diff.changedRatio };
}

function mediaDuration(file: string, ffmpeg: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = ffmpeg.replace(/ffmpeg$/, 'ffprobe');
    const child = spawn(probe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', file]);
    let out = '';
    child.stdout?.on('data', (chunk: Buffer) => (out += chunk.toString()));
    child.on('error', reject);
    child.on('close', (code) => {
      const value = Number(out.trim());
      if (code === 0 && Number.isFinite(value) && value > 0) resolve(value);
      else reject(new Error(`ffprobe ${code}: ${out}`));
    });
  });
}

function runProcess(bin: string, args: string[], env: NodeJS.ProcessEnv): Promise<void> {  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { env, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${bin} ${code}: ${stderr.slice(-600)}`))));
  });
}

async function loadAudio(file: string, ffmpeg: string, start: number, seconds: number): Promise<Float32Array> {
  const result = spawn(ffmpeg, [
    '-hide_banner',
    '-loglevel',
    'error',
    '-ss',
    String(start),
    '-t',
    String(seconds),
    '-i',
    file,
    '-ac',
    '1',
    '-ar',
    '48000',
    '-f',
    'f32le',
    '-',
  ]);
  const chunks: Buffer[] = [];
  result.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
  await new Promise<void>((resolve, reject) => {
    result.on('error', reject);
    result.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg decode ${code}`))));
  });
  const buffer = Buffer.concat(chunks);
  const samples = new Float32Array(buffer.length / 4);
  for (let i = 0; i < samples.length; i += 1) samples[i] = buffer.readFloatLE(i * 4);
  return samples;
}
