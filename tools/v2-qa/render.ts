/**
 * V2 QA render harness (node, skia-canvas, FFmpeg).
 *
 * Renders comparison clips and stills through the *production* path —
 * `analyzeMono` → `buildFrame` → `smoothFrame` → `renderFrame` → `renderScene` →
 * `drawVisualizer` — on the same Skia rasteriser Chromium draws the preview
 * with. Nothing here re-implements the visualizer; the harness only supplies a
 * deterministic stand-in for music and mounts several visualizer layers in one
 * 1080p frame so six looks can be compared side by side in a single video.
 *
 * Bundled with esbuild by `tools/qa-visualizer-v2.mjs` and run with node, so the
 * TypeScript sources are the same files the app ships.
 */

import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Canvas, Image } from 'skia-canvas';
import { analyzeMono } from '../../src/core/visualizer/fft';
import { buildFrame, smoothFrame, type VisualizerFrame } from '../../src/core/visualizer/frame';
import { analysisFromFrame } from '../../src/core/audio/analysis';
import { renderFrame } from '../../src/core/render/frame';
import { createProject, type ProjectState } from '../../src/core/project/types';
import { DEFAULT_LYRICS, DEFAULT_TEXT, DEFAULT_VISUALIZER, compOf, defaultEffects } from '../../src/core/scene/defaults';
import type { Layer, VisualizerConfig } from '../../src/core/scene/types';
import { registerFonts } from '../../companion/src/canvas';

export { compOf };

// ── synthetic, deterministic "music" ───────────────────────────────────────

const TAU = Math.PI * 2;

function hash(n: number): number {
  const x = Math.sin(n * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * Ten seconds of a small arrangement: kick, snare, hats, a moving bass line and
 * a chord pad. Deterministic, so every render of the same second is identical —
 * and lively enough that motion styles have something to react to.
 */
export function synthAudio(seconds = 12, sampleRate = 48000): Float32Array {
  const out = new Float32Array(Math.ceil(seconds * sampleRate));
  const bpm = 104;
  const beat = 60 / bpm;
  // A small arrangement with clear spectral movement: a low bass line, a sparse
  // mid arpeggio, a soft pad and only a whisper of high end — the shape a real
  // mix has, so the bar field is not a flat wall.
  const bassNotes = [55, 55, 73.42, 55, 65.41, 65.41, 82.41, 98];
  const arp = [440, 554.37, 659.25, 880, 659.25, 554.37, 493.88, 587.33];
  const chords = [
    [220, 261.63, 329.63],
    [196, 246.94, 293.66],
    [174.61, 220, 261.63],
    [196, 246.94, 329.63],
  ];
  for (let i = 0; i < out.length; i += 1) {
    const t = i / sampleRate;
    const beatIndex = Math.floor(t / beat);
    const inBeat = t - beatIndex * beat;
    const bar = Math.floor(beatIndex / 4);
    let sample = 0;

    // Kick on 1 and 3.
    if (beatIndex % 4 === 0 || beatIndex % 4 === 2) {
      const env = Math.exp(-inBeat * 10);
      sample += Math.sin(TAU * (50 + 70 * Math.exp(-inBeat * 24)) * t) * 0.34 * env;
    }
    // A short clap on 2 and 4: a band-limited burst, not broadband noise.
    if (beatIndex % 4 === 1 || beatIndex % 4 === 3) {
      const env = Math.exp(-inBeat * 22);
      sample += Math.sin(TAU * 1600 * t) * 0.1 * env + Math.sin(TAU * 2600 * t) * 0.05 * env;
    }
    // Bass: one note per beat, a couple of harmonics, with a pluck envelope.
    const bassHz = bassNotes[beatIndex % bassNotes.length];
    const bassPhase = TAU * bassHz * t;
    const bassEnv = Math.exp(-inBeat * 2.6) * 0.85 + 0.1;
    sample += (Math.sin(bassPhase) + 0.28 * Math.sin(bassPhase * 2) + 0.1 * Math.sin(bassPhase * 3)) * 0.12 * bassEnv;

    // Sparse mid arpeggio: eighth notes, quiet, with a bell-like decay.
    const eighth = Math.floor(t / (beat / 2));
    const inEighth = t - eighth * (beat / 2);
    const arpHz = arp[eighth % arp.length];
    const arpEnv = Math.exp(-inEighth * 5) * (1 + 0.3 * Math.sin(t * 0.9));
    sample += Math.sin(TAU * arpHz * t) * 0.17 * arpEnv;
    sample += Math.sin(TAU * arpHz * 2 * t) * 0.055 * arpEnv;
    sample += Math.sin(TAU * arpHz * 3 * t) * 0.02 * arpEnv;

    // Pad: soft chord, one per bar.
    const chord = chords[bar % chords.length];
    const padEnv = 0.09 + 0.05 * Math.sin((t / (beat * 4)) * TAU);
    for (const hz of chord) {
      sample += Math.sin(TAU * hz * t) * 0.045 * padEnv;
      sample += Math.sin(TAU * hz * 2 * t) * 0.018 * padEnv;
    }

    // A whisper of air at the top of the spectrum.
    const airEnv = 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(t * 2.2));
    const air = (Math.sin(TAU * 7800 * t) * 0.012 + Math.sin(TAU * 5200 * t) * 0.008) * airEnv;
    const hatEnv = Math.exp(-((t % (beat / 2)) * 46));
    sample += (Math.sin(TAU * 9800 * t) * 0.05 + Math.sin(TAU * 6400 * t) * 0.03) * hatEnv;
    sample += air;

    out[i] = Math.max(-1, Math.min(1, sample * 1.15));
  }
  return out;
}

// ── frame sequence ─────────────────────────────────────────────────────────

export interface FrameOptions {
  seconds: number;
  fps: number;
  sampleRate?: number;
  audio?: Float32Array;
  /** Smoothing chain across frames, like the render loop. Default true. */
  warm?: boolean;
}

/** Visualizer frames for a config over a span of the synthetic track. */
export function frameSequence(config: VisualizerConfig, options: FrameOptions): VisualizerFrame[] {
  const audio = options.audio ?? synthAudio(Math.max(options.seconds + 1, 12), options.sampleRate ?? 48000);
  const rate = options.sampleRate ?? 48000;
  const total = options.seconds;
  const count = Math.max(1, Math.round(total * options.fps));
  const frames: VisualizerFrame[] = [];
  let previous: VisualizerFrame | null = null;
  for (let index = 0; index < count; index += 1) {
    const time = index / options.fps;
    const source = analyzeMono(audio, rate, time, Math.max(256, config.fftSize));
    const built = buildFrame(source, config, total > 0 ? time / total : 0, time);
    const frame = options.warm === false ? built : previous ? smoothFrame(previous, built, config.smoothing) : built;
    previous = frame;
    frames.push(frame);
  }
  return frames;
}

/** The single frame the export would show at `time` (smoothing chain included). */
export function frameAt(config: VisualizerConfig, time: number, sampleRate = 48000, audio?: Float32Array): VisualizerFrame {
  const samples = audio ?? synthAudio(Math.max(time + 1, 12), sampleRate);
  const fps = 30;
  let previous: VisualizerFrame | null = null;
  let frame = buildFrame(analyzeMono(samples, sampleRate, 0, config.fftSize), config, 0, 0);
  for (let index = 1; index <= Math.round(time * fps); index += 1) {
    const moment = index / fps;
    const built = buildFrame(analyzeMono(samples, sampleRate, moment, config.fftSize), config, moment / 12, moment);
    frame = smoothFrame(previous ?? frame, built, config.smoothing);
    previous = frame;
  }
  return frame;
}

// ── scene construction ─────────────────────────────────────────────────────

export interface Cell {
  /** Label printed under the cell. */
  label: string;
  config: Partial<VisualizerConfig>;
  /** Cell rectangle in composition fractions. */
  x: number;
  y: number;
  w: number;
  h: number;
}

function visualizerLayer(cell: Cell, index: number, aspect: '16:9' | '9:16' | '1:1', patch: Partial<VisualizerConfig> = {}): Layer {
  const config: VisualizerConfig = { ...DEFAULT_VISUALIZER, smoothing: 0, ...cell.config, ...patch };
  return {
    id: `viz-${index}`,
    name: cell.label,
    type: 'visualizer',
    visible: true,
    locked: false,
    z: 20 + index,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: { x: cell.x + cell.w / 2, y: cell.y + cell.h / 2, w: cell.w, h: cell.h, rotation: 0, opacity: 1 },
    data: config,
  } as Layer;
}

function labelLayer(cell: Cell, index: number): Layer {
  return {
    id: `label-${index}`,
    name: cell.label,
    type: 'text',
    visible: true,
    locked: false,
    z: 200 + index,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: { x: cell.x + cell.w / 2, y: cell.y + cell.h + 0.024, w: Math.min(0.44, cell.w), h: 0.035, rotation: 0, opacity: 1 },
    data: {
      ...DEFAULT_TEXT,
      content: cell.label,
      size: 22,
      weight: 600,
      letterSpacing: 1.6,
      uppercase: true,
      color: 'rgba(232,238,255,0.82)',
      shadow: false,
    },
  } as Layer;
}

export interface MontageOptions {
  width: number;
  height: number;
  background?: { from: string; to: string };
  /** Draw the small caption under each cell. */
  labels?: boolean;
  aspect?: '16:9' | '9:16' | '1:1';
}

/** A project whose only content is the given cells (+ labels). */
export function montageProject(cells: Cell[], options: MontageOptions): ProjectState {
  const project = createProject('LJOMA V2 QA', options.aspect ?? '16:9');
  const effects = defaultEffects();
  const layers: Layer[] = [
    {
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
        gradient: { from: options.background?.from ?? '#111528', to: options.background?.to ?? '#04050c', angle: 150 },
        imageUrl: null,
        fit: 'cover',
        blur: 0,
        dim: 0.12,
      },
    } as Layer,
    ...cells.map((cell, index) => visualizerLayer(cell, index, options.aspect ?? '16:9')),
    ...(options.labels === false ? [] : cells.map((cell, index) => labelLayer(cell, index))),
  ];
  return { ...project, layers, effects, fps: 30 };
}

// ── surfaces & encoding ────────────────────────────────────────────────────

export function registerV2Fonts(): void {
  registerFonts(['/workspace/.tools/fonts', '/usr/share/fonts']);
}

export function canvasSurface(width: number, height: number) {
  const canvas = new Canvas(width, height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  return {
    ctx,
    png: () => canvas.toBufferSync('png') as Buffer,
    rgba: () => canvas.toBufferSync('raw') as Buffer,
    save(file: string) {
      writeFileSync(file, canvas.toBufferSync('png') as Buffer);
    },
  };
}

export interface StillOptions extends MontageOptions {
  time: number;
  /** The visualizer frame to draw (one frame for every cell). */
  frame?: VisualizerFrame;
  visualizerConfig?: VisualizerConfig;
}

export function renderStillToFile(cells: Cell[], file: string, options: StillOptions): void {
  const project = montageProject(cells, options);
  const width = options.width;
  const height = options.height;
  const comp = compOf(options.aspect ?? '16:9');
  const surface = canvasSurface(width, height);
  // The scene is authored in composition pixels; a smaller still is the same
  // frame, drawn through a scale, never a different composition.
  surface.ctx.scale(width / comp.width, height / comp.height);
  const config = options.visualizerConfig ?? ({ ...DEFAULT_VISUALIZER, smoothing: 0, ...cells[0].config } as VisualizerConfig);
  const frame = options.frame ?? frameAt(config, options.time);
  renderFrame(surface.ctx, {
    project,
    time: options.time,
    duration: 12,
    visualizer: frame,
    lyrics: null,
    tokens: { title: 'LJÓMA', artist: 'V2 QA', album: '', index: '1', total: '1', time: '0:00', playlist: '' },
    artwork: null,
    background: null,
    backgroundVideo: null,
    analysis: analysisFromFrame(frame, options.time, 0.3),
    showPlaceholders: false,
  });
  surface.save(file);
}

function ffmpegEncode(args: string[], frames: Iterable<Buffer>, width: number, height: number, outFile: string, fps: number, crf = 18) {
  return new Promise<void>((resolve, reject) => {
    const ffmpeg = spawn(args[0], [
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgba',
      '-s',
      `${width}x${height}`,
      '-r',
      String(fps),
      '-i',
      'pipe:0',
      '-an',
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      String(crf),
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      '-y',
      outFile,
    ], { stdio: ['pipe', 'ignore', 'pipe'] });
    let stderr = '';
    ffmpeg.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
      if (stderr.length > 4000) stderr = stderr.slice(-4000);
    });
    ffmpeg.on('error', reject);
    ffmpeg.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg ${code}: ${stderr}`))));
    (async () => {
      for (const buffer of frames) {
        if (!ffmpeg.stdin.write(buffer)) {
          await new Promise((res) => ffmpeg.stdin.once('drain', res));
        }
      }
      ffmpeg.stdin.end();
    })().catch(reject);
  });
}

export interface VideoOptions extends MontageOptions {
  seconds: number;
  fps: number;
  ffmpegPath: string;
  /** Per-cell config derived from one base config (e.g. six motion styles). */
  cells: Cell[];
  audio?: Float32Array;
  crf?: number;
}

export async function renderMontageVideo(file: string, options: VideoOptions): Promise<{ frames: number; seconds: number }> {
  mkdirSync(join(file, '..'), { recursive: true });
  const project = montageProject(options.cells, options);
  const { width, height, fps } = options;
  const total = options.seconds;
  const count = Math.max(1, Math.round(total * fps));
  const audio = options.audio ?? synthAudio(Math.max(total + 1, 12));
  registerV2Fonts();

  function* generate(): Generator<Buffer> {
    const surface = canvasSurface(width, height);
    // The scene is authored at the project's composition size (1920×1080 for
    // 16:9); the clip is smaller, so the context is scaled once, exactly as the
    // still renderer does. Without it every cell was drawn 1.5× too large.
    const comp = compOf(options.aspect ?? '16:9');
    surface.ctx.scale(width / comp.width, height / comp.height);
    const chains: Array<VisualizerFrame | null> = options.cells.map(() => null);
    for (let index = 0; index < count; index += 1) {
      const time = index / fps;
      const source = analyzeMono(audio, 48000, time, 2048);
      let primary: VisualizerFrame | null = null;
      options.cells.forEach((cell, cellIndex) => {
        const config = { ...DEFAULT_VISUALIZER, smoothing: 0, ...cell.config } as VisualizerConfig;
        const built = buildFrame(source, config, time / total, time);
        const frame = chains[cellIndex] ? smoothFrame(chains[cellIndex] as VisualizerFrame, built, config.smoothing) : built;
        chains[cellIndex] = frame;
        if (cellIndex === 0) primary = frame;
      });
      const frame = primary ?? buildFrame(source, DEFAULT_VISUALIZER, time / total, time);
      renderFrame(surface.ctx, {
        project,
        time,
        duration: total,
        visualizer: frame,
        lyrics: null,
        tokens: { title: 'LJÓMA', artist: 'V2 QA', album: '', index: '1', total: '1', time: '0:00', playlist: '' },
        artwork: null,
        background: null,
        backgroundVideo: null,
        analysis: analysisFromFrame(frame, time, time / total),
        showPlaceholders: false,
      });
      yield surface.rgba();
    }
  }

  await ffmpegEncode([options.ffmpegPath], generate(), width, height, file, fps, options.crf ?? 18);
  return { frames: count, seconds: total };
}

/** Two frames side by side in one PNG — used for the parity report. */
export function writeContactSheet(files: string[], columns: number, file: string, cellWidth: number, cellHeight: number): void {
  const rows = Math.ceil(files.length / columns);
  const canvas = new Canvas(cellWidth * columns, cellHeight * rows);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = '#05060d';
  ctx.fillRect(0, 0, cellWidth * columns, cellHeight * rows);
  files.forEach((source, index) => {
    const image = new Image();
    image.src = readFileSync(source);
    const x = (index % columns) * cellWidth;
    const y = Math.floor(index / columns) * cellHeight;
    ctx.drawImage(image as unknown as CanvasImageSource, x, y, cellWidth, cellHeight);
  });
  writeFileSync(file, canvas.toBufferSync('png') as Buffer);
}

export { DEFAULT_TEXT, DEFAULT_LYRICS };
