/**
 * LJÓMA V3 Gate 1 — Visual QA (VQA-01 … VQA-10), before/after harness.
 *
 * The same file is run twice: once on the pre-correction tree and once on the
 * corrected one, with the same audio, the same background and the same code
 * paths (`analyzeMono` → `buildFrame` → `renderFrame` → `renderScene` →
 * `drawVisualizerV2` / `drawVfxLayer`). Everything it writes lands in one
 * folder per revision, so the report can put the two sets side by side.
 *
 *   node tools/qa-v3.mjs --mode vqa --out <dir>
 *
 * It only imports modules and functions that exist in both revisions, so the
 * "before" numbers are produced by the same measurement code as the "after"
 * ones — not quoted from a different script.
 */

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Canvas, Image } from 'skia-canvas';
import { analyzeMono } from '../../src/core/visualizer/fft';
import { analysisFromFrame } from '../../src/core/audio/analysis';
import { buildFrame, smoothFrame, type VisualizerFrame } from '../../src/core/visualizer/frame';
import { renderFrame } from '../../src/core/render/frame';
import { registerImage } from '../../src/core/render/scene';
import { createProject, type ProjectState } from '../../src/core/project/types';
import { DEFAULT_TEXT, DEFAULT_VISUALIZER, compOf, createVisualizerLayer, createVfxLayer, defaultEffects } from '../../src/core/scene/defaults';
import type { Layer, VisualizerConfig, VfxKind } from '../../src/core/scene/types';
import { classicPresets, creativePresets, premiumPresets, v2PresetById } from '../../src/core/visualizer/v2/types';
import { COLOR_RENDER_IDS, colorRenderAt, hexToHsl, type VisualizerColorRenderMode } from '../../src/core/visualizer/v3/colorRender';
import { stardustParticles } from '../../src/core/vfx/render';
import { installGrainSurface, registerFonts } from '../../companion/src/canvas';

const W = 1920;
const H = 1080;
const FPS = 30;
const TIME = 4.2;

/** Decodes the same real track for every case, through the same decoder. */
async function decodeAudio(path: string, seconds = 12): Promise<Float32Array> {
  const { spawn } = await import('node:child_process');
  const ffmpeg = process.env.FFMPEG_PATH ?? 'ffmpeg';
  return new Promise((resolve, reject) => {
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

// ── scene building (identical primitives for every case) ──────────────────

const FULL = { x: 0, y: 0, w: 1, h: 1 };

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

function photoBackground(url: string, dim = 0.3): Layer {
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
    data: { kind: 'image', gradient: { from: '#111528', to: '#04050c', angle: 150 }, imageUrl: url, fit: 'cover', blur: 0, dim, brightness: 1, offsetX: 0, offsetY: 0, zoom: 1 },
  } as Layer;
}

function vizLayer(id: string, name: string, config: VisualizerConfig, rect = { x: 0.12, y: 0.16, w: 0.76, h: 0.62 }, z = 5): Layer {
  const base = createVisualizerLayer(compOf('16:9'));
  return {
    ...base,
    id,
    name,
    z,
    transform: { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2, w: rect.w, h: rect.h, rotation: 0, opacity: 1 },
    data: { ...config, smoothing: 0 },
  } as Layer;
}

function vfxLayer(id: string, kind: VfxKind, rect = FULL, patch: Record<string, unknown> = {}, z = 20): Layer {
  const layer = createVfxLayer(kind, compOf('16:9'), [], { id });
  return { ...layer, ...patch, id, z, transform: { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2, w: rect.w, h: rect.h, rotation: 0, opacity: 1 } } as Layer;
}

function labelLayer(text: string, x = 0.3, y = 0.9, w = 0.4, size = 26): Layer {
  return {
    id: `label-${text}`,
    name: text,
    type: 'text',
    visible: true,
    locked: false,
    z: 400,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: { x: x + w / 2, y, w, h: 0.04, rotation: 0, opacity: 1 },
    data: { ...DEFAULT_TEXT, content: text, size, weight: 600, letterSpacing: 2.4, uppercase: true, align: 'center', color: 'rgba(232,238,255,0.88)', shadow: false, box: false },
  } as Layer;
}

function projectOf(layers: Layer[]): ProjectState {
  const project = createProject('LJÓMA V3 VQA', '16:9');
  return { ...project, layers, effects: defaultEffects(), fps: FPS };
}

const presetConfig = (id: string, patch: Partial<VisualizerConfig> = {}): VisualizerConfig =>
  ({ ...DEFAULT_VISUALIZER, ...(v2PresetById(id)!.config as VisualizerConfig), smoothing: 0, ...patch }) as VisualizerConfig;

// ── rendering ─────────────────────────────────────────────────────────────

interface Rendered {
  canvas: Canvas;
  rgba: Buffer;
}

function frameAt(audio: Float32Array, config: VisualizerConfig, time: number, previous: VisualizerFrame | null): VisualizerFrame {
  const source = analyzeMono(audio, 48000, time, config.fftSize ?? 2048);
  const built = buildFrame(source, config, time / 12, time);
  return previous ? smoothFrame(previous, built, 0) : built;
}

function renderAt(project: ProjectState, config: VisualizerConfig, audio: Float32Array, time: number, previous: VisualizerFrame | null = null): Rendered & { frame: VisualizerFrame } {
  const canvas = new Canvas(W, H);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  const comp = compOf('16:9');
  ctx.save();
  ctx.scale(W / comp.width, H / comp.height);
  const frame = frameAt(audio, config, time, previous);
  renderFrame(ctx, {
    project,
    time,
    duration: 12,
    visualizer: frame,
    lyrics: null,
    tokens: { title: 'LJÓMA', artist: 'VQA', album: '', index: '1', total: '1', time: '0:00', playlist: '' },
    artwork: null,
    background: null,
    backgroundVideo: null,
    analysis: analysisFromFrame(frame, time, time / 12),
    showPlaceholders: false,
  });
  ctx.restore();
  return { canvas, rgba: canvas.toBufferSync('raw') as Buffer, frame };
}

function save(canvas: Canvas, file: string): void {
  writeFileSync(file, canvas.toBufferSync('png') as Buffer);
}

/** Crops a region of a rendered frame into its own PNG (for seam close-ups). */
function crop(source: Canvas, file: string, rect: { x: number; y: number; w: number; h: number }, scale = 1): void {
  const canvas = new Canvas(Math.round(rect.w * scale), Math.round(rect.h * scale));
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  ctx.drawImage(source as unknown as CanvasImageSource, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w * scale, rect.h * scale);
  save(canvas, file);
}

function strip(frames: Canvas[], file: string, columns?: number): void {
  const cols = columns ?? Math.min(4, frames.length);
  const rows = Math.ceil(frames.length / cols);
  const cw = 480;
  const ch = 270;
  const canvas = new Canvas(cols * cw, rows * ch);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = '#05060d';
  ctx.fillRect(0, 0, cols * cw, rows * ch);
  frames.forEach((frame, index) => {
    const x = (index % cols) * cw;
    const y = Math.floor(index / cols) * ch;
    ctx.drawImage(frame as unknown as CanvasImageSource, x, y, cw, ch);
  });
  save(canvas, file);
}

// ── pixel & field measurements ────────────────────────────────────────────

function hueDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/**
 * The WO's own criterion, applied to the colour function: the difference
 * between the *first* and *last* rendered unit of a closed shape, against the
 * largest step between any two neighbours. A seam is a step much larger than a
 * neighbour step.
 */
function seamMetric(
  config: VisualizerConfig,
  units = 192,
  energy = 0.55,
  circular = true,
): { seam: number; worstNeighbour: number; ratio: number } {
  // `circular` is the flag the corrected renderer passes for a closed shape.
  // The pre-correction tree takes four arguments and ignores it, so the same
  // call measures the defect there and the fix here.
  const colours = Array.from({ length: units }, (_, i) => (colorRenderAt as unknown as (
    cfg: VisualizerConfig,
    u: number,
    e: number,
    t: number,
    closed?: boolean,
  ) => string | null)(config, i / units, energy, TIME, circular));
  const hues = colours.map((hex) => hexToHsl(hex!).h);
  const seam = hueDistance(hues[units - 1], hues[0]);
  let worst = 0;
  for (let i = 1; i < units; i += 1) worst = Math.max(worst, hueDistance(hues[i - 1], hues[i]));
  return { seam: Number(seam.toFixed(2)), worstNeighbour: Number(worst.toFixed(2)), ratio: Number((seam / Math.max(0.001, worst)).toFixed(2)) };
}

/** Largest frame-to-frame colour step of a time-based mode across a span. */
function motionMetric(config: VisualizerConfig, seconds: number, u = 0.3): { maxStep: number; at: number } {
  let maxStep = 0;
  let at = 0;
  let previous = colorRenderAt(config, u, 0.55, 0);
  const frames = Math.round(seconds * FPS);
  for (let i = 1; i <= frames; i += 1) {
    const time = i / FPS;
    const current = colorRenderAt(config, u, 0.55, time);
    const step = hueDistance(hexToHsl(previous!).h, hexToHsl(current!).h);
    if (step > maxStep) {
      maxStep = step;
      at = time;
    }
    previous = current;
  }
  return { maxStep: Number(maxStep.toFixed(2)), at: Number(at.toFixed(3)) };
}

/** Distinct core colours of an AE overlay, sampled over the shape. */
function colourLadder(config: VisualizerConfig, samples = 120): number {
  const set = new Set<string>();
  for (let i = 0; i < samples; i += 1) set.add(colorRenderAt(config, i / samples, 0.62, TIME)!);
  return set.size;
}

/** Reactivity contract probe: does the music change the colour at all? */
function reactivityMetric(config: VisualizerConfig, u = 0.37): { quiet: string; loud: string; changed: boolean } {
  const quiet = colorRenderAt({ ...config, colorAudioReactivity: 0 }, u, 0.02, TIME)!;
  const loud = colorRenderAt({ ...config, colorAudioReactivity: 0 }, u, 1.25, TIME)!;
  return { quiet, loud, changed: quiet !== loud };
}

/** Share of pixels at or near full brightness (over-bloom check). */
function clippedRatio(rgba: Buffer): number {
  let clipped = 0;
  let counted = 0;
  for (let i = 0; i < rgba.length; i += 4 * 7) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    if (r + g + b < 12) continue; // background stays background
    counted += 1;
    if (r >= 250 && g >= 250 && b >= 250) clipped += 1;
  }
  return counted ? Number(((clipped / counted) * 100).toFixed(2)) : 0;
}

/** Mean brightness of a rectangle (does the effect hide the background?). */
function meanLuma(rgba: Buffer, rect: { x: number; y: number; w: number; h: number }): number {
  let sum = 0;
  let count = 0;
  for (let y = Math.max(0, rect.y); y < Math.min(H, rect.y + rect.h); y += 3) {
    for (let x = Math.max(0, rect.x); x < Math.min(W, rect.x + rect.w); x += 3) {
      const i = (y * W + x) * 4;
      sum += (rgba[i] * 0.2126 + rgba[i + 1] * 0.7152 + rgba[i + 2] * 0.0722);
      count += 1;
    }
  }
  return count ? Number((sum / count).toFixed(1)) : 0;
}

/** Distinct hue bins (5°) among the bright pixels of a region. */
function hueBins(rgba: Buffer, rect: { x: number; y: number; w: number; h: number }, minLuma = 150): number {
  const bins = new Set<number>();
  for (let y = Math.max(0, rect.y); y < Math.min(H, rect.y + rect.h); y += 1) {
    for (let x = Math.max(0, rect.x); x < Math.min(W, rect.x + rect.w); x += 1) {
      const i = (y * W + x) * 4;
      const r = rgba[i] / 255;
      const g = rgba[i + 1] / 255;
      const b = rgba[i + 2] / 255;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const luma = (0.2126 * r + 0.7152 * g + 0.0722 * b) * 255;
      if (luma < minLuma || max - min < 0.06) continue; // white/grey pixels carry no hue
      let h: number;
      const d = max - min;
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
      else if (max === g) h = ((b - r) / d + 2) * 60;
      else h = ((r - g) / d + 4) * 60;
      bins.add(Math.round(h / 5) % 72);
    }
  }
  return bins.size;
}

/**
 * Seam measured on the *picture*: a contiguous ring is drawn (rounded bars at
 * full width, no gaps), then the hue is read around it at the ring radius and
 * the biggest step between neighbouring samples is reported.
 */
function imageSeam(rgba: Buffer, cx: number, cy: number, radius: number, samples = 720): { seam: number; worstNeighbour: number; ratio: number } {
  const hues: number[] = [];
  for (let i = 0; i < samples; i += 1) {
    const angle = (i / samples) * Math.PI * 2 - Math.PI / 2;
    let best = -1;
    let bestLuma = 0;
    for (let r = radius - 6; r <= radius + 6; r += 1) {
      const x = Math.round(cx + Math.cos(angle) * r);
      const y = Math.round(cy + Math.sin(angle) * r);
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const index = (y * W + x) * 4;
      const luma = rgba[index] * 0.2126 + rgba[index + 1] * 0.7152 + rgba[index + 2] * 0.0722;
      if (luma > bestLuma) {
        bestLuma = luma;
        best = index;
      }
    }
    if (best < 0 || bestLuma < 40) {
      hues.push(-1);
      continue;
    }
    const r = rgba[best] / 255;
    const g = rgba[best + 1] / 255;
    const b = rgba[best + 2] / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const d = max - min;
    if (d < 0.04) {
      hues.push(-1);
      continue;
    }
    let h: number;
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
    hues.push(h);
  }
  let worst = 0;
  let seam = 0;
  for (let i = 0; i < samples; i += 1) {
    const a = hues[i];
    const b = hues[(i + 1) % samples];
    if (a < 0 || b < 0) continue;
    const step = hueDistance(a, b);
    worst = Math.max(worst, step);
    if (i === samples - 1) seam = step;
  }
  return { seam: Number(seam.toFixed(2)), worstNeighbour: Number(worst.toFixed(2)), ratio: Number((seam / Math.max(0.001, worst)).toFixed(2)) };
}

/** Mean drift of the dust field between two moments, in box fractions. */
function dustDrift(speed: number, seconds = 1): number {
  const box = { w: 1920, h: 1080 };
  const data = { kind: 'stardust' as const, intensity: 1, density: 0.6, speed, scale: 1, direction: 20, color: '#ffe9c4', color2: '#9fcbff', audioReactive: false, sensitivity: 0.8, seed: 19881119 };
  const a = stardustParticles(data, box, 1);
  const b = stardustParticles(data, box, 1 + seconds);
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) {
    let dx = (b[i].x - a[i].x) / box.w;
    if (dx > 0.5) dx -= 1;
    if (dx < -0.5) dx += 1;
    let dy = (b[i].y - a[i].y) / box.h;
    if (dy > 0.5) dy -= 1;
    if (dy < -0.5) dy += 1;
    sum += Math.hypot(dx, dy);
  }
  return Number((sum / Math.max(1, a.length)).toFixed(5));
}

/**
 * Distinct brightness levels (0…255, 4-wide bins) among the lit pixels of a
 * region — the shape a 12-bucket colour ladder leaves behind versus one colour
 * per unit.
 */
function lumaLevels(rgba: Buffer, rect: { x: number; y: number; w: number; h: number }): { levels: number; spread: number } {
  const levels = new Set<number>();
  const values: number[] = [];
  for (let y = Math.max(0, rect.y); y < Math.min(H, rect.y + rect.h); y += 1) {
    for (let x = Math.max(0, rect.x); x < Math.min(W, rect.x + rect.w); x += 1) {
      const i = (y * W + x) * 4;
      const luma = rgba[i] * 0.2126 + rgba[i + 1] * 0.7152 + rgba[i + 2] * 0.0722;
      if (luma < 60) continue;
      levels.add(Math.round(luma / 4));
      values.push(luma);
    }
  }
  if (!values.length) return { levels: 0, spread: 0 };
  values.sort((a, b) => a - b);
  const p10 = values[Math.floor(values.length * 0.1)];
  const p90 = values[Math.floor(values.length * 0.9)];
  return { levels: levels.size, spread: Number((p90 - p10).toFixed(1)) };
}

/** True when two rendered frames are the same picture (spot-checked pixels). */
function samePixels(a: Canvas, b: Canvas): boolean {
  const ra = a.toBufferSync('raw') as Buffer;
  const rb = b.toBufferSync('raw') as Buffer;
  if (ra.length !== rb.length) return false;
  for (let i = 0; i < ra.length; i += 4 * 31) {
    if (Math.abs(ra[i] - rb[i]) > 3) return false;
    if (Math.abs(ra[i + 1] - rb[i + 1]) > 3) return false;
    if (Math.abs(ra[i + 2] - rb[i + 2]) > 3) return false;
  }
  return true;
}

// ── cases ─────────────────────────────────────────────────────────────────

export interface VqaCase {
  id: string;
  title: string;
  note: string;
  /** Frames rendered into the clip (0 = still only). */
  clipSeconds?: number;
  render(audio: Float32Array, dir: string): Record<string, unknown>;
}

function ringCase(id: string, title: string, presetId: string, patch: Partial<VisualizerConfig>, note: string): VqaCase {
  return {
    id,
    title,
    note,
    render(audio, dir) {
      const rect = { x: 0.12, y: 0.1, w: 0.76, h: 0.8 };
      const config = presetConfig(presetId, patch);
      const project = projectOf([gradientBackground(), vizLayer('viz', title, config, rect), labelLayer(title, 0.3, 0.93, 0.4, 24)]);
      const still = renderAt(project, config, audio, TIME);
      save(still.canvas, join(dir, `${id}.png`));
      // Close-up of the join: the top of the ring, where a seam shows first.
      crop(still.canvas, join(dir, `${id}-join.png`), { x: 760, y: 70, w: 400, h: 300 }, 2);

      // Seam probe: the same colour field drawn as a gap-free band, so the hue
      // can be read straight off the ring.
      const probeConfig = { ...config, renderStyle: 'rounded-bar', barWidth: 1, barSpacing: 0, cornerRadius: 0.2, direction: 'both', glow: 0 };
      const probeProject = projectOf([gradientBackground(), vizLayer('probe', `${title} · seam probe`, probeConfig, rect)]);
      const probe = renderAt(probeProject, probeConfig, audio, TIME);
      save(probe.canvas, join(dir, `${id}-seam-probe.png`));
      const cx = (rect.x + rect.w / 2) * W;
      const cy = (rect.y + rect.h / 2) * H;
      const short = Math.min(rect.w * W, rect.h * H);
      const radius = (config.radius ?? 0.7) * (short / 2);
      return {
        field: seamMetric(config),
        // The ellipse with a spatial colour field is the case a seam can show
        // up in: Energy Chromatic has no position term, Chromatic Spectrum does.
        ellipticalSpectrum: seamMetric({ ...config, colorRender: 'chromatic-spectrum', colorSpread: 0.9 }),
        image: imageSeam(probe.rgba, cx, cy, radius),
        colours: colourLadder(config),
      };
    },
  };
}

function buildCases(): VqaCase[] {
  const cases: VqaCase[] = [];

  // VQA-01 … VQA-03 — the ring / ellipse join, one per affected mode.
  cases.push(ringCase('VQA-01', 'CHROMA seam', 'chroma', { colorSpread: 1.1 }, 'Chromatic Spectrum · 원형 연결부 (spread 1.1 = 소수)'));
  cases.push(ringCase('VQA-02', 'IRIS seam', 'iris', { colorSpread: 1.1 }, 'Iridescent · 원형 연결부 (spread 1.1)'));
  cases.push(ringCase('VQA-03', 'PULSE seam', 'pulse', { colorSpread: 0.9 }, 'Energy Chromatic · 타원형 연결부 (spread 0.9)'));

  // VQA-04 — the sweep turning around (ping-pong), 12 frames across the turn.
  cases.push({
    id: 'VQA-04',
    title: 'SPECTRA ping-pong',
    note: 'Gradient Sweep · 왕복 방향 전환 (t=3.6…4.4s) · 위상 점프 여부',
    render(audio, dir) {
      const config = presetConfig('spectra', { colorDirection: 'pingpong', colorSpeed: 1 });
      const project = projectOf([gradientBackground(), vizLayer('viz', 'SPECTRA', config, { x: 0.08, y: 0.2, w: 0.84, h: 0.55 }), labelLayer('SPECTRA · PING-PONG', 0.25, 0.9, 0.5, 24)]);
      const frames: Canvas[] = [];
      let previous: VisualizerFrame | null = null;
      for (let i = 0; i < 12; i += 1) {
        const time = 3.6 + (i * 0.8) / 11;
        const rendered = renderAt(project, config, audio, time, previous);
        previous = rendered.frame;
        frames.push(rendered.canvas);
      }
      strip(frames, join(dir, 'VQA-04-pingpong-strip.png'), 4);
      save(frames[frames.length - 1], join(dir, 'VQA-04.png'));
      return { ...motionMetric(config, 8), frames: frames.length };
    },
  });

  // VQA-05 — colour spread sweep: every spread, one frame each (contact sheet).
  cases.push({
    id: 'VQA-05',
    title: 'Spread sweep',
    note: 'Chromatic Spectrum · Color Spread 0~2 전 구간 연결성 점검',
    render(audio, dir) {
      const spreads = [0, 0.1, 0.25, 0.4, 0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 2];
      const frames: Canvas[] = [];
      const metrics: Record<string, unknown> = {};
      const base = presetConfig('chroma', { barCount: 160 });
      for (const spread of spreads) {
        const config = { ...base, colorSpread: spread };
        const project = projectOf([gradientBackground(), vizLayer('viz', `spread ${spread}`, config, { x: 0.18, y: 0.06, w: 0.64, h: 0.68 }), labelLayer(`SPREAD ${spread}`, 0.3, 0.9, 0.4, 26)]);
        const rendered = renderAt(project, config, audio, TIME);
        frames.push(rendered.canvas);
        metrics[String(spread)] = seamMetric(config, 160);
      }
      strip(frames, join(dir, 'VQA-05-spread-sheet.png'), 4);
      return metrics;
    },
  });

  // VQA-06 — AE core ladder: a ring overlay with a full-spectrum core.
  cases.push({
    id: 'VQA-06',
    title: 'AE core ladder',
    note: 'AE RING · 12버킷 컬러 계단 → 유닛별 컬러',
    render(audio, dir) {
      const config = presetConfig('ae-ring', { colorRender: 'chromatic-spectrum', colorSpread: 1, colorSaturation: 0.9, glow: 0.6 });
      const project = projectOf([gradientBackground('#0b1024', '#03040a'), vizLayer('viz', 'AE RING', config, { x: 0.16, y: 0.12, w: 0.68, h: 0.72 }), labelLayer('AE RING · SPECTRUM CORE', 0.22, 0.92, 0.56, 24)]);
      const still = renderAt(project, config, audio, TIME);
      save(still.canvas, join(dir, 'VQA-06.png'));
      crop(still.canvas, join(dir, 'VQA-06-core.png'), { x: 560, y: 300, w: 800, h: 480 }, 1.4);
      const aeRect = { x: 0.16, y: 0.12, w: 0.68, h: 0.72 };
      const aeCx = (aeRect.x + aeRect.w / 2) * W;
      const aeCy = (aeRect.y + aeRect.h / 2) * H;
      const aeRadius = (config.radius ?? 0.62) * (Math.min(aeRect.w * W, aeRect.h * H) / 2);
      return {
        ringHueStep: imageSeam(still.rgba, aeCx, aeCy, aeRadius),
        fieldColours: colourLadder(config),
        imageHueBins: hueBins(still.rgba, { x: 560, y: 300, w: 800, h: 480 }, 170),
        clipped: clippedRatio(still.rgba),
      };
    },
  });

  // VQA-07 — AE WAVE with a V3 mode (it used to bypass the colour system).
  cases.push({
    id: 'VQA-07',
    title: 'AE WAVE colour',
    note: 'AE WAVE · V3 컬러 모드 반영 + Glow 0 컬러 유지',
    render(audio, dir) {
      const config = presetConfig('ae-wave', { colorRender: 'gradient-sweep', colorSpeed: 0.6, glow: 0.55 });
      const noGlow = { ...config, glow: 0 };
      const project = projectOf([gradientBackground('#0b1024', '#03040a'), vizLayer('viz', 'AE WAVE', config, { x: 0.06, y: 0.2, w: 0.88, h: 0.6 }), labelLayer('AE WAVE · V3', 0.3, 0.9, 0.4, 24)]);
      const withGlow = renderAt(project, config, audio, TIME);
      save(withGlow.canvas, join(dir, 'VQA-07.png'));
      const projectNoGlow = projectOf([gradientBackground('#0b1024', '#03040a'), vizLayer('viz', 'AE WAVE · GLOW 0', noGlow, { x: 0.06, y: 0.2, w: 0.88, h: 0.6 }), labelLayer('AE WAVE · GLOW 0', 0.3, 0.9, 0.4, 24)]);
      const glowZero = renderAt(projectNoGlow, noGlow, audio, TIME);
      save(glowZero.canvas, join(dir, 'VQA-07-glow0.png'));
      return {
        drawnHueBins: hueBins(withGlow.rgba, { x: 120, y: 200, w: 1680, h: 620 }, 120),
        drawnHueBinsGlowZero: hueBins(glowZero.rgba, { x: 120, y: 200, w: 1680, h: 620 }, 90),
        colours: colourLadder(config),
      };
    },
  });

  // VQA-08 — Energy Chromatic on the AE horizon: per-unit reaction.
  cases.push({
    id: 'VQA-08',
    title: 'AE energy units',
    note: 'AE HORIZON · Energy Chromatic 유닛별 반응 (계단/뭉침 없음)',
    render(audio, dir) {
      const config = presetConfig('ae-horizon', { colorRender: 'energy-chromatic', colorAudioReactivity: 1, glow: 0.6 });
      const project = projectOf([gradientBackground('#0b1024', '#03040a'), vizLayer('viz', 'AE HORIZON', config, { x: 0.04, y: 0.3, w: 0.92, h: 0.42 }), labelLayer('AE HORIZON · ENERGY', 0.3, 0.8, 0.4, 24)]);
      const still = renderAt(project, config, audio, TIME);
      save(still.canvas, join(dir, 'VQA-08.png'));
      crop(still.canvas, join(dir, 'VQA-08-core.png'), { x: 300, y: 470, w: 1320, h: 220 }, 1.2);
      return { ...lumaLevels(still.rgba, { x: 300, y: 470, w: 1320, h: 220 }), hueBins: hueBins(still.rgba, { x: 300, y: 470, w: 1320, h: 220 }) };
    },
  });

  // VQA-09 — blend modes: the same stack under Normal / Screen / Add over a photo.
  cases.push({
    id: 'VQA-09',
    title: 'VFX blend',
    note: 'Aurora Mist + Stardust · Normal / Screen / Add + Opacity 독립 (배경 가림 여부)',
    render(audio, dir) {
      registerImage('samples/backgrounds/aurora-sky.jpg', (() => {
        const image = new Image();
        image.src = readFileSync(join(process.cwd(), 'public/samples/backgrounds/aurora-sky.jpg'));
        return image as unknown as CanvasImageSource;
      })());
      const config = presetConfig('chroma', { barCount: 160 });
      const out: Record<string, unknown> = {};
      const frames: Canvas[] = [];
      for (const blend of ['normal', 'screen', 'lighter'] as const) {
        const project = projectOf([
          photoBackground('samples/backgrounds/aurora-sky.jpg', 0.3),
          vfxLayer('mist', 'aurora-mist', { x: 0, y: 0.05, w: 1, h: 0.9 }, { blend }, 4),
          vizLayer('viz', 'CHROMA', config, { x: 0.2, y: 0.24, w: 0.6, h: 0.5 }),
          vfxLayer('dust', 'stardust', FULL, { blend }, 20),
          labelLayer('VFX BLEND MODES', 0.3, 0.9, 0.4, 26),
        ]);
        const rendered = renderAt(project, config, audio, TIME);
        frames.push(rendered.canvas);
        save(rendered.canvas, join(dir, `VQA-09-${blend}.png`));
        out[blend] = { clipped: clippedRatio(rendered.rgba), luma: meanLuma(rendered.rgba, { x: 0, y: 0, w: W, h: H }) };
      }
      strip(frames, join(dir, 'VQA-09-blends.png'), 3);
      // Do the three blends draw three different pictures? (Before the fix all
      // three were forced through the same additive path and were identical.)
      out.sameImage = {
        'normal=screen': samePixels(frames[0], frames[1]),
        'screen=lighter': samePixels(frames[1], frames[2]),
      };
      // Opacity independence: the same Screen layer at 40% opacity must fade,
      // not switch its blend.
      const faded = projectOf([
        photoBackground('samples/backgrounds/aurora-sky.jpg', 0.3),
        { ...vfxLayer('dust', 'stardust', FULL, { blend: 'screen' }, 20), transform: { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 0.4 } } as Layer,
        labelLayer('VFX BLEND MODES', 0.3, 0.9, 0.4, 26),
      ]);
      const renderedFaded = renderAt(faded, presetConfig('chroma'), audio, TIME);
      save(renderedFaded.canvas, join(dir, 'VQA-09-opacity40.png'));
      out.opacity40 = { luma: meanLuma(renderedFaded.rgba, { x: 0, y: 0, w: W, h: H }) };
      return out;
    },
  });

  // VQA-10 — Stardust motion: drift distance, direction and re-entry.
  cases.push({
    id: 'VQA-10',
    title: 'Stardust motion',
    note: 'Stardust · Speed/Direction 이동량 · 경계 재진입 · 결정성',
    clipSeconds: 4,
    render(audio, dir) {
      const config = presetConfig('chroma', { colorRender: undefined, barCount: 96, glow: 0.1 });
      const drift: Record<string, number> = {};
      for (const speed of [0, 0.5, 1, 2]) drift[`speed${speed}`] = dustDrift(speed);
      const frames: Canvas[] = [];
      const metrics: Record<string, unknown> = {};
      for (const speed of [0, 0.5, 1, 2]) {
        const project = projectOf([
          gradientBackground('#0b1024', '#03040a'),
          vfxLayer('dust', 'stardust', FULL, { speed, direction: 20, density: 0.7 }, 20),
          labelLayer(`DUST · SPEED ${speed}`, 0.3, 0.9, 0.4, 26),
        ]);
        const first = renderAt(project, config, audio, 1);
        const later = renderAt(project, config, audio, 2);
        frames.push(first.canvas);
        save(later.canvas, join(dir, `VQA-10-speed${speed}.png`));
      }
      strip(frames, join(dir, 'VQA-10-speeds.png'), 4);
      return { ...metrics, drift };
    },
  });

  // VQA-R1 — regression guard: a project that uses none of V3 (no colour mode,
  // no VFX) must render the very same pixels as the pre-correction build. The
  // hash is compared between the two runs of this same script.
  cases.push({
    id: 'VQA-R1',
    title: 'Baseline unchanged',
    note: 'V3 비활성 프로젝트(컬러 모드 Off · VFX 없음) 출력 불변',
    render(audio, dir) {
      const presets = ['chroma', 'spectra', 'ae-ring', classicPresets()[0].id, premiumPresets()[0].id];
      const hashes: Record<string, string> = {};
      for (const id of presets) {
        const config = { ...presetConfig(id), colorRender: undefined } as VisualizerConfig;
        const project = projectOf([gradientBackground(), vizLayer('viz', id, config, { x: 0.12, y: 0.1, w: 0.76, h: 0.8 })]);
        const rendered = renderAt(project, config, audio, TIME);
        save(rendered.canvas, join(dir, `VQA-R1-${id}.png`));
        hashes[id] = createHash('sha256').update(rendered.rgba).digest('hex').slice(0, 16);
      }
      return { hashes };
    },
  });

  return cases;
}

/** Horizontal/vertical centroid shift of the lit pixels between two frames. */
function centroidShift(a: Buffer, b: Buffer): { dx: number; dy: number } {
  const centroid = (rgba: Buffer) => {
    let sx = 0;
    let sy = 0;
    let weight = 0;
    for (let y = 0; y < H; y += 4) {
      for (let x = 0; x < W; x += 4) {
        const i = (y * W + x) * 4;
        const luma = rgba[i] * 0.2126 + rgba[i + 1] * 0.7152 + rgba[i + 2] * 0.0722;
        if (luma < 90) continue;
        sx += x * luma;
        sy += y * luma;
        weight += luma;
      }
    }
    return weight ? { x: sx / weight, y: sy / weight } : { x: 0, y: 0 };
  };
  const ca = centroid(a);
  const cb = centroid(b);
  return { dx: Number((cb.x - ca.x).toFixed(1)), dy: Number((cb.y - ca.y).toFixed(1)) };
}

// ── entry ─────────────────────────────────────────────────────────────────

export async function vqaMain(base: string): Promise<void> {
  registerFonts(['/workspace/.tools/fonts', '/usr/share/fonts']);
  installGrainSurface();
  const dir = join(base, 'vqa');
  mkdirSync(dir, { recursive: true });
  const audioPath = join(process.cwd(), 'public/samples/audio/dynamic.mp3');
  const audio = await decodeAudio(audioPath, 12);
  const report: Array<Record<string, unknown>> = [];
  for (const item of buildCases()) {
    const started = Date.now();
    const metrics = item.render(audio, dir);
    report.push({ id: item.id, title: item.title, note: item.note, metrics, ms: Date.now() - started });
    console.log(`${item.id} → ${item.title} (${Date.now() - started} ms)`);
  }
  writeFileSync(join(dir, 'metrics.json'), JSON.stringify({ audio: 'public/samples/audio/dynamic.mp3', time: TIME, width: W, height: H, cases: report }, null, 2));
  // Field-level probes that do not need a canvas: one row per mode.
  const probes = COLOR_RENDER_IDS.map((mode: VisualizerColorRenderMode) => ({
    mode,
    circular: seamMetric(presetConfig('chroma', { colorRender: mode, colorSpread: 1.1 })),
    linear: seamMetric(presetConfig('chroma', { colorRender: mode, colorSpread: 1.1, geometry: 'linear' })),
    reactivity: reactivityMetric(presetConfig('chroma', { colorRender: mode })),
    motion: mode === 'chromatic-spectrum' || mode === 'energy-chromatic' ? null : motionMetric(presetConfig('chroma', { colorRender: mode, colorSpeed: 1 }), 8),
  }));
  writeFileSync(join(dir, 'probes.json'), JSON.stringify({ cases: probes, creative: creativePresets().map((p) => p.id) }, null, 2));
  console.log(`VQA → ${dir}`);
}
