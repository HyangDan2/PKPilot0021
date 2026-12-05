/**
 * LJÓMA V3 Gate 1 — offline QA (stills, comparison clips, performance).
 *
 * Everything here draws through the shipping render path
 * (`analyzeMono` → `buildFrame` → `smoothFrame` → `renderFrame` → `renderScene`
 * → `drawVisualizer` / `drawVfxLayer`) on the same Skia rasteriser Chromium uses
 * for the Studio canvas, so a clip and the preview of the same moment are the
 * same picture.
 *
 * The audio is a real recording (Lee Rosevere — Red Danube, CC), decoded with
 * FFmpeg, so the visualizers react to actual spectral movement rather than a
 * synthetic test tone.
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
import { creativePresets, v2PresetById } from '../../src/core/visualizer/v2/types';
import { COLOR_RENDER_IDS, COLOR_RENDER_LABELS } from '../../src/core/visualizer/v3/colorRender';
import { VFX_KIND_LABELS } from '../../src/core/vfx/types';
import { installGrainSurface, registerFonts } from '../../companion/src/canvas';

const FFMPEG = process.env.FFMPEG_PATH ?? '/workspace/.tools/ffmpeg/ffmpeg';
const ROOT = process.env.LJOMA_ROOT ?? process.cwd();
const REAL_AUDIO = join(ROOT, 'public/samples/audio/dynamic.mp3');
const MUSIC = process.env.LJOMA_QA_MUSIC ?? '/workspace/downloads/ljoma-rc2-qa/media/lee-rosevere-red-danube.mp3';
const PHOTO = join(ROOT, 'public/samples/backgrounds/aurora-sky.jpg');
const MOTION_VIDEO = join(ROOT, 'public/samples/videos/aurora-motion.mp4');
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

// ── scene building ─────────────────────────────────────────────────────────

function gradientBackground(from: string, to: string): Layer {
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

function photoBackground(url: string, dim = 0.34): Layer {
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

function videoBackground(url: string, dim = 0.24): Layer {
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

function vizLayer(id: string, name: string, config: VisualizerConfig, rect: { x: number; y: number; w: number; h: number }, z = 5): Layer {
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

function vfxLayer(
  id: string,
  kind: 'stardust' | 'lens-flare' | 'aurora-mist',
  rect: { x: number; y: number; w: number; h: number },
  patch: Record<string, unknown> = {},
  z?: number,
): Layer {
  const layer = createVfxLayer(kind, compOf('16:9'), [], { id });
  return {
    ...layer,
    ...patch,
    id,
    z: z ?? layer.z,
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

function projectOf(layers: Layer[]): ProjectState {
  const project = createProject('LJÓMA V3 Gate 1', '16:9');
  return { ...project, layers, effects: defaultEffects(), fps: 30 };
}

const FULL = { x: 0, y: 0, w: 1, h: 1 };

function cellGrid(count: number, columns: number, top = 0.03, bottom = 0.09, gap = 0.016) {
  const rows = Math.ceil(count / columns);
  const cellW = (1 - gap * (columns + 1)) / columns;
  const cellH = (1 - top - bottom - gap * (rows - 1)) / rows;
  return Array.from({ length: count }, (_, index) => ({
    x: gap + (index % columns) * (cellW + gap),
    y: top + Math.floor(index / columns) * (cellH + gap),
    w: cellW,
    h: cellH,
  }));
}

/** The four V3 reference designs, one per colour rendering mode. */
function colourModeScene(): { project: ProjectState; primary: VisualizerConfig } {
  const presets = creativePresets();
  const cells = cellGrid(presets.length, 2);
  const layers: Layer[] = [gradientBackground('#101531', '#04050c')];
  // One frame feeds every cell, so the analyser map is shared: a slightly
  // hotter sensitivity keeps the quiet passages of the real track from
  // flattening every look into the same thin line.
  const analyser = { sensitivity: 1.05 };
  presets.forEach((preset, index) => {
    const cell = cells[index];
    layers.push(
      vizLayer(
        `viz-${preset.id}`,
        preset.name,
        { ...preset.config, ...analyser, barCount: preset.config.barCount ?? 96 } as VisualizerConfig,
        cell,
        10 + index,
      ),
    );
    layers.push(labelLayer(`${preset.name} · ${COLOR_RENDER_LABELS[COLOR_RENDER_IDS[index]]}`, cell.x, cell.y + cell.h + 0.028, cell.w, 24));
  });
  // A base look in the middle so the comparison reads as "same music, four
  // colour systems" instead of four unrelated shapes.
  return { project: projectOf(layers), primary: { ...DEFAULT_VISUALIZER, ...presets[0].config, ...analyser } as VisualizerConfig };
}

/** VFX Phase 1: three effects on their own, then all three stacked. */
function vfxScene(): { project: ProjectState; primary: VisualizerConfig } {
  const cells = cellGrid(4, 2);
  const layers: Layer[] = [gradientBackground('#0d1226', '#03040a')];
  const baseConfig = {
    ...DEFAULT_VISUALIZER,
    ...(v2PresetById('chroma')!.config as VisualizerConfig),
    glow: 0.18,
  };
  const kinds: Array<'stardust' | 'lens-flare' | 'aurora-mist'> = ['stardust', 'lens-flare', 'aurora-mist'];
  kinds.forEach((kind, index) => {
    const cell = cells[index];
    layers.push(vizLayer(`viz-${kind}`, kind, baseConfig, { x: cell.x + cell.w * 0.08, y: cell.y + cell.h * 0.08, w: cell.w * 0.84, h: cell.h * 0.84 }, 10));
    layers.push(vfxLayer(`vfx-${kind}`, kind, cell, {}, 20));
    layers.push(labelLayer(VFX_KIND_LABELS[kind], cell.x, cell.y + cell.h + 0.028, cell.w, 24));
  });
  // Stacked cell: ambient mist under the visualizer, stardust and flare above.
  const stack = cells[3];
  layers.push(vizLayer('viz-stack', 'stack', baseConfig, { x: stack.x + stack.w * 0.08, y: stack.y + stack.h * 0.08, w: stack.w * 0.84, h: stack.h * 0.84 }, 10));
  layers.push(vfxLayer('vfx-stack-mist', 'aurora-mist', stack, {}, 4));
  layers.push(vfxLayer('vfx-stack-dust', 'stardust', stack, {}, 20));
  layers.push(vfxLayer('vfx-stack-flare', 'lens-flare', stack, {}, 22));
  layers.push(labelLayer('All three (stacked)', stack.x, stack.y + stack.h + 0.028, stack.w, 24));
  return { project: projectOf(layers), primary: baseConfig };
}

/** The full-frame scene used for stills, parity and the hero clips. */
function heroScene(options: { photo?: boolean; video?: boolean } = {}) {
  const base = photoBackground('samples/backgrounds/aurora-sky.jpg', 0.36);
  const video = videoBackground('samples/videos/aurora-motion.mp4', 0.28);
  const background = options.video ? video : options.photo === false ? gradientBackground('#0b1024', '#03040a') : base;
  const config = { ...DEFAULT_VISUALIZER, ...(v2PresetById('chroma')!.config as VisualizerConfig), barCount: 168 };
  const layers: Layer[] = [background];
  // Ambient mist sits under the visualizer, stardust and flare above it.
  layers.push(vfxLayer('vfx-mist', 'aurora-mist', { x: 0, y: 0.06, w: 1, h: 0.9 }, {}, 4));
  layers.push(vizLayer('viz-main', 'CHROMA', config, { x: 0.16, y: 0.2, w: 0.68, h: 0.56 }, 5));
  layers.push(vfxLayer('vfx-dust', 'stardust', FULL, {}, 20));
  layers.push(vfxLayer('vfx-flare', 'lens-flare', { x: 0.55, y: 0.02, w: 0.6, h: 0.7 }, { direction: 28, scale: 0.9 }, 22));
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
  videoFrames?: CanvasImageSource[];
  onFrame?: (index: number, ms: number) => void;
}

function drawSceneFrames(project: ProjectState, options: RenderOptions, onRgba: (rgba: Buffer, index: number) => Promise<void> | void) {
  const width = options.width ?? W;
  const height = options.height ?? H;
  const surface = makeSurface(width, height);
  const comp = compOf('16:9');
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
      const frame = previous ? smoothFrame(previous, built, 0) : built;
      previous = frame;
      renderFrame(surface.ctx, {
        project,
        time,
        duration: total,
        visualizer: frame,
        lyrics: null,
        tokens: { title: 'LJÓMA', artist: 'Gate 1', album: '', index: '1', total: '1', time: '0:00', playlist: '' },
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

function encodeVideo(file: string, width: number, height: number, fps: number, frames: (write: (buffer: Buffer) => Promise<void>) => Promise<void>, audioPath?: string): Promise<void> {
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

// ── background video frames ────────────────────────────────────────────────

function extractVideoFrames(dir: string, seconds: number, fps: number): CanvasImageSource[] {
  ensure(dir);
  const out = join(dir, '%04d.png');
  const child = spawn(FFMPEG, ['-v', 'error', '-i', MOTION_VIDEO, '-t', String(seconds), '-vf', `fps=${fps},scale=${W}:${H}`, '-y', out], {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  const end = 30_000;
  const started = Date.now();
  while (Date.now() - started < end) {
    // synchronous wait: the frames are needed before the render starts
    const list = readdirSync(dir).filter((name) => name.endsWith('.png'));
    if (list.length >= Math.floor(seconds * fps)) break;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
  }
  child.kill();
  const files = readdirSync(dir)
    .filter((name) => name.endsWith('.png'))
    .sort();
  return files.map((name) => {
    const image = new Image();
    image.src = readFileSync(join(dir, name));
    return image as unknown as CanvasImageSource;
  });
}

// ── modes ──────────────────────────────────────────────────────────────────

async function modeVideo(out: string): Promise<void> {
  registerFonts(['/workspace/.tools/fonts', '/usr/share/fonts']);
  installGrainSurface();
  const dir = ensure(join(out, 'video'));
  const music = await decodeAudio(MUSIC, 24);
  const report: Array<Record<string, unknown>> = [];

  // 1. Four colour rendering modes, same music.
  {
    const { project, primary } = colourModeScene();
    const file = join(dir, '01-color-modes-4way.mp4');
    const result = await renderClip(file, project, { audio: music, seconds: 8, fps: 30, primary }, MUSIC);
    report.push({ file, ...result, note: 'CHROMA / SPECTRA / PULSE / IRIS — real audio' });
    console.log(`video → ${file} (${result.frames} frames)`);
  }

  // 2. VFX Phase 1: three effects individually and stacked.
  {
    const { project, primary } = vfxScene();
    const file = join(dir, '02-vfx-3way-and-stacked.mp4');
    const result = await renderClip(file, project, { audio: music, seconds: 8, fps: 30, primary }, MUSIC);
    report.push({ file, ...result, note: 'Stardust / Lens Flare / Aurora Mist / stacked' });
    console.log(`video → ${file} (${result.frames} frames)`);
  }

  // 3. Stacked VFX over a still background photo.
  {
    const { project, primary } = heroScene({ video: false });
    const file = join(dir, '03-vfx-over-background-image.mp4');
    registerImage('samples/backgrounds/aurora-sky.jpg', (() => {
      const image = new Image();
      image.src = readFileSync(PHOTO);
      return image as unknown as CanvasImageSource;
    })());
    const result = await renderClip(file, project, { audio: music, seconds: 7, fps: 30, primary }, MUSIC);
    report.push({ file, ...result, note: 'stacked VFX over a still background image' });
    console.log(`video → ${file} (${result.frames} frames)`);
  }

  // 4. Stacked VFX over a moving background video.
  {
    const { project, primary } = heroScene({ video: true });
    const frames = extractVideoFrames(join(out, 'work/frames'), 9, 30);
    const file = join(dir, '04-vfx-over-background-video.mp4');
    const result = await renderClip(file, project, { audio: music, seconds: 7, fps: 30, primary, videoFrames: frames }, MUSIC);
    report.push({ file, ...result, note: `stacked VFX over a moving background video (${frames.length} video frames)` });
    console.log(`video → ${file} (${result.frames} frames)`);
  }

  writeFileSync(join(out, 'video', 'report.json'), JSON.stringify(report, null, 2));
}

async function modeStills(out: string): Promise<void> {
  registerFonts(['/workspace/.tools/fonts', '/usr/share/fonts']);
  installGrainSurface();
  const dir = ensure(join(out, 'stills'));
  const audio = await decodeAudio(REAL_AUDIO, 12);
  const time = 4.2;
  const files: string[] = [];

  // Four colour modes, full frame, one still each.
  for (const preset of creativePresets()) {
    const config = { ...DEFAULT_VISUALIZER, ...preset.config, smoothing: 0 } as VisualizerConfig;
    const project = projectOf([
      gradientBackground('#101531', '#04050c'),
      vizLayer('viz', preset.name, config, { x: 0.12, y: 0.16, w: 0.76, h: 0.6 }, 5),
      labelLayer(`${preset.name} · ${COLOR_RENDER_LABELS[config.colorRender as keyof typeof COLOR_RENDER_LABELS]}`, 0.2, 0.84, 0.6, 30),
    ]);
    const file = join(dir, `color-${preset.id}.png`);
    await renderStill(project, config, audio, time, file);
    files.push(file);
  }

  // VFX individually and stacked, over the hero background.
  registerImage('samples/backgrounds/aurora-sky.jpg', (() => {
    const image = new Image();
    image.src = readFileSync(PHOTO);
    return image as unknown as CanvasImageSource;
  })());
  const vfxFiles: string[] = [];
  for (const kind of ['stardust', 'lens-flare', 'aurora-mist'] as const) {
    const config = { ...DEFAULT_VISUALIZER, ...(v2PresetById('chroma')!.config as VisualizerConfig), smoothing: 0 };
    const project = projectOf([
      photoBackground('samples/backgrounds/aurora-sky.jpg', 0.4),
      vizLayer('viz', 'CHROMA', config, { x: 0.2, y: 0.24, w: 0.6, h: 0.5 }, 5),
      vfxLayer('vfx', kind, FULL, kind === 'aurora-mist' ? { z: 4 } : { z: 20 }),
      labelLayer(VFX_KIND_LABELS[kind], 0.3, 0.9, 0.4, 28),
    ]);
    const file = join(dir, `vfx-${kind}.png`);
    await renderStill(project, config, audio, time, file);
    vfxFiles.push(file);
  }
  {
    const { project, primary } = heroScene();
    const file = join(dir, 'vfx-stacked.png');
    await renderStill(project, primary, audio, time, file);
    vfxFiles.push(file);
  }

  writeFileSync(join(out, 'stills', 'files.json'), JSON.stringify({ color: files, vfx: vfxFiles }, null, 2));
  console.log(`stills → ${dir}`);
}

function renderStill(project: ProjectState, config: VisualizerConfig, audio: Float32Array, time: number, file: string): Promise<void> {
  const surface = makeSurface(W, H);
  const comp = compOf('16:9');
  surface.ctx.scale(W / comp.width, H / comp.height);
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
    tokens: { title: 'LJÓMA', artist: 'Gate 1', album: '', index: '1', total: '1', time: '0:00', playlist: '' },
    artwork: null,
    background: null,
    backgroundVideo: null,
    analysis: analysisFromFrame(frame, time, time / 12),
    showPlaceholders: false,
  });
  surface.save(file);
  return Promise.resolve();
}

async function modePerf(out: string): Promise<void> {
  registerFonts(['/workspace/.tools/fonts', '/usr/share/fonts']);
  installGrainSurface();
  const dir = ensure(join(out, 'perf'));
  const audio = await decodeAudio(REAL_AUDIO, 12);
  const cases: Array<{ name: string; project: ProjectState; primary: VisualizerConfig }> = [
    { name: 'color-4way', ...colourModeScene() },
    { name: 'vfx-stacked', ...heroScene() },
  ];
  const report: Record<string, unknown> = { frames: 60, width: W, height: H };
  globalThis.gc?.();
  // A single visualizer as well as the 4-up sheet, so the numbers can be read
  // as "one visualizer" and "four in one frame" rather than only the worst case.
  const singlePreset = creativePresets()[0];
  const singleConfig = { ...DEFAULT_VISUALIZER, ...singlePreset.config, smoothing: 0 } as VisualizerConfig;
  cases.unshift({
    name: 'chroma-single',
    project: projectOf([
      gradientBackground('#101531', '#04050c'),
      vizLayer('viz', 'CHROMA', singleConfig, { x: 0.12, y: 0.16, w: 0.76, h: 0.6 }, 5),
    ]),
    primary: singleConfig,
  });
  for (const item of cases) {
    const times: number[] = [];
    const { count, run } = drawSceneFrames(item.project, { audio, seconds: 60 / 30, fps: 30, primary: item.primary }, async () => undefined);
    await run();
    // A second, longer run with the timer on, so first-frame cost is excluded.
    const timed = drawSceneFrames(item.project, { audio, seconds: 4, fps: 30, primary: item.primary, onFrame: (_i, ms) => times.push(ms) }, async () => undefined);
    await timed.run();
    const mean = times.reduce((sum, value) => sum + value, 0) / Math.max(1, times.length);
    const p95 = times.slice().sort((a, b) => a - b)[Math.floor(times.length * 0.95)] ?? mean;
    report[item.name] = {
      frames: count,
      meanFrameMs: Number(mean.toFixed(2)),
      p95FrameMs: Number(p95.toFixed(2)),
      impliedFps: Number((1000 / mean).toFixed(1)),
    };
    console.log(`perf ${item.name}: ${mean.toFixed(1)} ms/frame (${(1000 / mean).toFixed(1)} fps)`);
  }

  // Long-run memory: 300 frames of the heaviest scene, heap sampled every 50,
  // so a renderer that keeps every frame would show up as a rising line.
  const heap: Array<{ frame: number; heapUsed: number }> = [];
  const long = heroScene();
  const longRun = drawSceneFrames(long.project, { audio, seconds: 10, fps: 30, primary: long.primary }, async () => undefined);
  let frameIndex = 0;
  const heapRun = drawSceneFrames(
    long.project,
    { audio, seconds: 10, fps: 30, primary: long.primary, onFrame: () => {
        if (frameIndex % 50 === 0) heap.push({ frame: frameIndex, heapUsed: process.memoryUsage().heapUsed });
        frameIndex += 1;
      } },
    async () => undefined,
  );
  globalThis.gc?.();
  await longRun.run();
  await heapRun.run();
  const first = heap[0]?.heapUsed ?? 0;
  const last = heap[heap.length - 1]?.heapUsed ?? 0;
  report.memory = { frames: frameIndex, samples: heap, growthBytes: last - first };
  console.log(`perf memory: ${frameIndex} frames, heap ${(first / 1048576).toFixed(1)} → ${(last / 1048576).toFixed(1)} MB`);
  writeFileSync(join(dir, 'perf.json'), JSON.stringify(report, null, 2));
}

// ── entry ──────────────────────────────────────────────────────────────────

/**
 * The offline half of the parity check: renders the very project the browser
 * opened, at the same moment, through the same `renderFrame` the Companion
 * export uses. `browser.ts --parity` then compares the two PNGs.
 */
async function modeParity(out: string): Promise<void> {
  registerFonts(['/workspace/.tools/fonts', '/usr/share/fonts']);
  installGrainSurface();
  const dir = ensure(join(out, 'parity'));
  const raw = readFileSync(join(out, 'browser', 'gate1-project.ljoma.json'), 'utf8');
  const parsed = parseProject(raw);
  if (!parsed.project) throw new Error('parity project did not parse');
  const project = parsed.project;
  const visualizer = project.layers.find((layer) => layer.type === 'visualizer');
  if (!visualizer || visualizer.type !== 'visualizer') throw new Error('parity project has no visualizer');
  const audio = await decodeAudio(REAL_AUDIO, 12);
  await renderStill(project, visualizer.data, audio, 4.2, join(dir, 'export.png'));
  console.log(`parity → ${join(dir, 'export.png')}`);
}

export async function main(mode: string, out: string): Promise<void> {
  if (mode === 'parity') await modeParity(out);
  else if (mode === 'video') await modeVideo(out);
  else if (mode === 'stills') await modeStills(out);
  else if (mode === 'perf') await modePerf(out);
  else throw new Error(`unknown mode: ${mode}`);
}

export { heroScene, colourModeScene, vfxScene, projectOf, photoBackground, vizLayer, vfxLayer, FULL };
