/**
 * LJÓMA — Reactive Polish 02, offline QA.
 *
 * The visualizer FFT response and the Aurora Mist audio reactivity are measured
 * with the shipping render path on the same Skia rasteriser Chromium uses:
 *
 *   analyzeMono → buildFrame → smoothFrame → renderFrame → renderScene
 *     → drawVisualizerV2 / drawVfxLayer
 *
 * Modes (driven by tools/qa-ljoma-reactive.mjs):
 *   stills    the ring at a quiet moment and on a kick, with and without the
 *             veil, plus the veil alone at both moments and a phone frame
 *   spectrum  the bar field over ten seconds as a heat strip + frame-peak line
 *   video     the six 10 s samples the work order names
 *   perf      offline frame time and heap
 *   parity    the offline half of the preview↔export comparison
 */

import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Canvas, Image } from 'skia-canvas';
import { analyzeMono } from '../../src/core/visualizer/fft';
import { buildFrame, smoothFrame, type VisualizerFrame } from '../../src/core/visualizer/frame';
import { modulateBars, motionProfile } from '../../src/core/visualizer/v2/motion';
import { mapSpectrum, resolveSpectrumMap } from '../../src/core/visualizer/v2/mapping';
import { unitReach } from '../../src/core/visualizer/v2/reach';
import { analysisFromFrame } from '../../src/core/audio/analysis';
import { renderFrame } from '../../src/core/render/frame';
import { registerImage } from '../../src/core/render/scene';
import { createProject, parseProject, type ProjectState } from '../../src/core/project/types';
import { DEFAULT_TEXT, DEFAULT_VISUALIZER, compOf, createVisualizerLayer, createVfxLayer, defaultEffects } from '../../src/core/scene/defaults';
import type { Layer, VisualizerConfig } from '../../src/core/scene/types';
import { v2PresetById } from '../../src/core/visualizer/v2/types';
import { installGrainSurface, registerFonts } from '../../companion/src/canvas';

const FFMPEG = process.env.FFMPEG_PATH ?? '/workspace/.tools/ffmpeg/ffmpeg';
const ROOT = process.env.LJOMA_ROOT ?? process.cwd();
const PHOTO = join(ROOT, 'public/samples/backgrounds/aurora-sky.jpg');
const NORDIC = join(ROOT, 'public/samples/backgrounds/nordic-night.jpg');
const MOTION_VIDEO = join(ROOT, 'public/samples/videos/aurora-motion.mp4');
const CALM = join(ROOT, 'public/samples/audio/calm.mp3');
const DRAMATIC = join(ROOT, 'public/samples/audio/dynamic.mp3');
const W = 1920;
const H = 1080;
const FPS = 30;
/** A quiet bar of the dramatic track and the kick that ends it. */
const QUIET_T = 1.27;
const KICK_T = 3.3;

function ensure(dir: string): string {
  mkdirSync(dir, { recursive: true });
  return dir;
}

// ── audio & video ──────────────────────────────────────────────────────────

function decodeAudio(file: string, seconds = 20): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    const child = spawn(FFMPEG, ['-v', 'error', '-i', file, '-t', String(seconds), '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], {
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
        reject(new Error(`ffmpeg decode ${code}: ${stderr.slice(-800)}`));
        return;
      }
      const buffer = Buffer.concat(chunks);
      const copy = new Float32Array(buffer.length / 4);
      for (let i = 0; i < copy.length; i += 1) copy[i] = buffer.readFloatLE(i * 4);
      resolve(copy);
    });
  });
}

function extractVideoFrames(dir: string, seconds: number, fps: number): CanvasImageSource[] {
  ensure(dir);
  const out = join(dir, '%04d.png');
  spawn(FFMPEG, ['-v', 'error', '-i', MOTION_VIDEO, '-t', String(seconds), '-vf', `fps=${fps},scale=${W}:${H}`, '-y', out], {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  const end = 60_000;
  const started = Date.now();
  while (Date.now() - started < end) {
    const list = readdirSync(dir).filter((name) => name.endsWith('.png'));
    if (list.length >= Math.floor(seconds * fps)) break;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
  }
  const files = readdirSync(dir)
    .filter((name) => name.endsWith('.png'))
    .sort();
  return files.map((name) => {
    const image = new Image();
    image.src = readFileSync(join(dir, name));
    return image as unknown as CanvasImageSource;
  });
}

// ── scene building ─────────────────────────────────────────────────────────

function gradientBackground(from: string, to: string, angle = 152): Layer {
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
    data: { kind: 'gradient', gradient: { from, to, angle }, imageUrl: null, fit: 'cover', blur: 0, dim: 0 },
  } as Layer;
}

function photoBackground(url = 'samples/backgrounds/aurora-sky.jpg', dim = 0.42): Layer {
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
    data: {
      kind: 'image',
      gradient: { from: '#111528', to: '#04050c', angle: 150 },
      imageUrl: url,
      fit: 'cover',
      blur: 0,
      dim,
      brightness: 1,
      offsetX: 0,
      offsetY: 0,
      zoom: 1,
    },
  } as Layer;
}

function videoBackground(url = 'samples/videos/aurora-motion.mp4', dim = 0.34): Layer {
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
    data: {
      videoUrl: url,
      fileName: 'aurora-motion.mp4',
      fit: 'cover',
      blur: 0,
      dim,
      brightness: 1,
      offsetX: 0,
      offsetY: 0,
      zoom: 1,
      muted: true,
      loop: true,
      syncOffset: 0,
      trimStart: 0,
      trimEnd: 0,
      playbackRate: 1,
    },
  } as Layer;
}

function vizLayer(id: string, config: VisualizerConfig, rect: { x: number; y: number; w: number; h: number }, z = 5): Layer {
  const base = createVisualizerLayer(compOf('16:9'));
  return {
    ...base,
    id,
    name: 'Visualizer',
    z,
    transform: { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2, w: rect.w, h: rect.h, rotation: 0, opacity: 1 },
    data: config,
  } as Layer;
}

function mistLayer(id: string, rect = { x: 0, y: 0, w: 1, h: 1 }, dataPatch: Record<string, unknown> = {}, layerPatch: Record<string, unknown> = {}): Layer {
  const layer = createVfxLayer('aurora-mist', compOf('16:9'), [], { id });
  return {
    ...layer,
    ...layerPatch,
    id,
    data: { ...layer.data, ...dataPatch },
    transform: { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2, w: rect.w, h: rect.h, rotation: 0, opacity: 1 },
  } as Layer;
}

function projectOf(layers: Layer[], name = 'LJÓMA · Reactive'): ProjectState {
  const project = createProject(name, '16:9');
  return { ...project, layers, effects: defaultEffects(), fps: FPS };
}

const FULL = { x: 0, y: 0, w: 1, h: 1 };
const BED = { x: 0.16, y: 0.2, w: 0.68, h: 0.56 };

/** The reference look the user was reviewing: CHROMA on SERENE. */
function bedConfig(): VisualizerConfig {
  return { ...DEFAULT_VISUALIZER, ...(v2PresetById('chroma')!.config as VisualizerConfig) } as VisualizerConfig;
}

function scene(options: {
  background: 'gradient' | 'photo' | 'video';
  photoUrl?: string;
  visualizer?: boolean;
  title?: string;
  mist?: Record<string, unknown> | null;
  mistRect?: { x: number; y: number; w: number; h: number };
  viz?: VisualizerConfig;
  vizRect?: { x: number; y: number; w: number; h: number };
}) {
  const config = options.viz ?? bedConfig();
  const layers: Layer[] = [
    options.background === 'photo'
      ? photoBackground(options.photoUrl)
      : options.background === 'video'
        ? videoBackground()
        : gradientBackground('#0b1024', '#03040a'),
  ];
  if (options.mist !== null) layers.push(mistLayer('vfx-mist', options.mistRect ?? FULL, options.mist ?? {}, { z: 4 }));
  if (options.visualizer) layers.push(vizLayer('viz-main', config, options.vizRect ?? BED, 5));
  if (options.title) {
    layers.push({
      id: 'layer-title',
      name: '타이틀',
      type: 'text',
      visible: true,
      locked: false,
      z: 30,
      start: 0,
      end: 0,
      blend: 'normal',
      transform: { x: 0.5, y: 0.86, w: 0.62, h: 0.08, rotation: 0, opacity: 1 },
      data: { ...DEFAULT_TEXT, content: options.title, size: 36, weight: 600, align: 'center', letterSpacing: 5, uppercase: true, color: '#f4f6ff', shadow: true, box: false },
    } as Layer);
  }
  return { project: projectOf(layers), primary: config };
}

// ── frame drawing ──────────────────────────────────────────────────────────

function makeSurface(width: number, height: number) {
  const canvas = new Canvas(width, height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  return {
    ctx,
    canvas,
    save(file: string) {
      writeFileSync(file, canvas.toBufferSync('png') as Buffer);
    },
    rgba: () => canvas.toBufferSync('raw') as Buffer,
  };
}

interface RenderOptions {
  audio: Float32Array;
  seconds: number;
  fps: number;
  primary: VisualizerConfig;
  width?: number;
  height?: number;
  videoFrames?: CanvasImageSource[];
  onFrame?: (index: number, ms: number) => void;
  captureFrame?: (index: number, rgba: Buffer) => Promise<void> | void;
}

/** The frame chain at `time`, warmed up so a still matches what playback shows. */
function frameAtTime(audio: Float32Array, config: VisualizerConfig, time: number, seconds = 10): VisualizerFrame {
  let frame: VisualizerFrame | null = null;
  const start = Math.max(0, time - 1.5);
  for (let index = Math.max(0, Math.round(start * FPS)); index <= Math.round(time * FPS); index += 1) {
    const moment = index / FPS;
    const source = analyzeMono(audio, 48000, moment, config.fftSize ?? 2048);
    const built = buildFrame(source, config, moment / seconds, moment);
    frame = frame ? smoothFrame(frame, built, config.smoothing ?? 0) : built;
  }
  return frame ?? buildFrame(analyzeMono(audio, 48000, time, config.fftSize ?? 2048), config, time / seconds, time);
}

function drawSceneFrames(project: ProjectState, options: RenderOptions, onRgba: (rgba: Buffer, index: number) => Promise<void> | void) {
  const comp = compOf('16:9');
  const width = options.width ?? W;
  const height = options.height ?? H;
  const surface = makeSurface(width, height);
  const fps = options.fps;
  const total = options.seconds;
  const count = Math.max(1, Math.round(total * fps));
  let previous: VisualizerFrame | null = null;
  const run = async () => {
    for (let index = 0; index < count; index += 1) {
      const t0 = Date.now();
      const time = index / fps;
      surface.ctx.setTransform(1, 0, 0, 1, 0, 0);
      surface.ctx.scale(width / comp.width, height / comp.height);
      const source = analyzeMono(options.audio, 48000, time, options.primary.fftSize ?? 2048);
      const built = buildFrame(source, options.primary, total > 0 ? time / total : 0, time);
      const frame = previous ? smoothFrame(previous, built, options.primary.smoothing ?? 0) : built;
      previous = frame;
      renderFrame(surface.ctx, {
        project,
        time,
        duration: total,
        visualizer: frame,
        lyrics: null,
        tokens: { title: 'LJÓMA', artist: 'Reactive', album: '', index: '1', total: '1', time: '0:00', playlist: '' },
        artwork: null,
        background: null,
        backgroundVideo: options.videoFrames?.length ? options.videoFrames[index % options.videoFrames.length] : null,
        analysis: analysisFromFrame(frame, time, total > 0 ? time / total : 0),
        showPlaceholders: false,
      });
      options.onFrame?.(index, Date.now() - t0);
      await onRgba(surface.rgba(), index);
    }
  };
  return { count, run };
}

function encodeVideo(
  file: string,
  width: number,
  height: number,
  fps: number,
  frames: (write: (buffer: Buffer) => Promise<void>) => Promise<void>,
  audioPath?: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const args = ['-hide_banner', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-r', String(fps), '-i', 'pipe:0'];
    if (audioPath) args.push('-ss', '0', '-i', audioPath, '-map', '0:v:0', '-map', '1:a:0', '-c:a', 'aac', '-b:a', '192k', '-shortest');
    args.push('-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-y', file);
    const child = spawn(FFMPEG, args, { stdio: ['pipe', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
      if (stderr.length > 4000) stderr = stderr.slice(-4000);
    });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg ${code}: ${stderr}`))));
    const write = async (buffer: Buffer) => {
      if (!child.stdin.write(buffer)) await new Promise((res) => child.stdin.once('drain', res));
    };
    frames(write)
      .then(() => child.stdin.end())
      .catch((error) => {
        child.kill('SIGKILL');
        reject(error);
      });
  });
}

async function renderClip(file: string, project: ProjectState, options: RenderOptions, audioFile?: string): Promise<{ frames: number; seconds: number }> {
  const width = options.width ?? W;
  const height = options.height ?? H;
  let frames = 0;
  await encodeVideo(
    file,
    width,
    height,
    options.fps,
    async (write) => {
      const pass = drawSceneFrames(project, { ...options, width, height }, async (rgba) => {
        frames += 1;
        await write(rgba);
      });
      await pass.run();
    },
    audioFile,
  );
  return { frames, seconds: options.seconds };
}

function photoImage(name = 'aurora-sky.jpg'): CanvasImageSource {
  const image = new Image();
  image.src = readFileSync(join(ROOT, 'public/samples/backgrounds', name));
  return image as unknown as CanvasImageSource;
}

async function renderStill(
  project: ProjectState,
  config: VisualizerConfig,
  audio: Float32Array,
  time: number,
  file: string,
  width = W,
  height = H,
  videoFrame: CanvasImageSource | null = null,
  seconds = 10,
): Promise<void> {
  const surface = makeSurface(width, height);
  const comp = compOf('16:9');
  surface.ctx.scale(width / comp.width, height / comp.height);
  const frame = frameAtTime(audio, config, time, seconds);
  renderFrame(surface.ctx, {
    project,
    time,
    duration: seconds,
    visualizer: frame,
    lyrics: null,
    tokens: { title: 'LJÓMA', artist: 'Reactive', album: '', index: '1', total: '1', time: '0:00', playlist: '' },
    artwork: null,
    background: null,
    backgroundVideo: videoFrame,
    analysis: analysisFromFrame(frame, time, time / seconds),
    showPlaceholders: false,
  });
  surface.save(file);
}

// ── modes ──────────────────────────────────────────────────────────────────

async function modeStills(out: string, label: string): Promise<void> {
  registerFonts(['/workspace/.tools/fonts', '/usr/share/fonts']);
  installGrainSurface();
  const dir = ensure(join(out, label, 'stills'));
  const audio = await decodeAudio(DRAMATIC, 12);
  registerImage('samples/backgrounds/aurora-sky.jpg', photoImage());
  registerImage('samples/backgrounds/nordic-night.jpg', photoImage('nordic-night.jpg'));
  const files: string[] = [];

  const still = async (
    name: string,
    item: { project: ProjectState; primary: VisualizerConfig },
    time: number,
    width = W,
    height = H,
  ) => {
    const file = join(dir, name);
    await renderStill(item.project, item.primary, audio, time, file, width, height);
    files.push(file);
    console.log(`still → ${file}`);
  };

  // 1–2. The ring alone, at a quiet moment and on the kick. This is the pair
  // the bar-field contract is about: the same look, two very different frames.
  await still('01-ring-quiet.png', scene({ background: 'gradient', visualizer: true, mist: null }), QUIET_T);
  await still('02-ring-kick.png', scene({ background: 'gradient', visualizer: true, mist: null }), KICK_T);
  // 3. The veil alone over the dark stage — its brightness has to move.
  await still('03-mist-quiet.png', scene({ background: 'gradient', mist: {} }), QUIET_T);
  await still('04-mist-kick.png', scene({ background: 'gradient', mist: {} }), KICK_T);
  // 5. The acceptance scene: photo + veil + ring + title.
  await still('05-scene-kick.png', scene({ background: 'photo', visualizer: true, mist: {}, title: 'AURORA VEIL' }), KICK_T);
  // 6. The same scene with the reactivity switch off, for the inspector proof.
  await still('06-scene-not-reactive.png', scene({ background: 'photo', visualizer: true, mist: { audioReactive: false }, title: 'AURORA VEIL' }), KICK_T);
  // 7. A phone-sized frame of the same composition.
  await still('07-mobile-390x844.png', scene({ background: 'photo', visualizer: true, mist: {}, title: 'AURORA VEIL' }), KICK_T, 390, 844);

  writeFileSync(join(dir, 'files.json'), JSON.stringify(files, null, 2));
}

/**
 * The bar field over ten seconds: one column per video frame, one row per bar,
 * brightness = the height the bar is drawn at. A reactive visualizer leaves
 * bright stripes on every kick and dark valleys between them; a tame one is an
 * even grey wash.
 */
async function modeSpectrum(out: string, label: string): Promise<void> {
  const dir = ensure(join(out, label));
  const audio = await decodeAudio(DRAMATIC, 12);
  const config = bedConfig();
  const seconds = 10;
  const columns = 300;
  const rows = 96;
  const values: number[][] = [];
  const peaks: number[] = [];
  const profile = motionProfile(config);
  const map = resolveSpectrumMap('circular', config.spectrumMap);
  let previous: VisualizerFrame | null = null;
  for (let index = 0; index < seconds * FPS; index += 1) {
    const time = index / FPS;
    const source = analyzeMono(audio, 48000, time, config.fftSize ?? 2048);
    const built = buildFrame(source, config, time / seconds, time);
    previous = previous ? smoothFrame(previous, built, config.smoothing ?? 0) : built;
    // What the ring actually draws: the field after the motion style, the
    // spectrum layout and the always-on base the renderer adds to a hairline.
    const modulated = mapSpectrum(
      modulateBars(previous.bars, previous, profile, { speed: config.speed, intensity: config.intensity, wrap: true }),
      map,
    );
    const drawn = Array.from(modulated).map((value) => 0.08 + 0.92 * unitReach(Math.min(1.3, Math.max(0, value))));
    const resampled: number[] = [];
    for (let row = 0; row < rows; row += 1) {
      const position = (row / rows) * drawn.length;
      const lower = Math.floor(position) % drawn.length;
      const upper = (lower + 1) % drawn.length;
      const frac = position - Math.floor(position);
      resampled.push(drawn[lower] * (1 - frac) + drawn[upper] * frac);
    }
    values.push(resampled);
    peaks.push(Math.max(...drawn));
  }

  const sheet = new Canvas(columns * 4, rows * 6);
  const ctx = sheet.getContext('2d') as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = '#05060d';
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  for (let column = 0; column < columns; column += 1) {
    const frame = values[Math.floor((column / columns) * values.length)];
    for (let row = 0; row < rows; row += 1) {
      const value = Math.min(1, Math.max(0, frame[row]));
      const r = Math.round(30 + 225 * Math.pow(value, 1.4));
      const g = Math.round(20 + 200 * Math.pow(value, 1.1));
      const b = Math.round(60 + 195 * value);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(column * 4, (rows - 1 - row) * 6, 4, 6);
    }
  }
  writeFileSync(join(dir, 'spectrum.png'), sheet.toBufferSync('png') as Buffer);
  writeFileSync(join(dir, 'spectrum.json'), JSON.stringify({ columns, rows, fps: FPS, values, peaks }, null, 0));
  console.log(`spectrum → ${join(dir, 'spectrum.png')}`);
}

async function modeVideo(out: string): Promise<void> {
  registerFonts(['/workspace/.tools/fonts', '/usr/share/fonts']);
  installGrainSurface();
  const dir = ensure(join(out, 'video'));
  registerImage('samples/backgrounds/aurora-sky.jpg', photoImage());
  registerImage('samples/backgrounds/nordic-night.jpg', photoImage('nordic-night.jpg'));
  const calm = await decodeAudio(CALM, 20);
  const dramatic = await decodeAudio(DRAMATIC, 20);
  const report: Array<Record<string, unknown>> = [];
  const seconds = 10;
  const videoFrames = extractVideoFrames(join(out, 'work/frames-video'), seconds, FPS);

  const cases: Array<{
    name: string;
    note: string;
    background: 'gradient' | 'photo' | 'video';
    photoUrl?: string;
    audio: Float32Array;
    audioFile?: string;
    visualizer?: boolean;
    mist?: Record<string, unknown> | null;
    viz?: VisualizerConfig;
  }> = [
    {
      name: '01-still-bg-viz-aurora-dramatic',
      note: 'still background + CHROMA ring + Audio-Reactive Aurora Mist (dramatic track)',
      background: 'photo',
      photoUrl: 'samples/backgrounds/nordic-night.jpg',
      audio: dramatic,
      audioFile: DRAMATIC,
      visualizer: true,
    },
    {
      name: '02-video-bg-viz-aurora-dramatic',
      note: 'video background + CHROMA ring + reactive Aurora Mist (dramatic track)',
      background: 'video',
      audio: dramatic,
      audioFile: DRAMATIC,
      visualizer: true,
    },
    {
      name: '03-still-bg-viz-aurora-calm',
      note: 'still background + CHROMA ring + reactive Aurora Mist (calm track)',
      background: 'photo',
      audio: calm,
      audioFile: CALM,
      visualizer: true,
    },
    {
      name: '04-still-bg-aurora-only-dramatic',
      note: 'still background + Audio-Reactive Aurora Mist alone (dramatic track)',
      background: 'gradient',
      audio: dramatic,
      audioFile: DRAMATIC,
      visualizer: false,
    },
    {
      name: '05-video-bg-aurora-only-calm',
      note: 'video background + Audio-Reactive Aurora Mist alone (calm track)',
      background: 'video',
      audio: calm,
      audioFile: CALM,
      visualizer: false,
    },
    {
      name: '06-still-bg-viz-aurora-powerful',
      note: 'still background + PULSE-style elliptical ring (POWERFUL) + reactive Aurora Mist (dramatic track)',
      background: 'photo',
      photoUrl: 'samples/backgrounds/nordic-night.jpg',
      audio: dramatic,
      audioFile: DRAMATIC,
      visualizer: true,
      viz: { ...DEFAULT_VISUALIZER, ...(v2PresetById('pulse')!.config as VisualizerConfig) },
    },
  ];

  // A run may be split (LJOMA_VIDEO_ONLY=01,02,03) so one shell call stays
  // inside its time budget; the report is merged so the folder always lists all.
  const only = (process.env.LJOMA_VIDEO_ONLY ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  const selected = only.length ? cases.filter((item) => only.some((prefix) => item.name.startsWith(prefix))) : cases;

  for (const item of selected) {
    const { project, primary } = scene({
      background: item.background,
      photoUrl: item.photoUrl,
      visualizer: item.visualizer,
      mist: item.mist === undefined ? {} : item.mist,
      viz: item.viz,
    });
    const file = join(dir, `${item.name}.mp4`);
    const result = await renderClip(
      file,
      project,
      { audio: item.audio, seconds, fps: FPS, primary, videoFrames: item.background === 'video' ? videoFrames : undefined },
      item.audioFile,
    );
    report.push({ file, ...result, note: item.note });
    console.log(`video → ${file} (${result.frames} frames)`);
  }

  let merged = report;
  try {
    const existing = JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8')) as Array<Record<string, unknown>>;
    merged = [...existing.filter((entry) => !report.some((fresh) => fresh.file === entry.file)), ...report];
  } catch {
    merged = report;
  }
  writeFileSync(join(dir, 'report.json'), JSON.stringify(merged, null, 2));
}

async function modePerf(out: string): Promise<void> {
  registerFonts(['/workspace/.tools/fonts', '/usr/share/fonts']);
  installGrainSurface();
  const dir = ensure(join(out, 'perf'));
  const audio = await decodeAudio(DRAMATIC, 12);
  const report: Record<string, unknown> = { frames: 120, width: W, height: H };

  const cases: Array<{ name: string; project: ProjectState; primary: VisualizerConfig }> = [
    { name: 'viz-only', ...scene({ background: 'gradient', visualizer: true, mist: null }) },
    { name: 'viz-aurora', ...scene({ background: 'gradient', visualizer: true }) },
    { name: 'photo-viz-aurora-title', ...scene({ background: 'photo', visualizer: true, title: 'AURORA VEIL' }) },
  ];

  for (const item of cases) {
    const warm = drawSceneFrames(item.project, { audio, seconds: 2, fps: FPS, primary: item.primary }, async () => undefined);
    await warm.run();
    const times: number[] = [];
    const timed = drawSceneFrames(item.project, { audio, seconds: 4, fps: FPS, primary: item.primary, onFrame: (_i, ms) => times.push(ms) }, async () => undefined);
    await timed.run();
    const mean = times.reduce((sum, value) => sum + value, 0) / Math.max(1, times.length);
    const p95 = times.slice().sort((a, b) => a - b)[Math.floor(times.length * 0.95)] ?? mean;
    report[item.name] = {
      frames: times.length,
      meanFrameMs: Number(mean.toFixed(2)),
      p95FrameMs: Number(p95.toFixed(2)),
      impliedFps: Number((1000 / mean).toFixed(1)),
    };
    console.log(`perf ${item.name}: ${mean.toFixed(1)} ms/frame (${(1000 / mean).toFixed(1)} fps)`);
  }

  const heap: Array<{ frame: number; heapUsed: number }> = [];
  let frameIndex = 0;
  globalThis.gc?.();
  const long = drawSceneFrames(
    cases[2].project,
    {
      audio,
      seconds: 10,
      fps: FPS,
      primary: cases[2].primary,
      onFrame: () => {
        if (frameIndex % 50 === 0) heap.push({ frame: frameIndex, heapUsed: process.memoryUsage().heapUsed });
        frameIndex += 1;
      },
    },
    async () => undefined,
  );
  await long.run();
  const first = heap[0]?.heapUsed ?? 0;
  const last = heap[heap.length - 1]?.heapUsed ?? 0;
  report.memory = { frames: frameIndex, samples: heap, growthBytes: last - first };
  console.log(`perf memory: ${frameIndex} frames, heap ${(first / 1048576).toFixed(1)} → ${(last / 1048576).toFixed(1)} MB`);
  writeFileSync(join(dir, 'perf.json'), JSON.stringify(report, null, 2));
}

async function modeParity(out: string): Promise<void> {
  registerFonts(['/workspace/.tools/fonts', '/usr/share/fonts']);
  installGrainSurface();
  const dir = ensure(join(out, 'parity'));
  const raw = readFileSync(join(out, 'browser', 'reactive-project.ljoma.json'), 'utf8');
  const parsed = parseProject(raw);
  if (!parsed.project) throw new Error('parity project did not parse');
  const project = parsed.project;
  const visualizer = project.layers.find((layer) => layer.type === 'visualizer');
  if (!visualizer || visualizer.type !== 'visualizer') throw new Error('parity project has no visualizer');
  registerImage('samples/backgrounds/aurora-sky.jpg', photoImage());
  const audio = await decodeAudio(DRAMATIC, 12);
  await renderStill(project, visualizer.data, audio, KICK_T, join(dir, 'export.png'));
  console.log(`parity → ${join(dir, 'export.png')}`);
}

export async function main(mode: string, out: string, label = 'after'): Promise<void> {
  if (mode === 'stills') await modeStills(out, label);
  else if (mode === 'spectrum') await modeSpectrum(out, label);
  else if (mode === 'video') await modeVideo(out);
  else if (mode === 'perf') await modePerf(out);
  else if (mode === 'parity') await modeParity(out);
  else throw new Error(`unknown mode: ${mode}`);
}

export { scene, projectOf, photoBackground, vizLayer, mistLayer, FULL, BED, W, H, QUIET_T, KICK_T, bedConfig, frameAtTime };
