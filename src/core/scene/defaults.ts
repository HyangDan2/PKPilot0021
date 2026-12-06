import {
  ASPECTS,
  type AspectId,
  type ArtworkLayer,
  type BackgroundLayer,
  type BackgroundVideoLayer,
  type EffectsConfig,
  type Layer,
  type LayerTransform,
  type LyricsData,
  type LyricsLayer,
  type TextData,
  type TextLayer,
  type VisualizerConfig,
  type VisualizerLayer,
  type VfxKind,
  type VfxLayer,
} from './types';
import { evaluateTransform } from './animation';
import { isBackgroundType, orderLayers } from './order';
import { VFX_KIND_LABELS, makeVfxData } from '../vfx/types';

export interface CompSize {
  width: number;
  height: number;
}

export function compOf(aspect: AspectId): CompSize {
  const spec = ASPECTS[aspect];
  return { width: spec.width, height: spec.height };
}

/** Height fraction that makes a square of width fraction `w` on this aspect. */
export function squareHeight(w: number, comp: CompSize): number {
  return (w * comp.width) / comp.height;
}

export const DEFAULT_VISUALIZER: VisualizerConfig = {
  preset: 'linear',
  fftSize: 2048,
  sensitivity: 1.15,
  smoothing: 0.72,
  frequencyMin: 40,
  frequencyMax: 16000,
  colorMode: 'gradient',
  color1: '#8f7bff',
  color2: '#3fe6d0',
  glow: 0.55,
  glowColor: '#8f7bff',
  gradientAngle: 0,
  barWidth: 0.62,
  barSpacing: 0.38,
  radius: 0.45,
  barCount: 72,
  style: 'bars',
  bass: 1.1,
  mid: 1,
  treble: 0.95,
};

export const DEFAULT_EFFECTS: EffectsConfig = {
  seed: 19881119,
  rain: { enabled: false, density: 170, angle: 12, speed: 620, opacity: 0.5, color: '#a8c8ff' },
  snow: { enabled: false, density: 120, speed: 1, size: 2.4, opacity: 0.75, color: '#ffffff', drift: 26 },
  particles: { enabled: false, count: 120, size: 2, speed: 1, color: '#cfd8ff', reactive: 0.7 },
  grain: { enabled: false, amount: 0.16 },
  glow: { enabled: false, color: '#8f7bff', amount: 0.35 },
  vignette: { enabled: false, amount: 0.35, color: 'rgba(0,0,0,0.85)' },
  kenBurns: { enabled: false, zoomFrom: 1.02, zoomTo: 1.12, panX: 0.04, panY: 0, },
  reactiveZoom: { enabled: false, amount: 0.6 },
};

export const DEFAULT_TEXT: Omit<TextData, 'size'> = {
  content: '{{title}}',
  family: 'Pretendard Variable, Pretendard, "Apple SD Gothic Neo", system-ui, sans-serif',
  weight: 600,
  align: 'center',
  color: '#f4f6ff',
  letterSpacing: -0.5,
  lineHeight: 1.2,
  shadow: true,
  outline: false,
  outlineColor: 'rgba(0,0,0,0.7)',
  box: false,
  boxColor: '#05060d',
  boxOpacity: 0.45,
  boxPadding: 18,
  boxRadius: 14,
  uppercase: false,
};

export const DEFAULT_LYRICS: Omit<LyricsData, 'size'> = {
  family: 'Pretendard Variable, Pretendard, "Apple SD Gothic Neo", system-ui, sans-serif',
  align: 'center',
  color: '#8b93b8',
  activeColor: '#ffffff',
  contextLines: 1,
  shadow: true,
  outline: false,
  outlineColor: 'rgba(0,0,0,0.75)',
  transition: 'fade',
  crossfade: 0.35,
  box: false,
  boxColor: '#05060d',
  boxOpacity: 0.4,
  boxPadding: 14,
  boxRadius: 12,
  weight: 600,
  lineHeight: 1.5,
  uppercase: false,
  fallback: '가사(.lrc)를 함께 가져오면 이 자리에 동기화됩니다',
};

export function defaultEffects(): EffectsConfig {
  return {
    ...DEFAULT_EFFECTS,
    rain: { ...DEFAULT_EFFECTS.rain },
    snow: { ...DEFAULT_EFFECTS.snow },
    particles: { ...DEFAULT_EFFECTS.particles },
    grain: { ...DEFAULT_EFFECTS.grain },
    glow: { ...DEFAULT_EFFECTS.glow },
    vignette: { ...DEFAULT_EFFECTS.vignette },
    kenBurns: { ...DEFAULT_EFFECTS.kenBurns },
    reactiveZoom: { ...DEFAULT_EFFECTS.reactiveZoom },
  };
}

/**
 * WO-08 — the background is fixed to the canvas by default: Fill (`cover`), no
 * pan (`offsetX/Y` 0), and locked, so a click on the canvas cannot select or
 * drag it. Unlocking it in the layer list brings the move / scale / transform
 * handles back.
 */
export function createBackgroundLayer(_comp: CompSize, patch: Partial<BackgroundLayer> = {}): BackgroundLayer {
  return {
    id: 'layer-background',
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
      kind: 'gradient',
      gradient: { from: '#151a3a', to: '#05060d', angle: 140 },
      imageUrl: null,
      fit: 'cover',
      blur: 0,
      // FIX-06 — a background picture the user picked is shown as it is: the
      // dim is their choice, not a default darkening applied behind their back.
      dim: 0,
      brightness: 1,
      offsetX: 0,
      offsetY: 0,
      zoom: 1,
    },
    ...patch,
  };
}

export function createBackgroundVideoLayer(_comp: CompSize, patch: Partial<BackgroundVideoLayer> = {}): BackgroundVideoLayer {
  return {
    id: 'layer-background-video',
    name: '배경 영상',
    type: 'background-video',
    visible: true,
    // WO-08 — a video background is fixed like a picture one, loops by default
    // (`loop: true` below) and sits beneath every other layer (see ./order).
    // Its z stays above the gradient background so the clip covers the gradient.
    locked: true,
    z: 1,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 1 },
    ...patch,
    data: {
      videoUrl: null,
      fileName: null,
      fit: 'cover',
      blur: 0,
      dim: 0,
      muted: true,
      loop: true,
      syncOffset: 0,
      trimStart: 0,
      trimEnd: 0,
      playbackRate: 1,
      brightness: 1,
      offsetX: 0,
      offsetY: 0,
      zoom: 1,
      ...(patch.data ?? {}),
    },
  };
}

export function createArtworkLayer(comp: CompSize, patch: Partial<ArtworkLayer> = {}): ArtworkLayer {
  const w = comp.width < comp.height ? 0.68 : 0.32;
  return {
    id: 'layer-artwork',
    name: '앨범 아트워크',
    type: 'album-artwork',
    visible: true,
    locked: false,
    z: 10,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: { x: 0.5, y: 0.43, w, h: squareHeight(w, comp), rotation: 0, opacity: 1 },
    data: { fit: 'cover', radius: 18, shadow: true, frame: 'card' },
    ...patch,
  };
}

export const DEFAULT_VISUALIZER_V2: VisualizerConfig = {
  ...DEFAULT_VISUALIZER,
  geometry: 'mirror',
  renderStyle: 'rounded-bar',
  motionStyle: 'bouncy',
  palette: 'cosmic',
  shader: 'ae-horizon',
  colorMode: 'gradient',
  gradientStops: ['#c4b5fd', '#a78bfa', '#818cf8'],
  barCount: 72,
  intensity: 1.05,
  speed: 1.0,
  glow: 0.72,
  trail: 0,
  layerCount: 1,
  smoothness: 0.22,
  sensitivity: 0.85,
};

export function createVisualizerLayer(comp: CompSize, patch: Partial<VisualizerLayer> = {}): VisualizerLayer {
  const portrait = comp.width < comp.height;
  return {
    id: 'layer-visualizer',
    name: '비주얼라이저',
    type: 'visualizer',
    visible: true,
    locked: false,
    z: 5,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: {
      x: 0.5,
      y: 0.52,
      w: portrait ? 0.96 : 1,
      h: portrait ? 0.28 : 0.34,
      rotation: 0,
      opacity: 1,
    },
    data: { ...DEFAULT_VISUALIZER_V2 },
    ...patch,
  };
}

/**
 * Where a new VFX layer lands in the default composite order:
 * Title/Lyrics (30…40) → Foreground VFX (20…22) → Visualizer (5) →
 * Ambient VFX (4) → Background (0…1). The numbers are only a starting point —
 * a VFX layer's z is editable like every other layer's.
 */
export const DEFAULT_VFX_Z: Record<VfxKind, number> = {
  'aurora-mist': 4,
  'prism-light': 19,
  stardust: 20,
  'light-streak': 20,
  shockwave: 21,
  'lens-flare': 22,
};

/**
 * Where a new effect layer is placed and how it blends by default.
 *
 * Gate 2 moved Lens Flare out of the exact centre: a flare added on top of a
 * centred visualizer used to sit its source on the visualizer's own middle, so
 * the white core covered the ring. It now starts in the upper-right of the
 * frame, at a size that leaves the visualizer its centre.
 */
export const DEFAULT_VFX_TRANSFORM: Record<VfxKind, LayerTransform> = {
  'aurora-mist': { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 1 },
  'prism-light': { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 1 },
  stardust: { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 1 },
  'light-streak': { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 1 },
  shockwave: { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 1 },
  'lens-flare': { x: 0.72, y: 0.26, w: 0.62, h: 0.62, rotation: 0, opacity: 1 },
};

export function createVfxLayer(
  kind: VfxKind,
  comp: CompSize,
  existing: Layer[] = [],
  patch: Partial<VfxLayer> = {},
): VfxLayer {
  const offset = existing.filter((layer) => layer.type === 'vfx').length;
  void comp;
  const base: VfxLayer = {
    id: `layer-vfx-${kind}`,
    name: `${VFX_KIND_LABELS[kind]}${offset > 0 ? ` ${offset + 1}` : ''}`,
    type: 'vfx',
    visible: true,
    locked: false,
    z: DEFAULT_VFX_Z[kind],
    start: 0,
    end: 0,
    // FIX-01 — the stored blend is the blend that is actually used now. The soft
    // effects keep `screen`, every other effect keeps the additive composite it
    // has always been drawn with; other modes are real choices on top of that.
    blend: kind === 'aurora-mist' || kind === 'prism-light' ? 'screen' : 'lighter',
    transform: { ...DEFAULT_VFX_TRANSFORM[kind] },
    data: makeVfxData(kind),
  };
  // `data` is folded through the effect's defaults *after* the patch, so a
  // caller can hand over a partial VFX payload and still get every field.
  return { ...base, ...patch, data: makeVfxData(kind, patch.data ?? {}) };
}

export function createTextLayer(comp: CompSize, patch: Partial<TextLayer> = {}): TextLayer {
  const portrait = comp.width < comp.height;
  return {
    id: 'layer-title',
    name: '타이틀',
    type: 'text',
    visible: true,
    locked: false,
    z: 30,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: {
      x: portrait ? 0.5 : 0.36,
      y: portrait ? 0.8 : 0.84,
      w: portrait ? 0.84 : 0.62,
      h: 0.1,
      rotation: 0,
      opacity: 0.94,
    },
    data: {
      // FIX-09 — the default title is the bundled Pretendard, the same file the
      // render companion registers, so a title looks identical in the preview
      // and in the exported MP4. A project that already carries a family keeps
      // it: this only shapes a newly created title.
      ...DEFAULT_TEXT,
      family: 'Pretendard Variable, Pretendard, "Apple SD Gothic Neo", system-ui, sans-serif',
      size: portrait ? 44 : 52,
      weight: 600,
      align: portrait ? 'center' : 'left',
      letterSpacing: -0.4,
      lineHeight: 1.22,
      shadow: true,
      color: '#f8f6f2',
    },
    ...patch,
  };
}

export function createLyricsLayer(comp: CompSize, patch: Partial<LyricsLayer> = {}): LyricsLayer {
  const portrait = comp.width < comp.height;
  return {
    id: 'layer-lyrics',
    name: '가사',
    type: 'lyrics',
    visible: true,
    locked: false,
    z: 40,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: {
      x: portrait ? 0.5 : 0.36,
      y: portrait ? 0.89 : 0.92,
      w: portrait ? 0.84 : 0.62,
      h: 0.08,
      rotation: 0,
      opacity: 0.82,
    },
    data: {
      ...DEFAULT_LYRICS,
      family: 'Pretendard Variable, Pretendard, "Apple SD Gothic Neo", system-ui, sans-serif',
      size: portrait ? 26 : 24,
      align: portrait ? 'center' : 'left',
      weight: 500,
      lineHeight: 1.55,
      shadow: true,
      color: '#a3a8be',
      activeColor: '#f4f2ee',
    },
    ...patch,
  };
}

/** Fresh scene for an aspect ratio. */
export function createDefaultLayers(aspect: AspectId): Layer[] {
  const comp = compOf(aspect);
  return [
    createBackgroundLayer(comp),
    createArtworkLayer(comp),
    createVisualizerLayer(comp),
    createTextLayer(comp),
    createLyricsLayer(comp),
  ];
}

let layerSeq = 0;

/** New layer of a type, placed clear of the existing ones. */
export function createLayer(type: Layer['type'], aspect: AspectId, existing: Layer[] = []): Layer {
  layerSeq += 1;
  const comp = compOf(aspect);
  if (type === 'vfx') {
    const vfx = createVfxLayer('stardust', comp, existing);
    return { ...vfx, id: `layer-vfx-${Date.now().toString(36)}-${layerSeq}`, animation: {} } as Layer;
  }
  const base = createDefaultLayers(aspect).find((layer) => layer.type === type) ?? createBackgroundVideoLayer(comp);
  const offset = existing.filter((layer) => layer.type === type).length;
  // FIX-06 — a background is pinned to the canvas and to the bottom of the
  // painter order: it never takes a top z from the layers above it, and adding
  // one never nudges any layer (least of all itself) off its position.
  const background = isBackgroundType(type);
  const z = background
    ? type === 'background-video'
      ? 1
      : 0
    : existing.reduce((max, layer) => Math.max(max, layer.z), 0) + 10;
  const layer = {
    ...base,
    id: `layer-${type}-${Date.now().toString(36)}-${layerSeq}`,
    name: `${base.name}${offset > 0 ? ` ${offset + 1}` : ''}`,
    z,
    ...(background ? { locked: true } : {}),
    animation: {},
  } as Layer;
  // Nudge duplicates so they do not sit exactly on top of each other.
  if (offset > 0 && !background) {
    layer.transform = {
      ...layer.transform,
      x: Math.min(0.9, layer.transform.x + 0.03 * offset),
      y: Math.min(0.9, layer.transform.y + 0.03 * offset),
    };
  }
  return layer;
}

export function defaultTransform(): LayerTransform {
  return { x: 0.5, y: 0.5, w: 0.4, h: 0.4, rotation: 0, opacity: 1 };
}

/**
 * Layer list sorted bottom → top: backgrounds first, then z ascending (stable).
 * WO-08 — a background can never be painted over another layer.
 */
export function sortLayers(layers: Layer[]): Layer[] {
  return orderLayers(layers);
}

/** True when this layer paints a background picture (WO-08). */
export function isBackgroundLayer(layer: Layer): boolean {
  return isBackgroundType(layer.type);
}

export const LAYER_COLOR: Record<Layer['type'], string> = {
  'background-image': '#5b6bb5',
  'background-video': '#4f9bd9',
  'album-artwork': '#8f7bff',
  visualizer: '#3fe6d0',
  text: '#ffcf6b',
  lyrics: '#ff8fb1',
  vfx: '#c4b5fd',
};

/** Layer transform at a moment, animation folded in. */
export function transformAt(layer: Layer, time: number): LayerTransform {
  return evaluateTransform(layer, time);
}
