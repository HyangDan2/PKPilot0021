/**
 * Cover Layout — real-render QA.
 *
 * Every picture here comes out of the shipping path:
 * `renderFrame` → `renderScene` (background presentation → album-art frame →
 * typography) on the Skia surface the companion renders MP4 frames with. The
 * projects are ordinary `ProjectState` objects, so what is drawn is exactly what
 * the Studio preview and the export draw for the same project.
 *
 * Outputs (paths are printed as a JSON report):
 *   <out>/01-presets/*.png          the four layouts at 1920×1080
 *   <out>/03-background-modes/      the six modes, one sheet + cells
 *   <out>/04-album-frames/          the six frames, one sheet + cells
 *   <out>/05-typography/            Title/Subtitle/Meta hierarchy sheet
 *   <out>/samples/                  static ×2, video ×1, artwork ×2, type ×2
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Canvas, FontLibrary, Image } from 'skia-canvas';
import { renderFrame } from '../../src/core/render/frame';
import { registerImage } from '../../src/core/render/scene';
import { setTileCanvasFactory } from '../../src/core/render/effects';
import { clearBackdropCaches } from '../../src/core/render/backdrop';
import { createProject, type ProjectState } from '../../src/core/project/types';
import { compOf, createBackgroundVideoLayer } from '../../src/core/scene/defaults';
import type { TrackClip } from '../../src/core/audio/types';
import { buildTimeline } from '../../src/core/audio/timeline';
import { tokensAt } from '../../src/core/render/tokens';
import type { VisualizerFrame } from '../../src/core/visualizer/frame';
import type { AudioAnalysis } from '../../src/core/audio/analysis';
import { applyCoverPreset as applyPresetToProject, applyCoverState, readCoverState } from '../../src/core/cover/apply';
import {
  backdropModePatch,
  type CoverBackgroundMode,
  type CoverFrameStyle,
  type CoverPresetId,
} from '../../src/core/cover/types';

const W = 1920;
const H = 1080;

// ── assets ─────────────────────────────────────────────────────────────────

export interface CoverAssets {
  backgroundA: string;
  backgroundB: string;
  videoFrame: string;
  coverA: string;
  coverB: string;
}

let fontsReady = false;

/**
 * Gives the shared render path the same offscreen surface the companion
 * installs (`installGrainSurface`), so the half-resolution backdrop pass runs
 * here exactly as it does in the browser and in the MP4 render.
 */
function installSkiaSurface() {
  clearBackdropCaches();
  setTileCanvasFactory((width, height) => {
    const canvas = new Canvas(width, height);
    return canvas as unknown as { width: number; height: number; getContext(type: '2d'): CanvasRenderingContext2D | null };
  });
}

function useFonts(fontDir: string) {
  if (fontsReady) return;
  const files = [
    'Pretendard-Bold.otf',
    'Pretendard-SemiBold.otf',
    'Pretendard-Medium.otf',
    'Pretendard-Regular.otf',
  ].map((name) => join(fontDir, name));
  for (const family of ['Pretendard', 'system-ui', 'sans-serif']) {
    try {
      FontLibrary.use(family, files);
    } catch {
      /* a missing font must not stop the render */
    }
  }
  fontsReady = true;
}

/** skia-canvas takes a Buffer for `src`, so a file path is read once here. */
function load(path: string): Image {
  const image = new Image();
  image.src = readFileSync(path);
  return image;
}

// ── a deterministic scene ──────────────────────────────────────────────────

interface ProjectOptions {
  preset: CoverPresetId;
  background: 'image' | 'video';
  backgroundUrl: string;
  /** Tokens shown in the frame. */
  track?: Partial<TrackClip>;
  /** Album cover source; null renders the editor placeholder. */
  cover?: 'A' | 'B' | null;
  /** Hide the visualizer for typography-only cells. */
  visualizer?: boolean;
}

function clip(patch: Partial<TrackClip> = {}): TrackClip {
  return {
    id: 'clip-1',
    fileName: 'golden-hour.mp3',
    title: 'Golden Hour',
    artist: 'HD2Lab',
    album: 'Night Drive',
    trackNo: 3,
    year: '2026',
    codec: 'mp3',
    container: 'MPEG',
    duration: 24,
    sampleRate: 44100,
    channels: 2,
    bitrate: 320000,
    trimStart: 0,
    trimEnd: 24,
    volume: 1,
    fadeIn: 0,
    fadeOut: 0,
    crossfade: 0,
    lyrics: null,
    missing: false,
    ...patch,
  };
}

function projectFor(options: ProjectOptions): ProjectState {
  const base = createProject('Night Drive — Playlist Cover', '16:9');
  const comp = compOf('16:9');
  let project: ProjectState = {
    ...base,
    tracks: [clip(options.track)],
    layers: base.layers.map((layer) => {
      if (layer.type === 'background-image' || layer.type === 'background-video') {
        const wanted = options.background === 'video' ? 'background-video' : 'background-image';
        return { ...layer, visible: layer.type === wanted };
      }
      if (layer.type === 'lyrics') return { ...layer, visible: false };
      if (layer.type === 'visualizer') return { ...layer, visible: options.visualizer !== false };
      return layer;
    }),
  };
  if (options.background === 'video') {
    // A fresh project has no video layer; the sample adds one, exactly as the
    // Studio's "배경 영상" picker does.
    const existing = project.layers.find((layer) => layer.type === 'background-video');
    const videoLayer = existing && existing.type === 'background-video'
      ? { ...existing, visible: true, data: { ...existing.data, videoUrl: options.backgroundUrl, fileName: 'ocean-sunset.mp4' } }
      : {
          ...createBackgroundVideoLayer(comp),
          visible: true,
          data: { ...createBackgroundVideoLayer(comp).data, videoUrl: options.backgroundUrl, fileName: 'ocean-sunset.mp4' },
        };
    project = {
      ...project,
      layers: [...project.layers.filter((layer) => layer.type !== 'background-video'), videoLayer],
    };
  } else {
    project = {
      ...project,
      layers: project.layers.map((layer) =>
        layer.type === 'background-image'
          ? { ...layer, visible: true, data: { ...layer.data, kind: 'image' as const, imageUrl: options.backgroundUrl } }
          : layer,
      ),
    };
  }
  void comp;
  return applyPresetToProject(project, options.preset);
}

function syntheticFrame(time: number, progress: number): VisualizerFrame {
  const bars = new Float32Array(72);
  for (let index = 0; index < bars.length; index += 1) {
    const falloff = 1 - index / 110;
    const pulse = 0.52 + 0.48 * Math.abs(Math.sin(index * 0.27 + time * 0.9));
    const tilt = 0.72 + 0.28 * Math.sin(index * 0.08 + 1.2);
    bars[index] = Math.min(1, 0.14 + 0.78 * pulse * falloff * tilt);
  }
  const wave = new Float32Array(160);
  for (let index = 0; index < wave.length; index += 1) {
    wave[index] = Math.sin((index / wave.length) * Math.PI * 6 + time * 1.4) * 0.32;
  }
  return { bars, wave, level: 0.58, bass: 0.71, mid: 0.52, treble: 0.4, peak: 0.82, progress, time };
}

function syntheticAnalysis(time: number, progress: number): AudioAnalysis {
  return {
    time,
    rms: 0.34,
    energy: 0.58,
    bass: 0.71,
    mid: 0.52,
    treble: 0.4,
    bassPulse: 0.62,
    beat: 0.2,
    bands: [0.7, 0.63, 0.55, 0.48, 0.42, 0.36, 0.3, 0.24],
    progress,
  };
}

interface RenderOptions {
  cover?: Image | null;
  video?: Image | null;
  time?: number;
  width?: number;
  height?: number;
}

function renderStill(project: ProjectState, options: RenderOptions = {}): Canvas {
  const width = options.width ?? W;
  const height = options.height ?? H;
  const time = options.time ?? 6.4;
  const timeline = buildTimeline(project.tracks);
  const progress = timeline.total > 0 ? time / timeline.total : 0;
  const canvas = new Canvas(width, height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  const scale = width / compOf(project.aspect).width;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  renderFrame(ctx, {
    project,
    time,
    duration: timeline.total,
    visualizer: syntheticFrame(time, progress),
    lyrics: null,
    tokens: tokensAt(project, timeline, time),
    artwork: (options.cover ?? null) as unknown as CanvasImageSource | null,
    background: null,
    backgroundVideo: (options.video ?? null) as unknown as CanvasImageSource | null,
    analysis: syntheticAnalysis(time, progress),
    showPlaceholders: false,
  });
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return canvas;
}

// ── sheets ─────────────────────────────────────────────────────────────────

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, color = '#dfe4ff', weight = 600) {
  ctx.save();
  ctx.font = `${weight} ${size}px Pretendard, sans-serif`;
  ctx.fillStyle = color;
  ctx.textBaseline = 'top';
  ctx.fillText(text, x, y);
  ctx.restore();
}

function sheet(cells: Array<{ canvas: Canvas; label: string }>, columns: number, cellWidth = 640): Canvas {
  const gap = 22;
  const pad = 34;
  const titleH = 62;
  const cellHeight = Math.round((cellWidth * 9) / 16);
  const labelH = 34;
  const rows = Math.ceil(cells.length / columns);
  const width = pad * 2 + columns * cellWidth + (columns - 1) * gap;
  const height = pad * 2 + titleH + rows * (cellHeight + labelH) + (rows - 1) * gap;
  const canvas = new Canvas(width, height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = '#0a0d18';
  ctx.fillRect(0, 0, width, height);
  cells.forEach((cell, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const x = pad + column * (cellWidth + gap);
    const y = pad + row * (cellHeight + labelH + gap);
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 18;
    ctx.drawImage(cell.canvas as unknown as CanvasImageSource, x, y, cellWidth, cellHeight);
    ctx.restore();
    label(ctx, cell.label, x + 2, y + cellHeight + 8, 17, '#c7cff2', 500);
  });
  return canvas;
}

function save(canvas: Canvas, path: string): void {
  writeFileSync(path, canvas.toBufferSync('png') as Buffer);
}

// ── the run ────────────────────────────────────────────────────────────────

export interface RunOptions {
  outDir: string;
  fontDir: string;
  assets: CoverAssets;
  time?: number;
}

export interface RunReport {
  presets: string[];
  backgroundModes: string[];
  backgroundSheet: string;
  frames: string[];
  frameSheet: string;
  typography: string;
  samples: Array<{ file: string; note: string }>;
}

export function run(options: RunOptions): RunReport {
  useFonts(options.fontDir);
  installSkiaSurface();
  const time = options.time ?? 6.4;
  const dirs = {
    presets: join(options.outDir, '01-presets'),
    modes: join(options.outDir, '03-background-modes'),
    frames: join(options.outDir, '04-album-frames'),
    typography: join(options.outDir, '05-typography'),
    samples: join(options.outDir, 'samples'),
  };
  for (const dir of Object.values(dirs)) mkdirSync(dir, { recursive: true });

  const pictures: Record<string, Image> = {
    backgroundA: load(options.assets.backgroundA),
    backgroundB: load(options.assets.backgroundB),
    videoFrame: load(options.assets.videoFrame),
    coverA: load(options.assets.coverA),
    coverB: load(options.assets.coverB),
  };
  registerImage('qa://background-a', pictures.backgroundA as unknown as CanvasImageSource);
  registerImage('qa://background-b', pictures.backgroundB as unknown as CanvasImageSource);

  const renderPreset = (preset: CoverPresetId, cover: Image | null, backgroundUrl = 'qa://background-a') =>
    renderStill(projectFor({ preset, background: 'image', backgroundUrl }), { cover, time });

  // ── 1. the four layouts ─────────────────────────────────────────────────
  const presetFiles: string[] = [];
  const presetCells: Array<{ canvas: Canvas; label: string }> = [];
  const presetLabels: Record<CoverPresetId, string> = {
    'cover-left': 'Cover Left — blurred backdrop, cover left, type right',
    'center-focus': 'Center Focus — dimmed picture, centred cover and text',
    'bottom-card': 'Bottom Card — blurred cover backdrop, bottom band',
    'floating-frame': 'Floating Frame — tinted blur, glow-framed cover',
  };
  for (const id of ['cover-left', 'center-focus', 'bottom-card', 'floating-frame'] as CoverPresetId[]) {
    const canvas = renderPreset(id, pictures.coverA);
    const file = join(dirs.presets, `${id}.png`);
    save(canvas, file);
    presetFiles.push(file);
    presetCells.push({ canvas, label: presetLabels[id] });
  }
  const presetSheet = join(options.outDir, '01-presets', 'presets-4up.png');
  save(sheet(presetCells, 2, 780), presetSheet);

  // ── 2. the six background modes ─────────────────────────────────────────
  const modeOrder: CoverBackgroundMode[] = ['original', 'blurred', 'dimmed', 'tinted', 'blurred-dimmed', 'blurred-cover'];
  const modeFiles: string[] = [];
  const modeCells: Array<{ canvas: Canvas; label: string }> = [];
  for (const mode of modeOrder) {
    const project = projectFor({ preset: 'center-focus', background: 'image', backgroundUrl: 'qa://background-b' });
    const state = readCoverState(project);
    const withMode = applyCoverState(project, { ...state, backdrop: { ...state.backdrop, ...backdropModePatch(mode) } });
    const canvas = renderStill(withMode, { cover: pictures.coverB, time });
    const file = join(dirs.modes, `${mode}.png`);
    save(canvas, file);
    modeFiles.push(file);
    modeCells.push({ canvas, label: mode });
  }
  const modeSheet = join(dirs.modes, 'background-modes-6up.png');
  save(sheet(modeCells, 3, 560), modeSheet);

  // ── 3. the six album-art frames ─────────────────────────────────────────
  const frameOrder: CoverFrameStyle[] = [
    'plain-square',
    'rounded-cover',
    'thin-border',
    'soft-shadow',
    'glass-frame',
    'glow-frame',
  ];
  const frameFiles: string[] = [];
  const frameCells: Array<{ canvas: Canvas; label: string }> = [];
  for (const frame of frameOrder) {
    const project = projectFor({ preset: 'floating-frame', background: 'image', backgroundUrl: 'qa://background-a' });
    const state = readCoverState(project);
    const withFrame = applyCoverState(project, { ...state, art: { ...state.art, frame } });
    const canvas = renderStill(withFrame, { cover: pictures.coverA, time });
    const file = join(dirs.frames, `${frame}.png`);
    save(canvas, file);
    frameFiles.push(file);
    frameCells.push({ canvas, label: frame });
  }
  const frameSheet = join(dirs.frames, 'album-frames-6up.png');
  save(sheet(frameCells, 3, 560), frameSheet);

  // ── 4. typography ───────────────────────────────────────────────────────
  const typoProject = projectFor({ preset: 'center-focus', background: 'image', backgroundUrl: 'qa://background-b' });
  const typoCells = [
    {
      canvas: renderStill(typographyVariant(typoProject, { size: 56 }), { cover: pictures.coverB, time }),
      label: 'Title 56 / Subtitle 27 / Meta 18 — the preset hierarchy',
    },
    {
      canvas: renderStill(typographyVariant(typoProject, { titleSize: 92, subtitleSize: 34 }), { cover: pictures.coverB, time }),
      label: 'Title 92 / Subtitle 34 — a large title still holds its line',
    },
    {
      canvas: renderStill(
        typographyVariant(typoProject, {
          track: { title: '새벽 세 시의 드라이브', artist: '하늘과 바다', album: '야간 주행' },
        }),
        { cover: pictures.coverB, time },
      ),
      label: '한글 제목 — 같은 자간·줄높이로 안정적인 위계',
    },
    {
      canvas: renderStill(typographyVariant(typoProject, { uppercase: false, spacing: 0, weight: 400 }), { cover: pictures.coverB, time }),
      label: 'Meta upright / title regular — quiet variant',
    },
  ];
  const typographyFile = join(dirs.typography, 'typography-4up.png');
  save(sheet(typoCells, 2, 700), typographyFile);

  // ── 5. the required samples ─────────────────────────────────────────────
  const samples: Array<{ file: string; note: string }> = [];
  const addSample = (name: string, canvas: Canvas, note: string) => {
    const file = join(dirs.samples, `${name}.png`);
    save(canvas, file);
    samples.push({ file, note });
  };

  addSample(
    'static-a-cover-left',
    renderStill(projectFor({ preset: 'cover-left', background: 'image', backgroundUrl: 'qa://background-a' }), { cover: pictures.coverA, time }),
    '정적 배경 1 (aurora) · Cover Left',
  );
  addSample(
    'static-b-center-focus',
    renderStill(projectFor({ preset: 'center-focus', background: 'image', backgroundUrl: 'qa://background-b' }), { cover: pictures.coverB, time }),
    '정적 배경 2 (rainy city) · Center Focus',
  );
  // A dim-only layout keeps the clip recognisable as motion; the blurred ones
  // would make a still of it look like a photograph.
  const videoProject = projectFor({ preset: 'center-focus', background: 'video', backgroundUrl: 'samples/videos/ocean-sunset.mp4' });
  addSample(
    'video-backdrop-floating',
    renderStill(videoProject, { cover: pictures.coverA, video: pictures.videoFrame, time }),
    '영상 배경 (ocean sunset, 6.4 s 프레임) · Center Focus',
  );
  addSample(
    'artwork-a-bottom-card',
    renderStill(projectFor({ preset: 'bottom-card', background: 'image', backgroundUrl: 'qa://background-b' }), { cover: pictures.coverA, time }),
    '앨범아트 A · Bottom Card',
  );
  addSample(
    'artwork-b-glow',
    renderStill(projectFor({ preset: 'floating-frame', background: 'image', backgroundUrl: 'qa://background-a' }), { cover: pictures.coverB, time }),
    '앨범아트 B · Floating Frame (glow)',
  );
  addSample(
    'type-korean-center',
    renderStill(
      typographyVariant(
        projectFor({ preset: 'center-focus', background: 'image', backgroundUrl: 'qa://background-b' }),
        { track: { title: '새벽 세 시의 드라이브', artist: '하늘과 바다', album: '야간 주행' } },
      ),
      { cover: pictures.coverB, time },
    ),
    'Title/Subtitle/Meta (한글) · Center Focus',
  );
  addSample(
    'type-long-title',
    renderStill(
      typographyVariant(
        projectFor({ preset: 'cover-left', background: 'image', backgroundUrl: 'qa://background-a' }),
        { track: { title: 'The Long Way Home Through Every Neon Street', artist: 'HD2Lab Ensemble', album: 'Night Drive' } },
      ),
      { cover: pictures.coverA, time },
    ),
    'Title/Subtitle/Meta (긴 제목 줄바꿈) · Cover Left',
  );

  return {
    presets: presetFiles,
    backgroundModes: modeFiles,
    backgroundSheet: modeSheet,
    frames: frameFiles,
    frameSheet,
    typography: typographyFile,
    samples,
  };
}

/** A typography-focused variant of a laid-out project. */
function typographyVariant(
  project: ProjectState,
  options: {
    size?: number;
    titleSize?: number;
    subtitleSize?: number;
    uppercase?: boolean;
    spacing?: number;
    weight?: number;
    track?: Partial<TrackClip>;
  },
): ProjectState {
  let next: ProjectState = options.track
    ? { ...project, tracks: project.tracks.map((track) => ({ ...track, ...options.track })) }
    : project;
  const state = readCoverState(next);
  next = applyCoverState(next, {
    ...state,
    text: {
      title: {
        ...state.text.title,
        ...(options.titleSize ?? options.size ? { size: options.titleSize ?? options.size } : {}),
        ...(options.weight ? { weight: options.weight } : {}),
      },
      subtitle: {
        ...state.text.subtitle,
        ...(options.subtitleSize ? { size: options.subtitleSize } : {}),
      },
      meta: {
        ...state.text.meta,
        ...(options.uppercase === false ? { uppercase: false } : {}),
        ...(options.spacing !== undefined ? { letterSpacing: options.spacing } : {}),
      },
    },
  });
  return next;
}
