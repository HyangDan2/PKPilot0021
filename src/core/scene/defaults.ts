import {
  ASPECTS,
  type AspectId,
  type ArtworkLayer,
  type BackgroundLayer,
  type Layer,
  type LayerTransform,
  type LyricsLayer,
  type TextLayer,
  type VisualizerConfig,
  type VisualizerLayer,
} from './types';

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
  barWidth: 0.62,
  barSpacing: 0.38,
  radius: 0.45,
  bass: 1.1,
  mid: 1,
  treble: 0.95,
};

export function createBackgroundLayer(_comp: CompSize, patch: Partial<BackgroundLayer> = {}): BackgroundLayer {
  return {
    id: 'layer-background',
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
      gradient: { from: '#151a3a', to: '#05060d', angle: 140 },
      imageUrl: null,
      fit: 'cover',
      blur: 0,
      dim: 0.12,
    },
    ...patch,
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

export function createVisualizerLayer(comp: CompSize, patch: Partial<VisualizerLayer> = {}): VisualizerLayer {
  const portrait = comp.width < comp.height;
  return {
    id: 'layer-visualizer',
    name: '비주얼라이저',
    type: 'visualizer',
    visible: true,
    locked: false,
    z: 20,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: {
      x: 0.5,
      y: portrait ? 0.72 : 0.76,
      w: portrait ? 0.86 : 0.84,
      h: portrait ? 0.16 : 0.17,
      rotation: 0,
      opacity: 1,
    },
    data: { ...DEFAULT_VISUALIZER },
    ...patch,
  };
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
    transform: { x: 0.5, y: portrait ? 0.09 : 0.1, w: 0.8, h: 0.1, rotation: 0, opacity: 1 },
    data: {
      content: '{{title}}',
      family: 'Pretendard, "Noto Sans KR", system-ui, sans-serif',
      size: portrait ? 64 : 72,
      weight: 700,
      align: 'center',
      color: '#f4f6ff',
      letterSpacing: -0.5,
      lineHeight: 1.2,
      shadow: true,
      outline: false,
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
      x: 0.5,
      y: portrait ? 0.9 : 0.93,
      w: portrait ? 0.88 : 0.76,
      h: portrait ? 0.11 : 0.1,
      rotation: 0,
      opacity: 1,
    },
    data: {
      family: 'Pretendard, "Noto Sans KR", system-ui, sans-serif',
      size: portrait ? 40 : 36,
      align: 'center',
      color: '#8b93b8',
      activeColor: '#ffffff',
      contextLines: 1,
      shadow: true,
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
  const base = createDefaultLayers(aspect).find((layer) => layer.type === type);
  if (!base) throw new Error(`unknown layer type: ${type}`);
  const z = existing.reduce((max, layer) => Math.max(max, layer.z), 0) + 10;
  const offset = existing.filter((layer) => layer.type === type).length;
  const layer = {
    ...base,
    id: `layer-${type}-${Date.now().toString(36)}-${layerSeq}`,
    name: `${base.name}${offset > 0 ? ` ${offset + 1}` : ''}`,
    z,
  } as Layer;
  // Nudge duplicates so they do not sit exactly on top of each other.
  if (offset > 0) {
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

/** Layer list sorted bottom → top (z ascending, stable). */
export function sortLayers(layers: Layer[]): Layer[] {
  return layers
    .map((layer, index) => ({ layer, index }))
    .sort((a, b) => a.layer.z - b.layer.z || a.index - b.index)
    .map((entry) => entry.layer);
}

export const LAYER_COLOR: Record<Layer['type'], string> = {
  'background-image': '#5b6bb5',
  'album-artwork': '#8f7bff',
  visualizer: '#3fe6d0',
  text: '#ffcf6b',
  lyrics: '#ff8fb1',
};
