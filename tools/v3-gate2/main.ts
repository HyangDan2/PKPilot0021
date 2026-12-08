/**
 * LJÓMA V3 Gate 2 — offline QA (stills, comparison clips, composition presets,
 * performance).
 *
 * Everything draws through the shipping render path (`analyzeMono` →
 * `buildFrame` → `smoothFrame` → `renderFrame` → `renderScene` →
 * `drawVisualizer` / `drawVfxLayer`) on the same Skia rasteriser Chromium uses
 * for the Studio canvas, so a clip and the preview of the same moment are the
 * same picture.
 *
 * The audio is a real recording (Lee Rosevere — Red Danube, CC), decoded with
 * FFmpeg, so the effects react to actual spectral movement.
 */

import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Canvas, Image } from 'skia-canvas';
import { analyzeMono } from '../../src/core/visualizer/fft';
import { buildFrame, smoothFrame, type VisualizerFrame } from '../../src/core/visualizer/frame';
import { analysisFromFrame } from '../../src/core/audio/analysis';
import { renderFrame } from '../../src/core/render/frame';
import { registerImage } from '../../src/core/render/scene';
import { createProject, parseProject, type ProjectState } from '../../src/core/project/types';
import {
  DEFAULT_TEXT,
  DEFAULT_VISUALIZER,
  compOf,
  createDefaultLayers,
  createVisualizerLayer,
  createVfxLayer,
  defaultEffects,
} from '../../src/core/scene/defaults';
import type { Layer, VisualizerConfig, VfxKind } from '../../src/core/scene/types';
import { applyCompositionToProject, COMPOSITION_PRESETS } from '../../src/core/scene/composition';
import { v2PresetById } from '../../src/core/visualizer/v2/types';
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

const PHASE2: VfxKind[] = ['shockwave', 'light-streak', 'prism-light'];
const PHASE1: VfxKind[] = ['stardust', 'lens-flare', 'aurora-mist'];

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

function vizLayer(
  id: string,
  name: string,
  config: VisualizerConfig,
  rect: { x: number; y: number; w: number; h: number },
  z = 5,
): Layer {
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
  kind: VfxKind,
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

function projectOf(layers: Layer[], name = 'LJÓMA V3 Gate 2'): ProjectState {
  const project = createProject(name, '16:9');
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

/** The Gate 1 reference visualizer, used as the bed under Phase 2 effects. */
function bedConfig(): VisualizerConfig {
  return { ...DEFAULT_VISUALIZER, ...(v2PresetById('chroma')!.config as VisualizerConfig), smoothing: 0 } as VisualizerConfig;
}

/** Phase 2: Shockwave, Light Streak, Prism Light alone, then the three stacked. */
function phase2Scene(): { project: ProjectState; primary: VisualizerConfig } {
  const cells = cellGrid(4, 2);
  const layers: Layer[] = [gradientBackground('#0d1226', '#03040a')];
  const config = { ...bedConfig(), glow: 0.16 };
  PHASE2.forEach((kind, index) => {
    const cell = cells[index];
    layers.push(vizLayer(`viz-${kind}`, kind, config, { x: cell.x + cell.w * 0.08, y: cell.y + cell.h * 0.08, w: cell.w * 0.84, h: cell.h * 0.84 }, 10));
    layers.push(vfxLayer(`vfx-${kind}`, kind, cell, {}, 20));
    layers.push(labelLayer(VFX_KIND_LABELS[kind], cell.x, cell.y + cell.h + 0.028, cell.w, 24));
  });
  const stack = cells[3];
  layers.push(vizLayer('viz-stack', 'stack', config, { x: stack.x + stack.w * 0.08, y: stack.y + stack.h * 0.08, w: stack.w * 0.84, h: stack.h * 0.84 }, 10));
  layers.push(vfxLayer('vfx-stack-prism', 'prism-light', stack, {}, 4));
  layers.push(vfxLayer('vfx-stack-streak', 'light-streak', stack, {}, 20));
  layers.push(vfxLayer('vfx-stack-wave', 'shockwave', stack, {}, 21));
  layers.push(labelLayer('Phase 2 · all three stacked', stack.x, stack.y + stack.h + 0.028, stack.w, 22));
  return { project: projectOf(layers), primary: config };
}

/** The hero scene: the six effects stacked over a still background photo. */
function heroScene(options: { photo?: boolean; video?: boolean } = {}) {
  const background = options.video
    ? videoBackground('samples/videos/aurora-motion.mp4', 0.28)
    : options.photo === false
      ? gradientBackground('#0b1024', '#03040a')
      : photoBackground('samples/backgrounds/aurora-sky.jpg', 0.36);
  const config = { ...bedConfig(), barCount: 168 };
  const layers: Layer[] = [background];
  // Ambient mist under the visualizer; the light effects above it.
  layers.push(vfxLayer('vfx-mist', 'aurora-mist', { x: 0, y: 0.06, w: 1, h: 0.9 }, {}, 4));
  layers.push(vfxLayer('vfx-prism', 'prism-light', FULL, { direction: 204, opacity: 0.7 }, 3));
  layers.push(vizLayer('viz-main', 'CHROMA', config, { x: 0.16, y: 0.2, w: 0.68, h: 0.56 }, 5));
  // Six at full strength bury the visualizer, so each layer gives a little:
  // the frame has to read as the six working together, not as a pile.
  layers.push(vfxLayer('vfx-streak', 'light-streak', FULL, { direction: 292, opacity: 0.66 }, 19));
  layers.push(vfxLayer('vfx-dust', 'stardust', FULL, { opacity: 0.85 }, 20));
  layers.push(vfxLayer('vfx-wave', 'shockwave', FULL, { opacity: 0.7 }, 21));
  layers.push(vfxLayer('vfx-flare', 'lens-flare', { x: 0.55, y: 0.02, w: 0.6, h: 0.7 }, { direction: 28, scale: 0.9, opacity: 0.8 }, 22));
  return { project: projectOf(layers), primary: config };
}

/** A composition applied to the standard project, as the Studio would. */
function compositionScene(id: string) {
  const preset = COMPOSITION_PRESETS.find((item) => item.id === id)!;
  const defaults = createDefaultLayers('16:9');
  const base = projectOf([
    photoBackground('samples/backgrounds/aurora-sky.jpg', 0.4),
    // No album-artwork layer: its empty-state plate would sit in the middle of
    // every composition still. Lyrics stay (an empty track draws nothing).
    ...defaults.filter((layer) => layer.type !== 'background-image' && layer.type !== 'album-artwork'),
  ]);
  const applied = applyCompositionToProject(base, preset);
  const visualizer = applied.layers.find((layer) => layer.type === 'visualizer')!;
  const primary = { ...DEFAULT_VISUALIZER, ...(visualizer.type === 'visualizer' ? visualizer.data : {}), smoothing: 0 } as VisualizerConfig;
  return { project: applied, primary, preset };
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
  /** Seconds added to the clock: a later scene of one clip starts where the
      previous one stopped, so the audio and the effects stay in step. */
  timeOffset?: number;
  onFrame?: (index: number, ms: number) => void;
}

function drawSceneFrames(
  project: ProjectState,
  options: RenderOptions,
  onRgba: (rgba: Buffer, index: number) => Promise<void> | void,
) {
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
        tokens: { title: 'LJÓMA', artist: 'Gate 2', album: '', index: '1', total: '1', time: '0:00', playlist: '' },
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

/**
 * One clip made of several scenes back to back — used for the composition
 * preset comparison, where each composition needs the whole frame to be read.
 */
async function renderSegments(
  file: string,
  segments: Array<{ project: ProjectState; primary: VisualizerConfig; seconds: number; label?: string }>,
  audio: Float32Array,
  audioFile: string,
  fps = 30,
): Promise<{ frames: number; seconds: number }> {
  let frames = 0;
  const total = segments.reduce((sum, segment) => sum + segment.seconds, 0);
  let elapsed = 0;
  await encodeVideo(
    file,
    W,
    H,
    fps,
    async (write) => {
      for (const segment of segments) {
        // Shift the clock with the segment so each composition plays the next
        // part of the same real track instead of replaying its first bars.
        const pass = drawSceneFrames(
          segment.project,
          { audio, seconds: segment.seconds, fps, primary: segment.primary, timeOffset: elapsed },
          async (rgba) => {
            frames += 1;
            await write(rgba);
          },
        );
        await pass.run();
        elapsed += segment.seconds;
      }
    },
    audioFile,
  );
  return { frames, seconds: total };
}

// ── modes ──────────────────────────────────────────────────────────────────

async function modeVideo(out: string): Promise<void> {
  registerFonts(['/workspace/.tools/fonts', '/usr/share/fonts']);
  installGrainSurface();
  const dir = ensure(join(out, 'video'));
  const music = await decodeAudio(MUSIC, 30);
  const report: Array<Record<string, unknown>> = [];

  // 1. Phase 2: three effects individually and stacked.
  {
    const { project, primary } = phase2Scene();
    const file = join(dir, '01-phase2-3way-and-stacked.mp4');
    const result = await renderClip(file, project, { audio: music, seconds: 8, fps: 30, primary }, MUSIC);
    report.push({ file, ...result, note: 'Shockwave / Light Streak / Prism Light / stacked — real audio' });
    console.log(`video → ${file} (${result.frames} frames)`);
  }

  // 2. All six effects stacked over a still background photo.
  {
    const { project, primary } = heroScene();
    registerImage('samples/backgrounds/aurora-sky.jpg', (() => {
      const image = new Image();
      image.src = readFileSync(PHOTO);
      return image as unknown as CanvasImageSource;
    })());
    const file = join(dir, '02-six-effects-over-hero.mp4');
    const result = await renderClip(file, project, { audio: music, seconds: 8, fps: 30, primary }, MUSIC);
    report.push({ file, ...result, note: 'Phase 1 + Phase 2 (six effects) over a still background photo' });
    console.log(`video → ${file} (${result.frames} frames)`);
  }

  // 3. Composition presets, one after another, each labelled at the top.
  {
    const segments = COMPOSITION_PRESETS.map((preset, index) => {
      const { project, primary } = compositionScene(preset.id);
      const labelled: ProjectState = {
        ...project,
        layers: [
          ...project.layers,
          labelLayer(`${String(index + 1).padStart(2, '0')} · ${preset.name}`, 0.18, 0.055, 0.64, 34),
        ],
      };
      return { project: labelled, primary, seconds: 2.4 };
    });
    registerImage('samples/backgrounds/aurora-sky.jpg', (() => {
      const image = new Image();
      image.src = readFileSync(PHOTO);
      return image as unknown as CanvasImageSource;
    })());
    const file = join(dir, '03-composition-presets.mp4');
    const result = await renderSegments(file, segments, music, MUSIC);
    report.push({ file, ...result, note: 'six Composition Presets, 2.4 s each, same real track' });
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
  registerImage('samples/backgrounds/aurora-sky.jpg', (() => {
    const image = new Image();
    image.src = readFileSync(PHOTO);
    return image as unknown as CanvasImageSource;
  })());

  const files: string[] = [];
  // Every effect alone, over the same background and bed.
  for (const kind of [...PHASE1, ...PHASE2] as VfxKind[]) {
    const config = { ...bedConfig() };
    const project = projectOf([
      // A dark gradient, not the photo: each effect has to be judgeable on its
      // own, without a bright aurora behind it doing half of the work.
      gradientBackground('#0b1024', '#03040a'),
      vizLayer('viz', 'CHROMA', config, { x: 0.2, y: 0.24, w: 0.6, h: 0.5 }, 5),
      vfxLayer('vfx', kind, FULL, kind === 'aurora-mist' || kind === 'prism-light' ? { z: 4 } : { z: 20 }),
      labelLayer(VFX_KIND_LABELS[kind], 0.3, 0.9, 0.4, 28),
    ]);
    const file = join(dir, `vfx-${kind}.png`);
    await renderStill(project, config, audio, time, file);
    files.push(file);
  }

  // Six stacked.
  {
    const { project, primary } = heroScene();
    const file = join(dir, 'vfx-six-stacked.png');
    await renderStill(project, primary, audio, time, file);
    files.push(file);
  }

  // Each composition.
  const compositions: string[] = [];
  for (const preset of COMPOSITION_PRESETS) {
    const { project, primary } = compositionScene(preset.id);
    const file = join(dir, `composition-${preset.id}.png`);
    await renderStill(project, primary, audio, time, file);
    compositions.push(file);
  }

  // The two Gate 1 revisions, side by side with the Gate 1 stills.
  const revisions: string[] = [];
  {
    const config = { ...bedConfig() };
    const flare = projectOf([
      gradientBackground('#101531', '#04050c'),
      vizLayer('viz', 'CHROMA', config, { x: 0.16, y: 0.2, w: 0.68, h: 0.56 }, 5),
      // The default placement a new Lens Flare layer now takes.
      { ...vfxLayer('vfx', 'lens-flare', FULL, {}, 22), transform: createVfxLayer('lens-flare', compOf('16:9')).transform },
      labelLayer('Lens Flare · new core & default placement', 0.2, 0.9, 0.6, 24),
    ]);
    const file = join(dir, 'revision-lens-flare.png');
    await renderStill(flare, config, audio, time, file);
    revisions.push(file);

    const mist = projectOf([
      gradientBackground('#0a0d1c', '#03040a'),
      vfxLayer('vfx', 'aurora-mist', FULL, { intensity: 1.05, density: 0.8, z: 4 }),
      vizLayer('viz', 'CHROMA', { ...config, opacity: 1 }, { x: 0.22, y: 0.26, w: 0.56, h: 0.46 }, 5),
      labelLayer('Aurora Mist · soft fog (no ribbon edge)', 0.2, 0.9, 0.6, 24),
    ]);
    const file2 = join(dir, 'revision-aurora-mist.png');
    await renderStill(mist, config, audio, time, file2);
    revisions.push(file2);
  }

  writeFileSync(join(out, 'stills', 'files.json'), JSON.stringify({ effects: files, compositions, revisions }, null, 2));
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
    tokens: { title: 'LJÓMA', artist: 'Gate 2', album: '', index: '1', total: '1', time: '0:00', playlist: '' },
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
  const report: Record<string, unknown> = { frames: 60, width: W, height: H };

  const cases: Array<{ name: string; project: ProjectState; primary: VisualizerConfig }> = [];
  for (const kind of PHASE2) {
    const config = { ...bedConfig() };
    cases.push({
      name: `phase2-${kind}`,
      project: projectOf([
        gradientBackground('#0d1226', '#03040a'),
        vizLayer('viz', 'CHROMA', config, { x: 0.16, y: 0.2, w: 0.68, h: 0.56 }, 5),
        vfxLayer('vfx', kind, FULL, {}, 20),
      ]),
      primary: config,
    });
  }
  cases.push({ name: 'phase1-aurora-mist', project: projectOf([
    gradientBackground('#0a0d1c', '#03040a'),
    vfxLayer('vfx', 'aurora-mist', FULL, {}, 4),
    vizLayer('viz', 'CHROMA', bedConfig(), { x: 0.16, y: 0.2, w: 0.68, h: 0.56 }, 5),
  ]), primary: { ...bedConfig() } });
  cases.push({ name: 'six-stacked', ...heroScene() });
  cases.push({ name: 'composition-total-spectrum', ...(() => {
    const { project, primary } = compositionScene('total-spectrum');
    return { project, primary };
  })() });

  for (const item of cases) {
    // Warm-up pass, then a timed run so the first frame's cost is excluded.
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

  // Long-run memory over the heaviest scene.
  const heap: Array<{ frame: number; heapUsed: number }> = [];
  const long = heroScene();
  let frameIndex = 0;
  globalThis.gc?.();
  const longRun = drawSceneFrames(
    long.project,
    {
      audio,
      seconds: 10,
      fps: 30,
      primary: long.primary,
      onFrame: () => {
        if (frameIndex % 50 === 0) heap.push({ frame: frameIndex, heapUsed: process.memoryUsage().heapUsed });
        frameIndex += 1;
      },
    },
    async () => undefined,
  );
  await longRun.run();
  const first = heap[0]?.heapUsed ?? 0;
  const last = heap[heap.length - 1]?.heapUsed ?? 0;
  report.memory = { frames: frameIndex, samples: heap, growthBytes: last - first };
  console.log(`perf memory: ${frameIndex} frames, heap ${(first / 1048576).toFixed(1)} → ${(last / 1048576).toFixed(1)} MB`);
  writeFileSync(join(dir, 'perf.json'), JSON.stringify(report, null, 2));
}

/**
 * The offline half of the parity check: renders the very project the browser
 * opened, at the same moment, through the same `renderFrame` the Companion
 * export uses. `browser.ts --parity` then compares the two PNGs.
 */
async function modeParity(out: string): Promise<void> {
  registerFonts(['/workspace/.tools/fonts', '/usr/share/fonts']);
  installGrainSurface();
  const dir = ensure(join(out, 'parity'));
  const raw = readFileSync(join(out, 'browser', 'gate2-project.ljoma.json'), 'utf8');
  const parsed = parseProject(raw);
  if (!parsed.project) throw new Error('parity project did not parse');
  const project = parsed.project;
  const visualizer = project.layers.find((layer) => layer.type === 'visualizer');
  if (!visualizer || visualizer.type !== 'visualizer') throw new Error('parity project has no visualizer');
  registerImage('samples/backgrounds/aurora-sky.jpg', (() => {
    const image = new Image();
    image.src = readFileSync(PHOTO);
    return image as unknown as CanvasImageSource;
  })());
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

export { heroScene, phase2Scene, compositionScene, projectOf, photoBackground, vizLayer, vfxLayer, FULL, MOTION_VIDEO, W, H };
