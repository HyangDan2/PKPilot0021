/**
 * Scene model — every visible element of a LJÓMA video is a layer.
 *
 * The whole scene is JSON-serialisable and is the single source of truth for
 * both the preview canvas and (Phase C) the offline frame renderer. Geometry is
 * stored relative to the composition so a project renders identically at
 * 1080p and 4K: `x`/`y` are the layer centre as a fraction of composition
 * width/height, `w`/`h` are fractions of composition width/height.
 */

export type AspectId = '16:9' | '9:16' | '1:1';

export interface AspectSpec {
  id: AspectId;
  label: string;
  width: number;
  height: number;
}

export const ASPECTS: Record<AspectId, AspectSpec> = {
  '16:9': { id: '16:9', label: '16:9 · 1920×1080', width: 1920, height: 1080 },
  '9:16': { id: '9:16', label: '9:16 · 1080×1920', width: 1080, height: 1920 },
  '1:1': { id: '1:1', label: '1:1 · 1080×1080', width: 1080, height: 1080 },
};

export const ASPECT_IDS: AspectId[] = ['16:9', '9:16', '1:1'];

export type FrameRate = 24 | 30 | 60;
export const FRAME_RATES: FrameRate[] = [24, 30, 60];

export type BlendMode =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'lighter'
  | 'soft-light'
  | 'difference'
  | 'color-dodge';

export const BLEND_MODES: BlendMode[] = [
  'normal',
  'multiply',
  'screen',
  'overlay',
  'lighter',
  'soft-light',
  'difference',
  'color-dodge',
];

export type LayerType = 'background-image' | 'album-artwork' | 'visualizer' | 'text' | 'lyrics';

export const LAYER_TYPE_LABEL: Record<LayerType, string> = {
  'background-image': '배경 이미지',
  'album-artwork': '앨범 아트워크',
  visualizer: '비주얼라이저',
  text: '텍스트',
  lyrics: '가사',
};

/** Common transform, expressed in composition fractions. */
export interface LayerTransform {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Degrees, clockwise. */
  rotation: number;
  opacity: number;
}

export interface LayerBase {
  id: string;
  name: string;
  type: LayerType;
  visible: boolean;
  locked: boolean;
  /** Painter order; higher draws later. */
  z: number;
  /** Seconds on the master timeline (audio is the master clock). */
  start: number;
  end: number;
  blend: BlendMode;
  transform: LayerTransform;
}

export interface GradientSpec {
  from: string;
  to: string;
  angle: number;
}

export interface BackgroundData {
  kind: 'gradient' | 'image';
  gradient: GradientSpec;
  imageUrl: string | null;
  fit: 'cover' | 'contain' | 'stretch';
  blur: number;
  dim: number;
}

export interface ArtworkFrame {
  fit: 'cover' | 'contain';
  radius: number;
  shadow: boolean;
  frame: 'none' | 'card' | 'vinyl';
}

export interface VisualizerConfig {
  preset: VisualizerPresetId;
  fftSize: number;
  sensitivity: number;
  smoothing: number;
  frequencyMin: number;
  frequencyMax: number;
  colorMode: 'solid' | 'gradient';
  color1: string;
  color2: string;
  glow: number;
  barWidth: number;
  barSpacing: number;
  radius: number;
  bass: number;
  mid: number;
  treble: number;
}

export interface TextData {
  content: string;
  family: string;
  size: number;
  weight: number;
  align: 'left' | 'center' | 'right';
  color: string;
  letterSpacing: number;
  lineHeight: number;
  shadow: boolean;
  outline: boolean;
}

export interface LyricsData {
  family: string;
  size: number;
  align: 'left' | 'center' | 'right';
  color: string;
  activeColor: string;
  /** Lines shown around the active one (0 = active line only). */
  contextLines: number;
  shadow: boolean;
}

export type VisualizerPresetId = 'off' | 'linear' | 'circular' | 'mirrored' | 'waveform' | 'progress';

export const VISUALIZER_LABELS: Record<VisualizerPresetId, string> = {
  off: 'OFF',
  linear: 'Linear Spectrum',
  circular: 'Circular Spectrum',
  mirrored: 'Mirrored Spectrum',
  waveform: 'Audio Waveform',
  progress: 'Minimal Progress Bar',
};

export interface BackgroundLayer extends LayerBase {
  type: 'background-image';
  data: BackgroundData;
}

export interface ArtworkLayer extends LayerBase {
  type: 'album-artwork';
  data: ArtworkFrame;
}

export interface VisualizerLayer extends LayerBase {
  type: 'visualizer';
  data: VisualizerConfig;
}

export interface TextLayer extends LayerBase {
  type: 'text';
  data: TextData;
}

export interface LyricsLayer extends LayerBase {
  type: 'lyrics';
  data: LyricsData;
}

export type Layer = BackgroundLayer | ArtworkLayer | VisualizerLayer | TextLayer | LyricsLayer;

export function isVisualizerLayer(layer: Layer): layer is VisualizerLayer {
  return layer.type === 'visualizer';
}

export function isTextLayer(layer: Layer): layer is TextLayer {
  return layer.type === 'text';
}

export function isLyricsLayer(layer: Layer): layer is LyricsLayer {
  return layer.type === 'lyrics';
}

export function isBackgroundLayer(layer: Layer): layer is BackgroundLayer {
  return layer.type === 'background-image';
}

export function isArtworkLayer(layer: Layer): layer is ArtworkLayer {
  return layer.type === 'album-artwork';
}
