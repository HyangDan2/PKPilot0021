/**
 * LJÓMA Unified Visualizer — Before / After contact sheet harness.
 *
 * Renders the 22 shipped looks through the shipping path — `analyzeMono` →
 * `buildFrame` → `renderFrame` → `renderScene` → `drawVisualizerV2` — on the
 * Skia rasteriser the preview uses, with one project composition, one background
 * and one decoded track for every cell. The same file is bundled and run in a
 * checkout of the baseline (`3aaad05`) and in the refactor branch, so a
 * difference in the sheet can only come from the code.
 *
 *   node tools/unified-qa/run.mjs --set before   # run inside the baseline worktree
 *   node tools/unified-qa/run.mjs --set after
 *
 * Artefacts stay outside the repository:
 *   /workspace/downloads/ljoma-unified-visualizer/before|after/<preset>.png
 *   /workspace/downloads/ljoma-unified-visualizer/contact-sheet-1..4.png
 */

import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Canvas, Image } from 'skia-canvas';
import { analyzeMono } from '../../src/core/visualizer/fft';
import { buildFrame, type VisualizerFrame } from '../../src/core/visualizer/frame';
import { analysisFromFrame } from '../../src/core/audio/analysis';
import { renderFrame } from '../../src/core/render/frame';
import { createProject, type ProjectState } from '../../src/core/project/types';
import { DEFAULT_TEXT, DEFAULT_VISUALIZER, compOf, defaultEffects } from '../../src/core/scene/defaults';
import type { Layer, VisualizerConfig } from '../../src/core/scene/types';
import { V2_PRESETS } from '../../src/core/visualizer/v2/types';
import { canvasSurface, registerV2Fonts } from '../v2-qa/render';

const WIDTH = 1280;
const HEIGHT = 720;
const FPS = 30;

export interface RunOptions {
  set: 'before' | 'after';
  out: string;
  audio: string;
  ffmpeg: string;
  /** Seconds into the track the still is taken. */
  time: number;
  /** Decode window start (the visualizer only sees this window). */
  start: number;
  seconds: number;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The layer box each look is drawn in — the footprint its design assumes. */
const BOXES: Record<string, Box> = {
  // V3 colour references
  chroma: { x: 0.5, y: 0.47, w: 0.8, h: 0.86 },
  spectra: { x: 0.5, y: 0.5, w: 0.92, h: 0.62 },
  pulse: { x: 0.5, y: 0.46, w: 0.7, h: 0.82 },
  iris: { x: 0.5, y: 0.47, w: 0.8, h: 0.86 },
  // AE overlays
  'ae-horizon': { x: 0.5, y: 0.5, w: 0.88, h: 0.44 },
  'ae-center': { x: 0.5, y: 0.5, w: 0.88, h: 0.44 },
  'ae-ring': { x: 0.5, y: 0.47, w: 0.8, h: 0.86 },
  'ae-eclipse': { x: 0.5, y: 0.46, w: 0.7, h: 0.82 },
  'ae-wave': { x: 0.5, y: 0.5, w: 0.92, h: 0.62 },
  'ae-needle': { x: 0.5, y: 0.5, w: 0.88, h: 0.44 },
  // premium
  pure: { x: 0.5, y: 0.47, w: 0.8, h: 0.86 },
  silk: { x: 0.5, y: 0.5, w: 0.92, h: 0.62 },
  prism: { x: 0.5, y: 0.46, w: 0.7, h: 0.82 },
  nova: { x: 0.5, y: 0.47, w: 0.8, h: 0.8 },
  // classic
  'soft-breathing': { x: 0.5, y: 0.47, w: 0.8, h: 0.86 },
  'aurora-silk': { x: 0.5, y: 0.5, w: 0.92, h: 0.62 },
  'idol-bounce': { x: 0.5, y: 0.46, w: 0.66, h: 0.78 },
  'city-groove': { x: 0.5, y: 0.5, w: 0.88, h: 0.4 },
  'bass-impact': { x: 0.5, y: 0.47, w: 0.8, h: 0.8 },
  'digital-beat': { x: 0.5, y: 0.5, w: 0.86, h: 0.42 },
  stardust: { x: 0.5, y: 0.46, w: 0.66, h: 0.78 },
  'cinematic-rise': { x: 0.5, y: 0.47, w: 0.66, h: 0.74 },
};

/** The sheet grouping: four sheets of six / six / six / four looks. */
export const SHEETS: string[][] = [
  ['chroma', 'spectra', 'pulse', 'iris', 'ae-horizon', 'ae-center'],
  ['ae-ring', 'ae-eclipse', 'ae-wave', 'ae-needle', 'pure', 'silk'],
  ['prism', 'nova', 'soft-breathing', 'aurora-silk', 'idol-bounce', 'city-groove'],
  ['bass-impact', 'digital-beat', 'stardust', 'cinematic-rise'],
];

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

function visualizerLayer(id: string, config: VisualizerConfig): Layer {
  const box = BOXES[id] ?? { x: 0.5, y: 0.5, w: 0.8, h: 0.7 };
  return {
    id: 'viz',
    name: id,
    type: 'visualizer',
    visible: true,
    locked: false,
    z: 20,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: { x: box.x, y: box.y, w: box.w, h: box.h, rotation: 0, opacity: 1 },
    data: config,
  } as Layer;
}

function labelLayer(id: string, config: VisualizerConfig): Layer {
  const note = V2_PRESETS.find((preset) => preset.id === id)?.note ?? '';
  return {
    id: 'label',
    name: 'label',
    type: 'text',
    visible: true,
    locked: false,
    z: 30,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: { x: 0.5, y: 0.94, w: 0.92, h: 0.07, rotation: 0, opacity: 1 },
    data: {
      ...DEFAULT_TEXT,
      content: `${id}  ·  ${note}`,
      size: 30,
      weight: 500,
      letterSpacing: 2,
      uppercase: false,
      color: 'rgba(226,234,246,0.78)',
      shadow: false,
    },
  } as Layer;
}

function projectFor(id: string, config: VisualizerConfig): ProjectState {
  const project = createProject('LJÓMA Unified Visualizer', '16:9');
  return {
    ...project,
    layers: [background(), visualizerLayer(id, config), labelLayer(id, config)],
    effects: defaultEffects(),
    fps: FPS,
  };
}

/** The visualizer frame at `time` for one configuration. */
function frameAt(config: VisualizerConfig, audio: Float32Array, time: number): VisualizerFrame {
  const built = buildFrame(analyzeMono(audio, 48000, time, config.fftSize), config, 0, time);
  return built;
}

export function renderPresetStill(id: string, config: VisualizerConfig, audio: Float32Array, time: number, file: string): VisualizerFrame {
  const project = projectFor(id, config);
  const comp = compOf('16:9');
  const surface = canvasSurface(WIDTH, HEIGHT);
  const frame = frameAt(config, audio, time);
  surface.ctx.setTransform(1, 0, 0, 1, 0, 0);
  surface.ctx.clearRect(0, 0, WIDTH, HEIGHT);
  surface.ctx.setTransform(WIDTH / comp.width, 0, 0, HEIGHT / comp.height, 0, 0);
  renderFrame(surface.ctx, {
    project,
    time,
    duration: 12,
    visualizer: frame,
    lyrics: null,
    tokens: { title: 'LJÓMA', artist: 'Unified Visualizer QA', album: '', index: '1', total: '1', time: '0:00', playlist: '' },
    artwork: null,
    background: null,
    backgroundVideo: null,
    analysis: analysisFromFrame(frame, time, 0.3),
    showPlaceholders: false,
  });
  surface.save(file);
  return frame;
}

// ── audio ──────────────────────────────────────────────────────────────────

function loadAudio(file: string, ffmpeg: string, start: number, seconds: number): Promise<Float32Array> {
  const result = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-ss', String(start), '-t', String(seconds), '-i', file, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-']);
  const chunks: Buffer[] = [];
  result.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
  return new Promise((resolve, reject) => {
    result.on('error', reject);
    result.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`ffmpeg decode failed (${code})`));
        return;
      }
      const buffer = Buffer.concat(chunks);
      const samples = new Float32Array(buffer.length / 4);
      for (let i = 0; i < samples.length; i += 1) samples[i] = buffer.readFloatLE(i * 4);
      resolve(samples);
    });
  });
}

// ── image metrics ──────────────────────────────────────────────────────────

interface Raw {
  data: Buffer;
  width: number;
  height: number;
}

function loadRaw(file: string, width: number, height: number): Raw {
  const canvas = new Canvas(width, height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  const image = new Image();
  image.src = readFileSync(file);
  ctx.drawImage(image as unknown as CanvasImageSource, 0, 0, width, height);
  return { data: canvas.toBufferSync('raw') as Buffer, width, height };
}

function grey(raw: Raw): Float64Array {
  const out = new Float64Array(raw.width * raw.height);
  for (let i = 0, p = 0; i < raw.data.length; i += 4, p += 1) {
    out[p] = 0.2126 * raw.data[i] + 0.7152 * raw.data[i + 1] + 0.0722 * raw.data[i + 2];
  }
  return out;
}

/** Structural similarity over 8×8 windows — the number the QA report quotes. */
function ssim(a: Raw, b: Raw): number {
  const left = grey(a);
  const right = grey(b);
  const { width, height } = a;
  const C1 = (0.01 * 255) ** 2;
  const C2 = (0.03 * 255) ** 2;
  let total = 0;
  let windows = 0;
  for (let y = 0; y + 8 <= height; y += 8) {
    for (let x = 0; x + 8 <= width; x += 8) {
      let sa = 0;
      let sb = 0;
      let saa = 0;
      let sbb = 0;
      let sab = 0;
      for (let dy = 0; dy < 8; dy += 1) {
        for (let dx = 0; dx < 8; dx += 1) {
          const va = left[(y + dy) * width + x + dx];
          const vb = right[(y + dy) * width + x + dx];
          sa += va;
          sb += vb;
          saa += va * va;
          sbb += vb * vb;
          sab += va * vb;
        }
      }
      const n = 64;
      const ma = sa / n;
      const mb = sb / n;
      const va = saa / n - ma * ma;
      const vb = sbb / n - mb * mb;
      const cov = sab / n - ma * mb;
      total += ((2 * ma * mb + C1) * (2 * cov + C2)) / ((ma * ma + mb * mb + C1) * (va + vb + C2));
      windows += 1;
    }
  }
  return windows ? total / windows : 1;
}

function pixelDiff(a: Raw, b: Raw) {
  const length = Math.min(a.data.length, b.data.length);
  let sumSq = 0;
  let changed = 0;
  let maxDiff = 0;
  for (let i = 0; i < length; i += 4) {
    for (let c = 0; c < 3; c += 1) {
      const d = a.data[i + c] - b.data[i + c];
      const abs = Math.abs(d);
      if (abs > maxDiff) maxDiff = abs;
      sumSq += d * d;
      if (abs > 2) {
        changed += 1;
        break;
      }
    }
  }
  const mse = length / 4 ? sumSq / (length * 0.75) : 0;
  return {
    psnr: mse === 0 ? 99 : Math.round(10 * Math.log10((255 * 255) / mse) * 100) / 100,
    changedRatio: Math.round((changed / (length / 4)) * 100000) / 100000,
    maxChannelDiff: maxDiff,
  };
}

/** One sheet: Before left, After right, six rows. */
function writeSheet(file: string, ids: string[], beforeDir: string, afterDir: string): void {
  const cellW = WIDTH / 2;
  const cellH = HEIGHT / 2;
  const canvas = new Canvas(cellW * 2, cellH * ids.length);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = '#05060d';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ids.forEach((id, row) => {
    const images: Array<[string, string]> = [
      [join(beforeDir, `${id}.png`), 'BEFORE · 3aaad05'],
      [join(afterDir, `${id}.png`), 'AFTER · refactor/unified-visualizer'],
    ];
    images.forEach(([source, caption], column) => {
      const image = new Image();
      image.src = readFileSync(source);
      ctx.drawImage(image as unknown as CanvasImageSource, column * cellW, row * cellH, cellW, cellH);
      ctx.fillStyle = 'rgba(5,6,13,0.72)';
      ctx.fillRect(column * cellW, row * cellH, cellW, 22);
      ctx.fillStyle = column === 0 ? '#ff9a9a' : '#8ef0c8';
      ctx.font = '600 13px Pretendard, sans-serif';
      ctx.fillText(caption, column * cellW + 8, row * cellH + 15);
    });
  });
  writeFileSync(file, canvas.toBufferSync('png') as Buffer);
}

// ── performance ────────────────────────────────────────────────────────────

function measureFrames(config: VisualizerConfig, audio: Float32Array, frames: number): number {
  const comp = compOf('16:9');
  const surface = canvasSurface(640, 360);
  surface.ctx.setTransform(640 / comp.width, 0, 0, 360 / comp.height, 0, 0);
  const project = projectFor('perf', config);
  const started = performance.now();
  for (let index = 0; index < frames; index += 1) {
    const time = 3 + index / FPS;
    const frame = buildFrame(analyzeMono(audio, 48000, time, config.fftSize), config, 0, time);
    renderFrame(surface.ctx, {
      project,
      time,
      duration: 12,
      visualizer: frame,
      lyrics: null,
      tokens: { title: 'LJÓMA', artist: 'perf', album: '', index: '1', total: '1', time: '0:00', playlist: '' },
      artwork: null,
      background: null,
      backgroundVideo: null,
      analysis: analysisFromFrame(frame, time, 0.3),
      showPlaceholders: false,
    });
  }
  return (performance.now() - started) / frames;
}

// ── entry ──────────────────────────────────────────────────────────────────

export interface SheetReport {
  set: string;
  presets: Array<{ id: string; name: string; note: string }>;
  timings: Record<string, number>;
}

export async function main(options: RunOptions): Promise<SheetReport> {
  registerV2Fonts();
  const dir = join(options.out, options.set);
  mkdirSync(dir, { recursive: true });
  const audio = await loadAudio(options.audio, options.ffmpeg, options.start, options.seconds);
  const presets: SheetReport['presets'] = [];
  for (const entry of V2_PRESETS) {
    const config = { ...DEFAULT_VISUALIZER, smoothing: 0, ...entry.config } as VisualizerConfig;
    renderPresetStill(entry.id, config, audio, options.time, join(dir, `${entry.id}.png`));
    presets.push({ id: entry.id, name: entry.name, note: entry.note });
  }
  const timings: Record<string, number> = {};
  for (const id of ['pure', 'nova', 'chroma', 'ae-ring', 'cinematic-rise']) {
    const entry = V2_PRESETS.find((preset) => preset.id === id);
    if (!entry) continue;
    const config = { ...DEFAULT_VISUALIZER, smoothing: 0, ...entry.config } as VisualizerConfig;
    timings[id] = Math.round(measureFrames(config, audio, 40) * 100) / 100;
  }
  return { set: options.set, presets, timings };
}

/** Compares every preset pair and writes the metrics next to the sheets. */
export function compareAll(out: string, ids: string[]): Array<Record<string, number | string>> {
  const rows: Array<Record<string, number | string>> = [];
  for (const id of ids) {
    const before = loadRaw(join(out, 'before', `${id}.png`), WIDTH, HEIGHT);
    const after = loadRaw(join(out, 'after', `${id}.png`), WIDTH, HEIGHT);
    const diff = pixelDiff(before, after);
    rows.push({ id, identity: before.data.equals(after.data) ? 1 : 0, ssim: Math.round(ssim(before, after) * 10000) / 10000, ...diff });
  }
  writeFileSync(join(out, 'before-vs-after.json'), JSON.stringify(rows, null, 2));
  return rows;
}

export function sheets(out: string): string[] {
  const files: string[] = [];
  SHEETS.forEach((ids, index) => {
    const file = join(out, `contact-sheet-${index + 1}.png`);
    writeSheet(file, ids, join(out, 'before'), join(out, 'after'));
    files.push(file);
  });
  return files;
}
