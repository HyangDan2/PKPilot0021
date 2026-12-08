/**
 * LJÓMA — Aurora Mist Polish 01, offline QA.
 *
 * Everything here draws through the shipping render path on the same Skia
 * rasteriser Chromium uses for the Studio canvas, so a clip and the preview of
 * the same moment are the same picture:
 *
 *   analyzeMono → buildFrame → smoothFrame → renderFrame → renderScene → drawVfxLayer
 *
 * Modes (driven by tools/qa-aurora-mist.mjs):
 *   stills   the veil alone, over a photo, over a video frame, with the
 *            visualizer and the title, four palette colours, three intensities,
 *            and the two phone-sized frames
 *   video    the eight 10 s samples the work order names
 *   perf     offline frame time and heap for the veil and the full scene
 *   parity   the offline half of the preview↔export comparison
 *   stats    the numbers behind the puffs (for tuning; not a deliverable)
 */

import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Canvas, Image } from 'skia-canvas';
import { analyzeMono } from '../../src/core/visualizer/fft';
import { buildFrame, smoothFrame, type VisualizerFrame } from '../../src/core/visualizer/frame';
import { analysisFromFrame } from '../../src/core/audio/analysis';
import { renderFrame } from '../../src/core/render/frame';
import { registerImage } from '../../src/core/render/scene';
import { createProject, parseProject, type ProjectState } from '../../src/core/project/types';
import { DEFAULT_TEXT, DEFAULT_VISUALIZER, compOf, createVisualizerLayer, createVfxLayer, defaultEffects } from '../../src/core/scene/defaults';
import type { Layer, VisualizerConfig } from '../../src/core/scene/types';
import { v2PresetById } from '../../src/core/visualizer/v2/types';
import { AURORA_MIST_PALETTE, VFX_KIND_LABELS } from '../../src/core/vfx/types';
import { auroraMistPuffs } from '../../src/core/vfx/render';
import { installGrainSurface, registerFonts } from '../../companion/src/canvas';

const FFMPEG = process.env.FFMPEG_PATH ?? '/workspace/.tools/ffmpeg/ffmpeg';
const ROOT = process.env.LJOMA_ROOT ?? process.cwd();
const PHOTO = join(ROOT, 'public/samples/backgrounds/aurora-sky.jpg');
const MOTION_VIDEO = join(ROOT, 'public/samples/videos/aurora-motion.mp4');
const CALM = join(ROOT, 'public/samples/audio/calm.mp3');
const DRAMATIC = join(ROOT, 'public/samples/audio/dynamic.mp3');
const W = 1920;
const H = 1080;

function ensure(dir: string): string {
  mkdirSync(dir, { recursive: true });
  return dir;
}

// ── audio ──────────────────────────────────────────────────────────────────

/** Decodes any audio file to mono float samples at 48 kHz. */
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

function vizLayer(
  id: string,
  config: VisualizerConfig,
  rect: { x: number; y: number; w: number; h: number },
  z = 5,
): Layer {
  const base = createVisualizerLayer(compOf('16:9'));
  return {
    ...base,
    id,
    name: 'Visualizer',
    z,
    transform: { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2, w: rect.w, h: rect.h, rotation: 0, opacity: 1 },
    data: { ...config, smoothing: 0 },
  } as Layer;
}

function mistLayer(
  id: string,
  rect = { x: 0, y: 0, w: 1, h: 1 },
  dataPatch: Record<string, unknown> = {},
  layerPatch: Record<string, unknown> = {},
): Layer {
  const layer = createVfxLayer('aurora-mist', compOf('16:9'), [], { id });
  return {
    ...layer,
    ...layerPatch,
    id,
    data: { ...layer.data, ...dataPatch },
    transform: { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2, w: rect.w, h: rect.h, rotation: 0, opacity: 1 },
  } as Layer;
}

function labelLayer(text: string, x: number, y: number, w: number, size = 26): Layer {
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
    data: {
      ...DEFAULT_TEXT,
      content: text,
      size,
      weight: 600,
      letterSpacing: 2.4,
      uppercase: true,
      align: 'center',
      color: 'rgba(232,238,255,0.86)',
      shadow: false,
      box: false,
    },
  } as Layer;
}

function projectOf(layers: Layer[], name = 'LJÓMA · Aurora Mist'): ProjectState {
  const project = createProject(name, '16:9');
  return { ...project, layers, effects: defaultEffects(), fps: 30 };
}

const FULL = { x: 0, y: 0, w: 1, h: 1 };

/** The visualizer bed the veil has to sit behind without hiding it. */
function bedConfig(): VisualizerConfig {
  return { ...DEFAULT_VISUALIZER, ...(v2PresetById('chroma')!.config as VisualizerConfig), smoothing: 0 } as VisualizerConfig;
}

/**
 * The scene matrix. Every variant keeps the same visualizer rect (0.16…0.84 ×
 * 0.2…0.76) so "does the veil cover the visualizer" is answered at the same
 * place in every frame.
 */
function scene(options: {
  background: 'gradient' | 'photo' | 'video';
  photoUrl?: string;
  visualizer?: boolean;
  title?: string;
  mist?: Record<string, unknown>;
  viz?: VisualizerConfig;
}) {
  const config = options.viz ?? bedConfig();
  const layers: Layer[] = [
    options.background === 'photo'
      ? photoBackground(options.photoUrl)
      : options.background === 'video'
        ? videoBackground()
        : gradientBackground('#0b1024', '#03040a'),
  ];
  layers.push(mistLayer('vfx-mist', FULL, options.mist ?? {}, { z: 4 }));
  if (options.visualizer) layers.push(vizLayer('viz-main', config, { x: 0.16, y: 0.2, w: 0.68, h: 0.56 }, 5));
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
  comp?: '16:9' | '9:16';
  videoFrames?: CanvasImageSource[];
  timeOffset?: number;
  onFrame?: (index: number, ms: number) => void;
}

function drawSceneFrames(
  project: ProjectState,
  options: RenderOptions,
  onRgba: (rgba: Buffer, index: number) => Promise<void> | void,
) {
  const comp = compOf(options.comp ?? '16:9');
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
      const time = (options.timeOffset ?? 0) + index / fps;
      surface.ctx.setTransform(1, 0, 0, 1, 0, 0);
      surface.ctx.scale(width / comp.width, height / comp.height);
      const source = analyzeMono(options.audio, 48000, time, options.primary.fftSize ?? 2048);
      const built = buildFrame(source, options.primary, total > 0 ? time / total : 0, time);
      const frame = previous ? smoothFrame(previous, built, 0) : built;
      previous = frame;
      renderFrame(surface.ctx, {
        project,
        time,
        duration: total,
        visualizer: frame,
        lyrics: null,
        tokens: { title: 'LJÓMA', artist: 'Aurora Mist', album: '', index: '1', total: '1', time: '0:00', playlist: '' },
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
    const args = [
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
    ];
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

async function renderClip(
  file: string,
  project: ProjectState,
  options: RenderOptions,
  audioFile?: string,
): Promise<{ frames: number; seconds: number }> {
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

// ── modes ──────────────────────────────────────────────────────────────────

function photoImage(name = 'aurora-sky.jpg'): CanvasImageSource {
  const image = new Image();
  image.src = readFileSync(join(ROOT, 'public/samples/backgrounds', name));
  return image as unknown as CanvasImageSource;
}

async function modeStills(out: string): Promise<void> {
  registerFonts(['/workspace/.tools/fonts', '/usr/share/fonts']);
  installGrainSurface();
  const dir = ensure(join(out, 'stills'));
  const audio = await decodeAudio(DRAMATIC, 12);
  registerImage('samples/backgrounds/aurora-sky.jpg', photoImage());
  const time = 4.2;
  const files: string[] = [];

  const still = async (name: string, project: ProjectState, config: VisualizerConfig, width = W, height = H, comp: '16:9' | '9:16' = '16:9') => {
    const file = join(dir, name);
    await renderStill(project, config, audio, time, file, width, height, comp);
    files.push(file);
    console.log(`still → ${file}`);
  };

  // 1. The veil alone — the effect has to carry a frame on its own.
  await still('01-mist-alone.png', ...sceneOf(scene({ background: 'gradient' })));
  // 2. The veil over the still photo.
  await still('02-mist-over-photo.png', ...sceneOf(scene({ background: 'photo', mist: { intensity: 0.85 } })));
  // 3. The veil over the moving background (first decoded frame).
  {
    const frames = extractVideoFrames(join(out, 'work/frames-still'), 1, 30);
    const { project, primary } = scene({ background: 'video', mist: { intensity: 0.85 } });
    const file = join(dir, '03-mist-over-video.png');
    await renderStill(project, primary, audio, time, file, W, H, '16:9', frames[Math.floor(time * 30) % frames.length]);
    files.push(file);
    console.log(`still → ${file}`);
  }
  // 4. Behind the visualizer — the acceptance shot: the veil must not bury it.
  await still('04-mist-visualizer.png', ...sceneOf(scene({ background: 'photo', visualizer: true })));
  // 5. Behind the visualizer and under a title.
  await still(
    '05-mist-visualizer-title.png',
    ...sceneOf(scene({ background: 'photo', visualizer: true, title: 'AURORA VEIL' })),
  );
  // 6. Intensity ladder on the dark stage.
  for (const intensity of [0.45, 0.9, 1.4]) {
    await still(
      `06-intensity-${String(intensity).replace('.', '')}.png`,
      ...sceneOf(scene({ background: 'gradient', mist: { intensity } })),
    );
  }
  // 7. The four preferred tones.
  for (const swatch of AURORA_MIST_PALETTE) {
    await still(
      `07-color-${swatch.id}.png`,
      ...sceneOf(scene({ background: 'gradient', mist: { color: swatch.hex } })),
    );
  }
  // The phone itself is photographed in `browser` mode at 390×844; the canvas
  // there is the same 16:9 composition the desktop shows, not a portrait one.

  writeFileSync(join(dir, 'files.json'), JSON.stringify(files, null, 2));
}

function sceneOf(item: { project: ProjectState; primary: VisualizerConfig }): [ProjectState, VisualizerConfig] {
  return [item.project, item.primary];
}

async function renderStill(
  project: ProjectState,
  config: VisualizerConfig,
  audio: Float32Array,
  time: number,
  file: string,
  width = W,
  height = H,
  compSize: '16:9' | '9:16' = '16:9',
  videoFrame: CanvasImageSource | null = null,
): Promise<void> {
  const surface = makeSurface(width, height);
  const comp = compOf(compSize);
  surface.ctx.scale(width / comp.width, height / comp.height);
  const frames: VisualizerFrame[] = [];
  for (let index = 0; index <= Math.round(time * 30); index += 1) {
    const moment = index / 30;
    const source = analyzeMono(audio, 48000, moment, config.fftSize ?? 2048);
    const built = buildFrame(source, config, moment / 12, moment);
    frames.push(frames.length ? smoothFrame(frames[frames.length - 1], built, 0) : built);
  }
  const frame = frames[frames.length - 1];
  renderFrame(surface.ctx, {
    project,
    time,
    duration: 12,
    visualizer: frame,
    lyrics: null,
    tokens: { title: 'LJÓMA', artist: 'Aurora Mist', album: '', index: '1', total: '1', time: '0:00', playlist: '' },
    artwork: null,
    background: null,
    backgroundVideo: videoFrame,
    analysis: analysisFromFrame(frame, time, time / 12),
    showPlaceholders: false,
  });
  surface.save(file);
  return Promise.resolve();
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
  const videoFrames = extractVideoFrames(join(out, 'work/frames-video'), seconds, 30);

  const cases: Array<{
    name: string;
    note: string;
    background: 'gradient' | 'photo' | 'video';
    photoUrl?: string;
    audio: Float32Array;
    audioFile?: string;
    mist?: Record<string, unknown>;
  }> = [
    // The four conditions the work order names. "Still background" and "video
    // background" are read against the dramatic track; the two tracks are then
    // compared on the same still photo.
    { name: '01-still-bg-mist', note: 'still background (nordic night) + Aurora Mist (dramatic track)', background: 'photo', photoUrl: 'samples/backgrounds/nordic-night.jpg', audio: dramatic, audioFile: DRAMATIC },
    { name: '02-still-bg-mist-visualizer', note: 'still background (nordic night) + Visualizer + Aurora Mist (dramatic track)', background: 'photo', photoUrl: 'samples/backgrounds/nordic-night.jpg', audio: dramatic, audioFile: DRAMATIC },
    { name: '03-video-bg-mist', note: 'video background + Aurora Mist (dramatic track)', background: 'video', audio: dramatic, audioFile: DRAMATIC },
    { name: '04-video-bg-mist-visualizer', note: 'video background + Visualizer + Aurora Mist (dramatic track)', background: 'video', audio: dramatic, audioFile: DRAMATIC },
    { name: '05-calm-mist', note: 'still background + Aurora Mist (calm track)', background: 'photo', audio: calm, audioFile: CALM },
    { name: '06-calm-mist-visualizer', note: 'still background + Visualizer + Aurora Mist (calm track)', background: 'photo', audio: calm, audioFile: CALM },
    { name: '07-dramatic-mist', note: 'still background + Aurora Mist (dramatic track)', background: 'photo', audio: dramatic, audioFile: DRAMATIC },
    { name: '08-dramatic-mist-visualizer', note: 'still background + Visualizer + Aurora Mist (dramatic track)', background: 'photo', audio: dramatic, audioFile: DRAMATIC },
  ];

  for (const item of cases) {
    const { project, primary } = scene({
      background: item.background,
      photoUrl: item.photoUrl,
      visualizer: item.name.includes('visualizer'),
      mist: { intensity: 0.9 },
    });
    const file = join(dir, `${item.name}.mp4`);
    const result = await renderClip(
      file,
      project,
      {
        audio: item.audio,
        seconds,
        fps: 30,
        primary,
        videoFrames: item.background === 'video' ? videoFrames : undefined,
      },
      item.audioFile,
    );
    report.push({ file, ...result, note: item.note });
    console.log(`video → ${file} (${result.frames} frames)`);
  }

  writeFileSync(join(dir, 'report.json'), JSON.stringify(report, null, 2));
}

async function modePerf(out: string): Promise<void> {
  registerFonts(['/workspace/.tools/fonts', '/usr/share/fonts']);
  installGrainSurface();
  const dir = ensure(join(out, 'perf'));
  const audio = await decodeAudio(DRAMATIC, 12);
  const report: Record<string, unknown> = { frames: 120, width: W, height: H };

  const cases: Array<{ name: string; project: ProjectState; primary: VisualizerConfig }> = [
    { name: 'mist-alone', ...scene({ background: 'gradient' }) },
    { name: 'mist-visualizer', ...scene({ background: 'gradient', visualizer: true }) },
    { name: 'mist-photo-visualizer', ...scene({ background: 'photo', visualizer: true, title: 'AURORA VEIL' }) },
  ];

  for (const item of cases) {
    const warm = drawSceneFrames(item.project, { audio, seconds: 60 / 30, fps: 30, primary: item.primary }, async () => undefined);
    await warm.run();
    const times: number[] = [];
    const timed = drawSceneFrames(
      item.project,
      { audio, seconds: 4, fps: 30, primary: item.primary, onFrame: (_i, ms) => times.push(ms) },
      async () => undefined,
    );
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

  // Long run on the heaviest scene, sampling the heap.
  const heap: Array<{ frame: number; heapUsed: number }> = [];
  let frameIndex = 0;
  globalThis.gc?.();
  const long = drawSceneFrames(
    cases[2].project,
    {
      audio,
      seconds: 10,
      fps: 30,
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

/** The numbers behind the veil, for tuning: how many puffs, where they sit. */
async function modeStats(out: string): Promise<void> {
  const box = { w: W, h: H };
  const data = (await import('../../src/core/vfx/types')).makeVfxData('aurora-mist');
  const report: Record<string, unknown> = {};
  for (const time of [0, 2, 4.2, 7]) {
    const puffs = auroraMistPuffs(data, box, time);
    const alphas = puffs.map((puff) => puff.alpha);
    const total = alphas.reduce((sum, alpha) => sum + alpha, 0);
    const weightedY = puffs.reduce((sum, puff) => sum + puff.y * puff.alpha, 0) / Math.max(1e-6, total);
    const ys = puffs.map((puff) => puff.y);
    report[String(time)] = {
      puffs: puffs.length,
      maxAlpha: Number(Math.max(...alphas).toFixed(3)),
      sumAlpha: Number(total.toFixed(2)),
      weightedYShare: Number((weightedY / H + 0.5).toFixed(3)),
      minY: Math.round(Math.min(...ys)),
      maxY: Math.round(Math.max(...ys)),
      maxRadius: Math.max(...puffs.map((puff) => puff.radius)),
    };
  }
  ensure(out);
  writeFileSync(join(out, 'stats.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}

/** A short clip and a tiled contact sheet — proof that the veil moves. */
async function modeMotion(out: string): Promise<void> {
  registerFonts(['/workspace/.tools/fonts', '/usr/share/fonts']);
  installGrainSurface();
  const dir = ensure(join(out, 'motion'));
  const audio = await decodeAudio(DRAMATIC, 12);
  const { project, primary } = scene({ background: 'gradient' });
  const file = join(dir, 'aurora-motion-4s.mp4');
  const result = await renderClip(file, project, { audio, seconds: 4, fps: 30, primary }, DRAMATIC);
  console.log(`motion → ${file} (${result.frames} frames)`);
  // Six frames, one second apart, as one strip.
  const sheet = join(dir, 'aurora-motion-strip.png');
  await new Promise<void>((resolve, reject) => {
    const child = spawn(FFMPEG, ['-v', 'error', '-i', file, '-vf', 'fps=1,scale=640:360,tile=3x2', '-frames:v', '1', '-y', sheet], { stdio: ['ignore', 'ignore', 'pipe'] });
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg tile ${code}`))));
  });
  console.log(`motion → ${sheet}`);
}

async function modeParity(out: string): Promise<void> {
  registerFonts(['/workspace/.tools/fonts', '/usr/share/fonts']);
  installGrainSurface();
  const dir = ensure(join(out, 'parity'));
  const raw = readFileSync(join(out, 'browser', 'aurora-project.ljoma.json'), 'utf8');
  const parsed = parseProject(raw);
  if (!parsed.project) throw new Error('parity project did not parse');
  const project = parsed.project;
  const visualizer = project.layers.find((layer) => layer.type === 'visualizer');
  if (!visualizer || visualizer.type !== 'visualizer') throw new Error('parity project has no visualizer');
  registerImage('samples/backgrounds/aurora-sky.jpg', photoImage());
  const audio = await decodeAudio(DRAMATIC, 12);
  await renderStill(project, visualizer.data, audio, 4.2, join(dir, 'export.png'));
  console.log(`parity → ${join(dir, 'export.png')}`);
}

/** The before/after sheet: baseline stills (rendered from 5c596a2) beside ours. */
async function modeCompare(out: string): Promise<void> {
  const { compose } = await import('./compare');
  compose(out, join(out, 'before'), join(out, 'aurora-mist-before-after.png'));
}

export async function main(mode: string, out: string): Promise<void> {
  if (mode === 'parity') await modeParity(out);
  else if (mode === 'video') await modeVideo(out);
  else if (mode === 'stills') await modeStills(out);
  else if (mode === 'perf') await modePerf(out);
  else if (mode === 'stats') await modeStats(out);
  else if (mode === 'motion') await modeMotion(out);
  else if (mode === 'compare') await modeCompare(out);
  else throw new Error(`unknown mode: ${mode}`);
}

export { scene, projectOf, photoBackground, vizLayer, mistLayer, FULL, W, H, VFX_KIND_LABELS };
