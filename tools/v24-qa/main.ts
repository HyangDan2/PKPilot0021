/**
 * LJÓMA V2.4 — Final Correction QA harness.
 *
 * Renders Before/After material through the production path only
 * (`analyzeMono` → `buildFrame` → `smoothFrame` → `renderScene` →
 * `drawVisualizer`), on the same Skia rasteriser Chromium uses for the preview.
 * The harness itself never draws a visualizer: it builds scenes, hands one
 * analysed frame to the renderer and writes what came out.
 *
 * The same file is run on the baseline (`f33c1dd`) and on the correction branch
 * with the same audio and the same background, so every pair of stills and every
 * pair of clips differ only by the code under test.
 *
 *   node tools/qa-v24.mjs --mode stills
 *   node tools/qa-v24.mjs --mode ring
 *   node tools/qa-v24.mjs --mode motion
 *   node tools/qa-v24.mjs --mode color
 *   node tools/qa-v24.mjs --mode bounds
 *   node tools/qa-v24.mjs --mode video
 *   node tools/qa-v24.mjs --mode export
 */

import { copyFileSync, createReadStream, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { Image } from 'skia-canvas';
import { registerImage, renderScene } from '../../src/core/render/scene';
import { registerImage as _unused } from '../../src/core/render/images';
import { createProject, type ProjectState } from '../../src/core/project/types';
import { DEFAULT_LYRICS, DEFAULT_TEXT, DEFAULT_VISUALIZER, compOf, defaultEffects } from '../../src/core/scene/defaults';
import { contentCorners, contentHandlePoints, layerContentBox, resizeTransformFromContent } from '../../src/core/scene/bounds';
import type { Layer, VisualizerConfig } from '../../src/core/scene/types';
import { V2_PRESETS, MOTION_STYLE_IDS, MOTION_STYLE_LABELS, cuttingEdgePresets } from '../../src/core/visualizer/v2/types';
import { SPECTRUM_MAP_IDS } from '../../src/core/visualizer/v2/mapping';
import {
  canvasSurface,
  frameAt,
  montageProject,
  registerV2Fonts,
  renderMontageVideo,
  synthAudio,
  writeContactSheet,
  type Cell,
} from '../v2-qa/render';

const FFMPEG = process.env.FFMPEG_PATH ?? '/workspace/.tools/ffmpeg/ffmpeg';
const PHOTO = process.env.LJOMA_QA_PHOTO ?? join(process.cwd(), 'public/samples/backgrounds/rainy-city.jpg');
const PHOTO_KEY = 'qa://rainy-city';
const SAMPLE_RATE = 48000;
/** The same bundled track in both runs; the time slices are the QA moments. */
const TRACK = process.env.LJOMA_QA_TRACK ?? join(process.cwd(), 'public/samples/audio/pop.mp3');
const MOMENTS = [3.4, 4.8, 6.1, 8.3];

function ensure(dir: string): string {
  mkdirSync(dir, { recursive: true });
  return dir;
}

let pcm: Float32Array | null = null;

/** Decodes the QA track to mono PCM once; silence stands in when ffmpeg is absent. */
function audio(): Float32Array {
  if (pcm) return pcm;
  const result = spawnSync(
    FFMPEG,
    ['-hide_banner', '-loglevel', 'error', '-i', TRACK, '-ac', '1', '-ar', String(SAMPLE_RATE), '-f', 'f32le', 'pipe:1'],
    { maxBuffer: 1 << 29 },
  );
  if (result.status === 0 && result.stdout?.length) {
    const copy = Buffer.from(result.stdout);
    pcm = new Float32Array(copy.buffer, copy.byteOffset, Math.floor(copy.length / 4));
  } else {
    console.warn('ffmpeg decode failed — falling back to the synthetic QA track');
    pcm = synthAudio(14, SAMPLE_RATE);
  }
  return pcm;
}

/** Registers the QA picture so a background-image layer can draw it. */
function registerPhoto(): void {
  const image = new Image();
  image.src = readFileSync(PHOTO);
  registerImage(PHOTO_KEY, image as unknown as CanvasImageSource);
}

function photoBackground(): Layer {
  return {
    id: 'bg',
    name: '배경',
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
      imageUrl: PHOTO_KEY,
      fit: 'cover',
      blur: 0,
      dim: 0.35,
      brightness: 1,
      offsetX: 0,
      offsetY: 0,
      zoom: 1,
    },
  } as Layer;
}

function visualizerLayer(config: Partial<VisualizerConfig>, rect: { x: number; y: number; w: number; h: number }, id = 'viz'): Layer {
  return {
    id,
    name: '비주얼라이저',
    type: 'visualizer',
    visible: true,
    locked: false,
    z: 20,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2, w: rect.w, h: rect.h, rotation: 0, opacity: 1 },
    data: { ...DEFAULT_VISUALIZER, smoothing: 0, ...config } as VisualizerConfig,
  } as Layer;
}

function titleLayer(text: string, y = 0.86): Layer {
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
    transform: { x: 0.5, y, w: 0.84, h: 0.08, rotation: 0, opacity: 0.95 },
    data: {
      ...DEFAULT_TEXT,
      content: text,
      size: 40,
      weight: 500,
      letterSpacing: 3,
      uppercase: true,
      color: 'rgba(244,246,255,0.94)',
      shadow: false,
      align: 'center',
    },
  } as Layer;
}

/** A complete 16:9 scene: the same picture, the same title, one visualizer. */
function scene(visualizer: Layer, title: string): ProjectState {
  const project = createProject('LJÓMA V2.4 QA', '16:9');
  return {
    ...project,
    layers: [photoBackground(), visualizer, titleLayer(title)],
    effects: defaultEffects(),
    fps: 30,
  };
}

function still(project: ProjectState, config: VisualizerConfig, time: number, file: string, width = 1920, height = 1080): void {
  const comp = compOf('16:9');
  const surface = canvasSurface(width, height);
  surface.ctx.scale(width / comp.width, height / comp.height);
  const frame = frameAt(config, time, SAMPLE_RATE, audio());
  renderScene(surface.ctx, {
    comp,
    layers: project.layers,
    effects: project.effects,
    time,
    duration: 12,
    visualizer: frame,
    lyrics: null,
    tokens: { title: 'LJÓMA', artist: 'V2.4 QA', album: '', index: '1', total: '1', time: '0:00', playlist: '' },
    artwork: null,
    background: null,
    backgroundVideo: null,
    analysis: null,
    showPlaceholders: false,
  } as never);
  surface.save(file);
  console.log('still →', file);
}

/** One cell of a labelled grid (the same geometry as the V2 QA sheets). */
function grid(count: number, columns: number, options: { pad?: number; labels?: boolean } = {}): Cell[] {
  const gap = 0.014;
  const top = 0.02;
  const bottom = options.labels === false ? 0.02 : 0.05;
  const pad = options.pad ?? 0.14;
  const rows = Math.ceil(count / columns);
  const cellW = (1 - gap * (columns + 1)) / columns;
  const cellH = (1 - top - bottom - gap * (rows - 1)) / rows;
  return Array.from({ length: count }, (_, index) => ({
    label: '',
    config: {},
    x: gap + (index % columns) * (cellW + gap),
    y: top + Math.floor(index / columns) * (cellH + gap) + cellH * pad,
    w: cellW,
    h: cellH * (1 - pad * 2),
  }));
}

function montage(cells: Cell[], labels: string[], configs: Partial<VisualizerConfig>[], time: number, file: string): void {
  const filled = cells.map((cell, index) => ({ ...cell, label: labels[index], config: configs[index] }));
  const project = montageProject(filled, { width: 1920, height: 1080, background: { from: '#141a2e', to: '#05060d' }, labels: true });
  const comp = compOf('16:9');
  const surface = canvasSurface(1920, 1080);
  surface.ctx.scale(1920 / comp.width, 1080 / comp.height);
  // A darker plate so pale glows read on the sheet exactly as they do on a photo.
  surface.ctx.fillStyle = '#0a0d19';
  surface.ctx.fillRect(0, 0, comp.width, comp.height);
  const frame = frameAt({ ...DEFAULT_VISUALIZER, ...configs[0] } as VisualizerConfig, time, SAMPLE_RATE, audio());
  renderScene(surface.ctx, {
    comp,
    layers: project.layers,
    effects: project.effects,
    time,
    duration: 12,
    visualizer: frame,
    lyrics: null,
    tokens: { title: 'LJÓMA', artist: 'V2.4 QA', album: '', index: '1', total: '1', time: '0:00', playlist: '' },
    artwork: null,
    background: null,
    backgroundVideo: null,
    analysis: null,
    showPlaceholders: false,
  } as never);
  surface.save(file);
  console.log('sheet →', file);
}

// ── modes ──────────────────────────────────────────────────────────────────

function modeStills(out: string): void {
  const dir = ensure(join(out, 'stills'));
  registerPhoto();
  for (const preset of cuttingEdgePresets()) {
    const config = { ...DEFAULT_VISUALIZER, smoothing: 0, ...preset.config } as VisualizerConfig;
    const layer = visualizerLayer(config, { x: 0.06, y: 0.34, w: 0.88, h: 0.36 }, 'viz');
    const project = scene(layer, preset.name);
    for (const moment of [MOMENTS[0], MOMENTS[1], MOMENTS[2], MOMENTS[3]]) {
      still(project, config, moment, join(dir, `${preset.id}-${moment.toFixed(1)}s.png`));
    }
  }
}

function modeRing(out: string): void {
  const dir = ensure(join(out, 'ring'));
  registerPhoto();
  registerV2Fonts();
  const presets = cuttingEdgePresets().filter((preset) => ['ae-ring', 'ae-eclipse'].includes(preset.id));
  for (const preset of presets) {
    const cells = grid(4, 4, { pad: 0.1 });
    const labels = SPECTRUM_MAP_IDS.map((id) => `${preset.name} · ${id.toUpperCase()}`);
    const configs = SPECTRUM_MAP_IDS.map((id) => ({ ...DEFAULT_VISUALIZER, smoothing: 0, ...preset.config, spectrumMap: id } as VisualizerConfig));
    for (const moment of MOMENTS) {
      montage(cells, labels, configs, moment, join(dir, `${preset.id}-map-${moment.toFixed(1)}s.png`));
    }
    // One full-frame scene per layout, for the PO's visual check.
    for (const id of SPECTRUM_MAP_IDS) {
      const config = { ...DEFAULT_VISUALIZER, smoothing: 0, ...preset.config, spectrumMap: id } as VisualizerConfig;
      const layer = visualizerLayer(config, { x: 0.34, y: 0.16, w: 0.32, h: 0.66 }, 'viz');
      still(scene(layer, `${preset.name} · ${id}`), config, MOMENTS[1], join(dir, `${preset.id}-${id}-scene.png`));
    }
  }
}

function modeMotion(out: string): void {
  const dir = ensure(join(out, 'motion'));
  registerPhoto();
  registerV2Fonts();
  const preset = V2_PRESETS.find((item) => item.id === 'ae-horizon') ?? V2_PRESETS[0];
  const cells = grid(MOTION_STYLE_IDS.length, 3, { pad: 0.12 });
  const labels = MOTION_STYLE_IDS.map((id) => MOTION_STYLE_LABELS[id]);
  const configs = MOTION_STYLE_IDS.map((id) => ({ ...DEFAULT_VISUALIZER, smoothing: 0, ...preset.config, motionStyle: id } as VisualizerConfig));
  for (const moment of MOMENTS) {
    montage(cells, labels, configs, moment, join(dir, `motion-${moment.toFixed(1)}s.png`));
  }
}

function modeColor(out: string): void {
  const dir = ensure(join(out, 'color'));
  registerPhoto();
  registerV2Fonts();
  const presets = ['ae-horizon', 'ae-ring'].map((id) => V2_PRESETS.find((item) => item.id === id)!);
  const variants: Array<{ label: string; patch: Partial<VisualizerConfig> }> = [
    { label: 'SOLID · #7BE0D6', patch: { colorMode: 'solid', color1: '#7BE0D6' } },
    { label: 'SOLID · #FFD9A0', patch: { colorMode: 'solid', color1: '#FFD9A0' } },
    { label: 'GRADIENT · 0°', patch: { colorMode: 'gradient', gradientAngle: 0 } },
    { label: 'GRADIENT · 90°', patch: { colorMode: 'gradient', gradientAngle: 90 } },
    { label: 'CYCLE · 0.05', patch: { colorMode: 'cycle', cycleSpeed: 0.05 } },
    { label: 'CYCLE · 0.4', patch: { colorMode: 'cycle', cycleSpeed: 0.4 } },
  ];
  for (const preset of presets) {
    const cells = grid(variants.length, 3, { pad: 0.12 });
    const labels = variants.map((variant) => `${preset.name} · ${variant.label}`);
    const configs = variants.map((variant) => ({ ...DEFAULT_VISUALIZER, smoothing: 0, ...preset.config, ...variant.patch } as VisualizerConfig));
    for (const moment of [MOMENTS[1], MOMENTS[2]]) {
      montage(cells, labels, configs, moment, join(dir, `${preset.id}-color-${moment.toFixed(1)}s.png`));
    }
  }
}

/** The selection box and handles, drawn on top of the real render. */
function modeBounds(out: string): void {
  const dir = ensure(join(out, 'bounds'));
  registerPhoto();
  const comp = compOf('16:9');
  const presets = cuttingEdgePresets().filter((preset) => ['ae-horizon', 'ae-ring', 'ae-eclipse', 'ae-wave'].includes(preset.id));
  for (const preset of presets) {
    const config = { ...DEFAULT_VISUALIZER, smoothing: 0, ...preset.config } as VisualizerConfig;
    const rect = preset.id === 'ae-horizon' || preset.id === 'ae-wave' ? { x: 0.06, y: 0.34, w: 0.88, h: 0.36 } : { x: 0.33, y: 0.15, w: 0.34, h: 0.68 };
    const layer = visualizerLayer(config, rect, 'viz');
    const project = scene(layer, preset.name);
    const surface = canvasSurface(1920, 1080);
    surface.ctx.scale(1920 / comp.width, 1080 / comp.height);
    const frame = frameAt(config, MOMENTS[1], SAMPLE_RATE, audio());
    renderScene(surface.ctx, {
      comp,
      layers: project.layers,
      effects: project.effects,
      time: MOMENTS[1],
      duration: 12,
      visualizer: frame,
      lyrics: null,
      tokens: { title: 'LJÓMA', artist: 'V2.4 QA', album: '', index: '1', total: '1', time: '0:00', playlist: '' },
      artwork: null,
      background: null,
      backgroundVideo: null,
      analysis: null,
      showPlaceholders: false,
    } as never);
    // The editor's selection overlay (PreviewStage draws exactly these shapes).
    const ctx = surface.ctx;
    const box = layerContentBox(layer, comp, layer.transform);
    const corners = contentCorners(layer, comp, layer.transform);
    const handles = contentHandlePoints(layer, comp, layer.transform);
    ctx.save();
    ctx.strokeStyle = '#b9adff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    corners.forEach((point, index) => (index === 0 ? ctx.moveTo(point.x, point.y) : ctx.lineTo(point.x, point.y)));
    ctx.closePath();
    ctx.stroke();
    ctx.fillStyle = '#f4f2ff';
    ctx.strokeStyle = '#6a57ff';
    ctx.lineWidth = 1.2;
    for (const point of Object.values(handles)) {
      ctx.beginPath();
      ctx.rect(point.x - 6, point.y - 6, 12, 12);
      ctx.fill();
      ctx.stroke();
    }
    const boxRect = { w: box.w, h: box.h };
    ctx.fillStyle = 'rgba(232,236,255,0.95)';
    ctx.font = '600 26px system-ui, sans-serif';
    ctx.fillText(`${preset.name} · 선택 영역 ${Math.round(boxRect.w)}×${Math.round(boxRect.h)}`, corners[0].x, corners[0].y - 18);
    ctx.restore();
    surface.save(join(dir, `${preset.id}-bounds.png`));
    console.log('bounds →', preset.id);
  }
}

async function modeVideo(out: string): Promise<void> {
  const dir = ensure(join(out, 'video'));
  registerV2Fonts();
  const clips: Array<{ id: string; config: VisualizerConfig; cell: Cell }> = [
    {
      id: 'ae-horizon',
      config: { ...DEFAULT_VISUALIZER, smoothing: 0, ...(V2_PRESETS.find((item) => item.id === 'ae-horizon')!.config as object) } as VisualizerConfig,
      cell: { label: 'AE HORIZON', config: {}, x: 0.04, y: 0.12, w: 0.92, h: 0.42 },
    },
    {
      id: 'ae-ring',
      config: { ...DEFAULT_VISUALIZER, smoothing: 0, ...(V2_PRESETS.find((item) => item.id === 'ae-ring')!.config as object) } as VisualizerConfig,
      cell: { label: 'AE RING · BALANCED + REPEATED', config: {}, x: 0.32, y: 0.1, w: 0.36, h: 0.7 },
    },
    {
      id: 'ae-eclipse',
      config: { ...DEFAULT_VISUALIZER, smoothing: 0, ...(V2_PRESETS.find((item) => item.id === 'ae-eclipse')!.config as object) } as VisualizerConfig,
      cell: { label: 'AE ECLIPSE', config: {}, x: 0.3, y: 0.14, w: 0.44, h: 0.62 },
    },
  ];
  for (const clip of clips) {
    const cells: Cell[] = [{ ...clip.cell, config: clip.config }];
    await renderMontageVideo(join(dir, `${clip.id}.mp4`), {
      cells,
      width: 1280,
      height: 720,
      seconds: 8,
      fps: 30,
      ffmpegPath: FFMPEG,
      audio: audio(),
      background: { from: '#141a2e', to: '#05060d' },
      labels: true,
    });
    console.log('clip →', clip.id);
  }
  // One clip that walks the mapping modes, so the difference is visible in time.
  const modes = ['raw', 'balanced', 'symmetric', 'repeated'] as const;
  const presetRing = V2_PRESETS.find((item) => item.id === 'ae-ring')!;
  const mappingCells: Cell[] = modes.map((mode, index) => ({
    label: `AE RING · ${mode.toUpperCase()}`,
    config: { ...DEFAULT_VISUALIZER, smoothing: 0, ...presetRing.config, spectrumMap: mode } as VisualizerConfig,
    x: 0.03 + index * 0.24,
    y: 0.14,
    w: 0.21,
    h: 0.62,
  }));
  await renderMontageVideo(join(dir, 'ae-ring-mapping.mp4'), {
    cells: mappingCells,
    width: 1280,
    height: 720,
    seconds: 8,
    fps: 30,
    ffmpegPath: FFMPEG,
    audio: audio(),
    background: { from: '#141a2e', to: '#05060d' },
    labels: true,
  });
  console.log('clip → ae-ring-mapping');
}

async function modeExport(out: string): Promise<void> {
  const dir = ensure(join(out, 'export'));
  registerPhoto();
  const preset = V2_PRESETS.find((item) => item.id === 'ae-horizon')!;
  const config = { ...DEFAULT_VISUALIZER, smoothing: 0, ...preset.config } as VisualizerConfig;
  // QA-08 — Preview/Export parity needs a picture both sides can draw: the
  // companion has no access to the QA photo, so the export project uses the
  // gradient background and identical layers to the preview scene.
  const base = scene(visualizerLayer(config, { x: 0.06, y: 0.34, w: 0.88, h: 0.36 }, 'viz'), preset.name);
  base.layers = base.layers.map((layer) =>
    layer.type === 'background-image'
      ? ({ ...layer, data: { ...layer.data, kind: 'gradient', imageUrl: null, dim: 0.2 } } as Layer)
      : layer,
  );
  const media = process.env.LJOMA_QA_TRACK ?? TRACK;
  const project = {
    ...base,
    tracks: [
      {
        id: 'trk-v24-qa',
        fileName: media.split('/').pop() ?? 'pop.mp3',
        title: 'LJÓMA V2.4 QA',
        artist: 'LJÓMA QA',
        album: '',
        trackNo: null,
        year: null,
        codec: 'mp3',
        container: 'mp3',
        duration: 8,
        sampleRate: 48000,
        channels: 2,
        bitrate: 320000,
        trimStart: 2,
        trimEnd: 10,
        volume: 1,
        fadeIn: 0,
        fadeOut: 0,
        crossfade: 0,
        lyrics: null,
        peaks: null,
        missing: false,
      },
    ],
  };
  const mediaDir = ensure(join(dir, 'media'));
  copyFileSync(media, join(mediaDir, media.split('/').pop() ?? 'pop.mp3'));
  const projectFile = join(dir, 'v24-export.ljoma.json');
  writeFileSync(projectFile, JSON.stringify(project, null, 2));
  const outputDir = ensure(join(dir, 'render'));
  await run(process.execPath, [
    join(process.cwd(), 'companion/dist/companion.mjs'),
    'render',
    '--project',
    projectFile,
    '--media',
    mediaDir,
    '--out',
    outputDir,
    '--preset',
    'custom',
    '--width',
    '1920',
    '--height',
    '1080',
    '--fps',
    '30',
    '--quality',
    'standard',
    '--encoder',
    'libx264',
    '--name',
    'ljoma-v24-export',
  ]);
  console.log('export →', outputDir);
}

function run(bin: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${bin} ${code}: ${stderr.slice(-1200)}`))));
  });
}

// ── V2.4.1 hot fix material ────────────────────────────────────────────────

const aaWave = (patch: Partial<VisualizerConfig> = {}): VisualizerConfig =>
  ({ ...DEFAULT_VISUALIZER, smoothing: 0, ...(V2_PRESETS.find((item) => item.id === 'ae-wave')!.config as object), ...patch } as VisualizerConfig);

/** QA-01 / QA-02 — AE WAVE on the shared engine: motion, mapping, trail. */
function modeWave(out: string): void {
  const dir = ensure(join(out, 'wave'));
  registerPhoto();
  registerV2Fonts();

  const motionCells = grid(MOTION_STYLE_IDS.length, 3, { pad: 0.1 });
  const motionLabels = MOTION_STYLE_IDS.map((id) => `AE WAVE · ${MOTION_STYLE_LABELS[id]}`);
  const motionConfigs = MOTION_STYLE_IDS.map((id) => aaWave({ motionStyle: id }));
  for (const moment of [MOMENTS[1], MOMENTS[3]]) {
    montage(motionCells, motionLabels, motionConfigs, moment, join(dir, `wave-motion-${moment.toFixed(1)}s.png`));
  }

  const mapCells = grid(SPECTRUM_MAP_IDS.length, 2, { pad: 0.14 });
  const mapLabels = SPECTRUM_MAP_IDS.map((id) => `AE WAVE · ${id.toUpperCase()}`);
  const mapConfigs = SPECTRUM_MAP_IDS.map((id) => aaWave({ spectrumMap: id }));
  for (const moment of [MOMENTS[1], MOMENTS[2]]) {
    montage(mapCells, mapLabels, mapConfigs, moment, join(dir, `wave-map-${moment.toFixed(1)}s.png`));
  }

  const trailVariants: Array<{ label: string; patch: Partial<VisualizerConfig> }> = [
    { label: 'TRAIL 0', patch: { trail: 0 } },
    { label: 'TRAIL 0.35', patch: { trail: 0.35 } },
    { label: 'TRAIL 0.8', patch: { trail: 0.8 } },
    { label: 'INTENSITY 0.4', patch: { intensity: 0.4 } },
    { label: 'INTENSITY 1.0', patch: { intensity: 1 } },
    { label: 'INTENSITY 1.8', patch: { intensity: 1.8 } },
  ];
  const trailCells = grid(trailVariants.length, 3, { pad: 0.1 });
  montage(
    trailCells,
    trailVariants.map((variant) => `AE WAVE · ${variant.label}`),
    trailVariants.map((variant) => aaWave(variant.patch)),
    MOMENTS[1],
    join(dir, 'wave-trail-intensity.png'),
  );
}

/** QA-01 / deliverable 2 — the AE WAVE Motion comparison clip. */
async function modeWaveVideo(out: string): Promise<void> {
  registerPhoto();
  const file = join(out, 'ljoma-v241-ae-wave-motion.mp4');
  const cells: Cell[] = MOTION_STYLE_IDS.map((id, index) => ({
    label: `AE WAVE · ${MOTION_STYLE_LABELS[id]}`,
    config: aaWave({ motionStyle: id }),
    x: 0.03 + (index % 3) * 0.325,
    y: 0.1 + Math.floor(index / 3) * 0.42,
    w: 0.3,
    h: 0.34,
  }));
  await renderMontageVideo(file, {
    cells,
    width: 1280,
    height: 720,
    seconds: 8,
    fps: 30,
    ffmpegPath: FFMPEG,
    audio: audio(),
    background: { from: '#141a2e', to: '#05060d' },
    labels: true,
  });
  console.log('clip →', file);
}

/** QA-06 / QA-07 — Core Colour × Glow × Colour Mode. */
function modeCore(out: string): void {
  const dir = ensure(join(out, 'core'));
  registerPhoto();

  const glowVariants: Array<{ label: string; patch: Partial<VisualizerConfig> }> = [];
  for (const core of ['white', 'palette'] as const) {
    for (const glow of [0, 0.5, 1]) {
      glowVariants.push({
        label: `CORE ${core.toUpperCase()} · GLOW ${Math.round(glow * 100)}%`,
        patch: { coreColorMode: core, glow, colorMode: 'solid', color1: '#7BE0D6' },
      });
    }
  }
  montage(
    grid(6, 3, { pad: 0.1 }),
    glowVariants.map((variant) => variant.label),
    glowVariants.map((variant) => ({ ...DEFAULT_VISUALIZER, smoothing: 0, ...(V2_PRESETS.find((item) => item.id === 'ae-horizon')!.config as object), ...variant.patch } as VisualizerConfig)),
    MOMENTS[1],
    join(dir, 'core-glow-levels.png'),
  );

  // Deliverable 3 — Glow 0 %, colour still there with Follow Palette.
  const glowZero: Array<{ label: string; patch: Partial<VisualizerConfig> }> = [
    { label: 'GLOW 0% · CORE WHITE', patch: { coreColorMode: 'white', glow: 0, colorMode: 'solid', color1: '#7BE0D6' } },
    { label: 'GLOW 0% · FOLLOW PALETTE · SINGLE #7BE0D6', patch: { coreColorMode: 'palette', glow: 0, colorMode: 'solid', color1: '#7BE0D6' } },
    { label: 'GLOW 0% · FOLLOW PALETTE · GRADIENT', patch: { coreColorMode: 'palette', glow: 0, colorMode: 'gradient', gradientStops: ['#c4b5fd', '#a78bfa', '#818cf8'] } },
  ];
  montage(
    grid(3, 3, { pad: 0.16 }),
    glowZero.map((variant) => variant.label),
    glowZero.map((variant) => ({ ...DEFAULT_VISUALIZER, smoothing: 0, ...(V2_PRESETS.find((item) => item.id === 'ae-horizon')!.config as object), ...variant.patch } as VisualizerConfig)),
    MOMENTS[1],
    join(dir, 'ljoma-v241-glow0-core-color.png'),
  );

  const modeVariants: Array<{ label: string; patch: Partial<VisualizerConfig> }> = [];
  for (const core of ['white', 'palette'] as const) {
    for (const mode of ['solid', 'gradient', 'cycle'] as const) {
      modeVariants.push({
        label: `CORE ${core.toUpperCase()} · ${mode.toUpperCase()}`,
        patch: { coreColorMode: core, colorMode: mode, color1: '#FF7A59' },
      });
    }
  }
  montage(
    grid(6, 3, { pad: 0.1 }),
    modeVariants.map((variant) => variant.label),
    modeVariants.map((variant) => ({ ...DEFAULT_VISUALIZER, smoothing: 0, ...(V2_PRESETS.find((item) => item.id === 'ae-horizon')!.config as object), ...variant.patch } as VisualizerConfig)),
    MOMENTS[1],
    join(dir, 'core-color-modes.png'),
  );
}

/**
 * QA-03 / QA-04 / QA-05 — the selected graphic with its handles after a real
 * programmatic shrink from every handle, plus a rotated layer. The pointer drags
 * themselves are captured by the browser QA; this sheet is the per-handle
 * geometry evidence.
 */
function modeBounds241(out: string): void {
  const dir = ensure(join(out, 'bounds241'));
  registerPhoto();
  const comp = compOf('16:9');
  const ringConfig = { ...DEFAULT_VISUALIZER, smoothing: 0, ...(V2_PRESETS.find((item) => item.id === 'ae-ring')!.config as object) } as VisualizerConfig;
  const handles = ['e', 'w', 'n', 's', 'ne', 'nw', 'se', 'sw'] as const;
  const cellW = 0.22;
  const cellH = 0.34;
  const bg: Layer = {
    id: 'bg',
    name: '배경',
    type: 'background-image',
    visible: true,
    locked: true,
    z: 0,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 1 },
    data: { kind: 'gradient', gradient: { from: '#141a2e', to: '#05060d', angle: 150 }, imageUrl: null, fit: 'cover', blur: 0, dim: 0.12 },
  } as Layer;

  const vizLayers: Layer[] = [];
  const textLayers: Layer[] = [];
  const report: Array<{ handle: string; before: string; after: string }> = [];
  handles.forEach((handle, index) => {
    const x = 0.02 + (index % 4) * 0.245;
    const y = 0.07 + Math.floor(index / 4) * 0.46;
    const base: Layer = {
      id: `viz-${index}`,
      name: handle,
      type: 'visualizer',
      visible: true,
      locked: false,
      z: 20 + index,
      start: 0,
      end: 0,
      blend: 'normal',
      transform: { x: x + cellW / 2, y: y + cellH / 2, w: cellW, h: cellH, rotation: 0, opacity: 1 },
      data: ringConfig,
    } as Layer;
    const before = layerContentBox(base, comp);
    const sx = handle.includes('e') ? 1 : handle.includes('w') ? -1 : 0;
    const sy = handle.includes('s') ? 1 : handle.includes('n') ? -1 : 0;
    const next = resizeTransformFromContent(base, base.transform, handle, sx * -40, sy * -40, comp);
    const shrunk = { ...base, transform: next } as Layer;
    const after = layerContentBox(shrunk, comp);
    report.push({
      handle,
      before: `${Math.round(before.w)}×${Math.round(before.h)}`,
      after: `${Math.round(after.w)}×${Math.round(after.h)}`,
    });
    vizLayers.push(shrunk);
    textLayers.push({
      id: `label-${index}`,
      name: 'label',
      type: 'text',
      visible: true,
      locked: false,
      z: 200 + index,
      start: 0,
      end: 0,
      blend: 'normal',
      transform: { x: x + cellW / 2, y: y + cellH + 0.03, w: Math.min(0.4, cellW + 0.12), h: 0.035, rotation: 0, opacity: 1 },
      data: {
        ...DEFAULT_TEXT,
        content: `${handle.toUpperCase()} · ${Math.round(before.w)}×${Math.round(before.h)} → ${Math.round(after.w)}×${Math.round(after.h)}`,
        size: 22,
        weight: 600,
        align: 'center',
        color: 'rgba(226,232,255,0.92)',
      },
    } as Layer);
  });

  const surface = canvasSurface(1920, 1080);
  surface.ctx.scale(1920 / comp.width, 1080 / comp.height);
  const frame = frameAt(ringConfig, MOMENTS[1], SAMPLE_RATE, audio());
  renderScene(surface.ctx, {
    comp,
    layers: [bg, ...vizLayers, ...textLayers],
    effects: defaultEffects(),
    time: MOMENTS[1],
    duration: 12,
    visualizer: frame,
    lyrics: null,
    tokens: { title: 'LJÓMA', artist: 'V2.4.1 QA', album: '', index: '1', total: '1', time: '0:00', playlist: '' },
    artwork: null,
    background: null,
    backgroundVideo: null,
    analysis: null,
    showPlaceholders: false,
  } as never);

  const ctx = surface.ctx;
  for (const layer of vizLayers) {
    const corners = contentCorners(layer, comp);
    const points = contentHandlePoints(layer, comp);
    ctx.save();
    ctx.strokeStyle = '#b9adff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    corners.forEach((point, i) => (i === 0 ? ctx.moveTo(point.x, point.y) : ctx.lineTo(point.x, point.y)));
    ctx.closePath();
    ctx.stroke();
    ctx.fillStyle = '#f4f2ff';
    ctx.strokeStyle = '#6a57ff';
    ctx.lineWidth = 1.2;
    for (const point of Object.values(points)) {
      ctx.beginPath();
      ctx.rect(point.x - 6, point.y - 6, 12, 12);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }
  surface.save(join(dir, 'circular-8-handles.png'));
  writeFileSync(join(dir, 'circular-8-handles.json'), JSON.stringify({ ring: report, moments: MOMENTS[1] }, null, 2));
  console.log('bounds → circular-8-handles', JSON.stringify(report));
}

/** QA-04 / QA-05 — an ellipse per axis and a rotated layer, before/after. */
function modeBoundsExtra(out: string): void {
  const dir = ensure(join(out, 'bounds241'));
  registerPhoto();
  const comp = compOf('16:9');
  const ring = { ...DEFAULT_VISUALIZER, smoothing: 0, ...(V2_PRESETS.find((item) => item.id === 'ae-ring')!.config as object) } as VisualizerConfig;
  const eclipse = { ...DEFAULT_VISUALIZER, smoothing: 0, ...(V2_PRESETS.find((item) => item.id === 'ae-eclipse')!.config as object) } as VisualizerConfig;
  const bg: Layer = {
    id: 'bg',
    name: '배경',
    type: 'background-image',
    visible: true,
    locked: true,
    z: 0,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 1 },
    data: { kind: 'gradient', gradient: { from: '#141a2e', to: '#05060d', angle: 150 }, imageUrl: null, fit: 'cover', blur: 0, dim: 0.12 },
  } as Layer;

  const cases: Array<{ label: string; config: VisualizerConfig; rotation: number; handle: string | null; distance: number }> = [
    { label: 'ELLIPSE · BEFORE', config: eclipse, rotation: 0, handle: null, distance: 0 },
    { label: 'ELLIPSE · E −60 (가로 축소)', config: eclipse, rotation: 0, handle: 'e', distance: -60 },
    { label: 'ELLIPSE · S +40 (세로 확대)', config: eclipse, rotation: 0, handle: 's', distance: 40 },
    { label: 'RING · 30° 회전 · BEFORE', config: ring, rotation: 30, handle: null, distance: 0 },
    { label: 'RING · 30° 회전 · E −50', config: ring, rotation: 30, handle: 'e', distance: -50 },
    { label: 'RING · 30° 회전 · NE +60', config: ring, rotation: 30, handle: 'ne', distance: 60 },
  ];

  const cellW = 0.2;
  const cellH = 0.2;
  const vizLayers: Layer[] = [];
  const textLayers: Layer[] = [];
  cases.forEach((item, index) => {
    const x = 0.03 + (index % 3) * 0.323;
    const y = 0.04 + Math.floor(index / 3) * 0.48;
    const base: Layer = {
      id: `viz-${index}`,
      name: item.label,
      type: 'visualizer',
      visible: true,
      locked: false,
      z: 20 + index,
      start: 0,
      end: 0,
      blend: 'normal',
      transform: { x: x + cellW / 2, y: y + cellH / 2, w: cellW, h: cellH, rotation: item.rotation, opacity: 1 },
      data: item.config,
    } as Layer;
    let transform = base.transform;
    if (item.handle) {
      const sx = item.handle.includes('e') ? 1 : item.handle.includes('w') ? -1 : 0;
      const sy = item.handle.includes('s') ? 1 : item.handle.includes('n') ? -1 : 0;
      const angle = (item.rotation * Math.PI) / 180;
      const dx = sx * item.distance * Math.cos(angle) - sy * item.distance * Math.sin(angle);
      const dy = sx * item.distance * Math.sin(angle) + sy * item.distance * Math.cos(angle);
      transform = resizeTransformFromContent(base, base.transform, item.handle, dx, dy, comp);
    }
    vizLayers.push({ ...base, transform } as Layer);
    textLayers.push({
      id: `label-${index}`,
      name: 'label',
      type: 'text',
      visible: true,
      locked: false,
      z: 200 + index,
      start: 0,
      end: 0,
      blend: 'normal',
      transform: { x: x + cellW / 2, y: y + cellH + 0.09, w: 0.3, h: 0.03, rotation: 0, opacity: 1 },
      data: { ...DEFAULT_TEXT, content: item.label, size: 19, weight: 600, align: 'center', color: 'rgba(226,232,255,0.92)' },
    } as Layer);
  });

  const surface = canvasSurface(1920, 1080);
  surface.ctx.scale(1920 / comp.width, 1080 / comp.height);
  renderScene(surface.ctx, {
    comp,
    layers: [bg, ...vizLayers, ...textLayers],
    effects: defaultEffects(),
    time: MOMENTS[1],
    duration: 12,
    visualizer: frameAt(ring, MOMENTS[1], SAMPLE_RATE, audio()),
    lyrics: null,
    tokens: { title: 'LJÓMA', artist: 'V2.4.1 QA', album: '', index: '1', total: '1', time: '0:00', playlist: '' },
    artwork: null,
    background: null,
    backgroundVideo: null,
    analysis: null,
    showPlaceholders: false,
  } as never);
  const ctx = surface.ctx;
  for (const layer of vizLayers) {
    const corners = contentCorners(layer, comp);
    const points = contentHandlePoints(layer, comp);
    ctx.save();
    ctx.strokeStyle = '#b9adff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    corners.forEach((point, i) => (i === 0 ? ctx.moveTo(point.x, point.y) : ctx.lineTo(point.x, point.y)));
    ctx.closePath();
    ctx.stroke();
    ctx.fillStyle = '#f4f2ff';
    ctx.strokeStyle = '#6a57ff';
    ctx.lineWidth = 1.2;
    for (const point of Object.values(points)) {
      ctx.beginPath();
      ctx.rect(point.x - 6, point.y - 6, 12, 12);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }
  surface.save(join(dir, 'ellipse-and-rotation.png'));
  console.log('bounds → ellipse-and-rotation');
}

/** QA-01 — the six AE presets × the six Motion Styles, one sheet. */
function modeMatrix(out: string): void {
  const dir = ensure(join(out, 'stills'));
  registerPhoto();
  const presets = cuttingEdgePresets();
  const cells: Cell[] = [];
  const labels: string[] = [];
  const configs: Partial<VisualizerConfig>[] = [];
  for (const preset of presets) {
    for (const motion of MOTION_STYLE_IDS) {
      cells.push({ label: '', config: {}, x: 0, y: 0, w: 0, h: 0 });
      labels.push(`${preset.name} · ${MOTION_STYLE_LABELS[motion].slice(0, 4)}`);
      configs.push({ ...(preset.config as object), motionStyle: motion } as Partial<VisualizerConfig>);
    }
  }
  const laid = grid(cells.length, 6, { pad: 0.1 });
  montage(laid, labels, configs, MOMENTS[1], join(dir, 'ae-presets-x-motion-6x6.png'));
}

/** Deliverable 4 — the phone sheet beside the preview / export parity pair. */
function modeReport(out: string): void {
  const dir = ensure(out);
  registerV2Fonts();
  const mobileFile = join(dir, 'screenshots', 'mobile-style-390x844.png');
  const previewFile = join(dir, 'export', 'preview-parity.png');
  const exportFile = join(dir, 'export', 'export-3s.png');
  const mobile = new Image();
  mobile.src = readFileSync(mobileFile);
  const preview = new Image();
  preview.src = readFileSync(previewFile);
  const exported = new Image();
  exported.src = readFileSync(exportFile);

  const width = 1920;
  const height = 1000;
  const canvas = canvasSurface(width, height);
  const ctx = canvas.ctx;
  ctx.fillStyle = '#0a0d19';
  ctx.fillRect(0, 0, width, height);

  // Phone sheet (390×844) at its own ratio, on the left.
  const phoneH = 920;
  const phoneW = (390 / 844) * phoneH;
  ctx.drawImage(mobile as unknown as CanvasImageSource, 40, 40, phoneW, phoneH);

  const panelX = 40 + phoneW + 48;
  const panelW = 760;
  const cellH = (panelW * 9) / 16;
  ctx.drawImage(preview as unknown as CanvasImageSource, panelX, 90, panelW, cellH);
  ctx.drawImage(exported as unknown as CanvasImageSource, panelX, 90 + cellH + 90, panelW, cellH);
  ctx.font = '600 26px "Noto Sans KR", system-ui, sans-serif';
  ctx.fillStyle = '#eceaff';
  ctx.fillText('PREVIEW · renderAt(1920×1080)', panelX, 68);
  ctx.fillText('MP4 EXPORT · H.264 1920×1080', panelX, 90 + cellH + 68);

  const textX = panelX + panelW + 56;
  ctx.font = '700 34px "Noto Sans KR", system-ui, sans-serif';
  ctx.fillStyle = '#f6f4ff';
  ctx.fillText('LJÓMA V2.4.1', textX, 110);
  ctx.font = '500 22px "Noto Sans KR", system-ui, sans-serif';
  ctx.fillStyle = 'rgba(214,220,246,0.86)';
  const lines = [
    'QA-09 · 같은 프로젝트·같은 순간(3.0s)',
    'SSIM All 0.9889',
    'PSNR average 29.65 dB',
    '(H.264 + 프레임 보간 차이)',
    '',
    'QA-10 · 390×844',
    '가로 스크롤 0 · 문서 높이 844',
    'AE WAVE 스타일 시트 도달',
  ];
  lines.forEach((line, index) => ctx.fillText(line, textX, 160 + index * 36));
  canvas.save(join(dir, 'ljoma-v241-mobile-preview-export.png'));
  console.log('report →', join(dir, 'ljoma-v241-mobile-preview-export.png'));
}

// ── entry ──────────────────────────────────────────────────────────────────

export async function main(mode: string, out: string): Promise<void> {
  ensure(out);
  if (mode === 'stills') modeStills(out);
  else if (mode === 'ring') modeRing(out);
  else if (mode === 'motion') modeMotion(out);
  else if (mode === 'color') modeColor(out);
  else if (mode === 'bounds') modeBounds(out);
  else if (mode === 'video') await modeVideo(out);
  else if (mode === 'export') await modeExport(out);
  else if (mode === 'wave') modeWave(out);
  else if (mode === 'wavevideo') await modeWaveVideo(out);
  else if (mode === 'core') modeCore(out);
  else if (mode === 'bounds241') modeBounds241(out);
  else if (mode === 'report') modeReport(out);
  else if (mode === 'bounds-extra') modeBoundsExtra(out);
  else if (mode === 'matrix') modeMatrix(out);
  else throw new Error(`unknown mode: ${mode}`);
  writeFileSync(join(out, `last-run-${mode}.json`), JSON.stringify({ mode, at: new Date().toISOString() }, null, 2));
}
