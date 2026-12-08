/**
 * Scene model — every visible element of a LJÓMA video is a layer.
 *
 * The whole scene is JSON-serialisable and is the single source of truth for
 * both the preview canvas and (Phase C) the offline frame renderer. Geometry is
 * stored relative to the composition so a project renders identically at
 * 1080p and 4K: `x`/`y` are the layer centre as a fraction of composition
 * width/height, `w`/`h` are fractions of composition width/height.
 *
 * Phase B adds, in schema order: keyframe animation on every transform
 * property, a scene-wide deterministic effects stack, richer typography and
 * LRC lyric styling, and a video background layer.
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

export type LayerType =
  | 'background-image'
  | 'background-video'
  | 'album-artwork'
  | 'visualizer'
  | 'text'
  | 'lyrics'
  | 'vfx';

export const LAYER_TYPE_LABEL: Record<LayerType, string> = {
  'background-image': '배경 이미지',
  'background-video': '배경 영상',
  'album-artwork': '앨범 아트워크',
  visualizer: '비주얼라이저',
  text: '텍스트',
  lyrics: '가사',
  vfx: 'VFX',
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

// ── keyframe animation (B-01) ──────────────────────────────────────────────

/** Scene properties a keyframe can drive. */
export type TransformKey = 'x' | 'y' | 'w' | 'h' | 'rotation' | 'opacity';

export const TRANSFORM_KEYS: TransformKey[] = ['x', 'y', 'w', 'h', 'rotation', 'opacity'];

export const TRANSFORM_LABEL: Record<TransformKey, string> = {
  x: 'X',
  y: 'Y',
  w: 'W',
  h: 'H',
  rotation: '회전',
  opacity: '불투명도',
};

export const TRANSFORM_UNIT: Record<TransformKey, string> = {
  x: '%',
  y: '%',
  w: '%',
  h: '%',
  rotation: '°',
  opacity: '',
};

export type KeyframeEasing = 'linear' | 'ease-in-out';

export interface Keyframe {
  id: string;
  /** Seconds on the master timeline. */
  time: number;
  value: number;
  easing: KeyframeEasing;
}

/** Keyframes per animated property; a missing property keeps its static value. */
export type LayerAnimation = Partial<Record<TransformKey, Keyframe[]>>;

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
  /** Phase B: keyframed transform properties. */
  animation?: LayerAnimation;
}

export interface GradientSpec {
  from: string;
  to: string;
  angle: number;
}

/**
 * How a picture fills its box. `cover` fills and may overflow, `crop` fills and
 * is clipped to the box, `contain` letterboxes and `stretch` distorts.
 */
export type MediaFit = 'cover' | 'contain' | 'stretch' | 'crop';

export const MEDIA_FITS: MediaFit[] = ['cover', 'contain', 'crop', 'stretch'];

export interface BackgroundData {
  kind: 'gradient' | 'image';
  gradient: GradientSpec;
  imageUrl: string | null;
  fit: MediaFit;
  blur: number;
  /** Darkening overlay 0…1 drawn over the picture. */
  dim: number;
  /**
   * Cover Layout — the six background presentations are one named mode on top
   * of the numbers below, so the Studio can show which look is active and a
   * preset can be recognised again after a save/load.
   */
  coverMode?: CoverBackgroundMode;
  /** Cover Layout — flat colour wash over the backdrop. */
  tint?: string;
  /** Cover Layout — tint strength 0…1. */
  tintOpacity?: number;
  /** Cover Layout — darkening towards the corners, 0…1. */
  vignette?: number;
  /** Cover Layout — bottom-up scrim that protects a lower text block, 0…1. */
  scrim?: number;
  /** Cover Layout — dim a bright backdrop enough for text to stay readable. */
  readability?: boolean;
  /** Cover Layout — what the presentation treats as its picture. */
  coverSource?: CoverBackdropSource;
  /**
   * Picture brightness multiplier (1 = unchanged). Optional so every project
   * written before it keeps rendering exactly as it did.
   */
  brightness?: number;
  /** Content pan within the layer box, as a fraction of the box (-1…1). */
  offsetX?: number;
  offsetY?: number;
  /** Content zoom on top of `fit` (1 = the fit as-is). */
  zoom?: number;
}

export interface BackgroundVideoData {
  /** Data URL, object URL or media-folder file name of the chosen clip. */
  videoUrl: string | null;
  fileName: string | null;
  fit: MediaFit;
  blur: number;
  dim: number;
  /** Cover Layout presentation, exactly as on a still backdrop. */
  coverMode?: CoverBackgroundMode;
  tint?: string;
  tintOpacity?: number;
  vignette?: number;
  scrim?: number;
  readability?: boolean;
  coverSource?: CoverBackdropSource;
  /** Picture brightness multiplier (1 = unchanged); optional for old files. */
  brightness?: number;
  /** Content pan within the layer box, as a fraction of the box (-1…1). */
  offsetX?: number;
  offsetY?: number;
  /** Content zoom on top of `fit` (1 = the fit as-is). */
  zoom?: number;
  /** The clip's own audio track is never used; the mix is the only audio. */
  muted: boolean;
  loop: boolean;
  /** Seconds added to the master clock when sampling the video. */
  syncOffset: number;
  /** First second of the file the layer plays (RC2). */
  trimStart: number;
  /** Last second of the file the layer plays; 0 or past the end = file end. */
  trimEnd: number;
  /** 1 = real time; 0.5 = half speed; 2 = double speed (RC2). */
  playbackRate: number;
}

export interface ArtworkFrame {
  fit: 'cover' | 'contain';
  radius: number;
  shadow: boolean;
  /**
   * The original three frame ids stay exactly as they were drawn; the six
   * Cover Layout frames are additive looks on the same artwork layer.
   */
  frame: 'none' | 'card' | 'vinyl' | CoverFrameStyle;
  /** Cover Layout — hairline weight in composition px (thin border). */
  borderWidth?: number;
  /** Cover Layout — 0…1, soft shadow strength. */
  shadowIntensity?: number;
  /** Cover Layout — frame breathing room around the picture, composition px. */
  padding?: number;
  /** Cover Layout — glow colour of the glow frame. */
  glowColor?: string;
}

export type VisualizerPresetId =
  | 'off'
  | 'linear'
  | 'circular'
  | 'mirrored'
  | 'waveform'
  | 'progress'
  | 'dots'
  | 'orbit'
  | 'blocks';

export const VISUALIZER_LABELS: Record<VisualizerPresetId, string> = {
  off: 'OFF',
  linear: 'Linear Spectrum',
  circular: 'Circular Spectrum',
  mirrored: 'Mirrored Spectrum',
  waveform: 'Audio Waveform',
  progress: 'Minimal Progress Bar',
  dots: 'Dot Matrix Spectrum',
  orbit: 'Dual Orbit Spectrum',
  blocks: 'LED Block Spectrum',
};

export const VISUALIZER_PRESETS: VisualizerPresetId[] = [
  'linear',
  'mirrored',
  'blocks',
  'dots',
  'circular',
  'orbit',
  'waveform',
  'progress',
  'off',
];

export interface VisualizerConfig {
  preset: VisualizerPresetId;
  fftSize: number;
  sensitivity: number;
  smoothing: number;
  frequencyMin: number;
  frequencyMax: number;
  colorMode: 'solid' | 'gradient' | 'cycle';
  color1: string;
  color2: string;
  glow: number;
  glowColor: string;
  gradientAngle: number;
  barWidth: number;
  barSpacing: number;
  radius: number;
  barCount: number;
  style: 'bars' | 'dots' | 'outline';
  bass: number;
  mid: number;
  treble: number;

  // ── V2 engine ────────────────────────────────────────────────────────────
  // Every V2 field is optional: a project without `geometry` is drawn by the
  // Phase A/B renderer exactly as before, so saved projects and the eight
  // Phase B templates keep their look until their owner opts in.
  /** Set → this layer is drawn by `drawVisualizerV2`. */
  geometry?: 'circular' | 'elliptical' | 'linear' | 'mirror' | 'ribbon' | 'liquid' | 'tunnel' | 'arc' | 'perspective';
  renderStyle?:
    | 'bar'
    | 'rounded-bar'
    | 'block'
    | 'dot'
    | 'line'
    | 'filled-wave'
    | 'fine-bar'
    | 'spike'
    | 'thin-wave'
    | 'glass-blade';
  motionStyle?: 'serene' | 'dreamy' | 'bouncy' | 'groovy' | 'powerful' | 'dramatic';
  /** Named palette for the colour system. */
  palette?:
    | 'frost'
    | 'silk'
    | 'prism'
    | 'nova'
    | 'opal'
    | 'kinetix'
    | 'champagne'
    | 'aurora'
    | 'sunset'
    | 'ocean'
    | 'sakura'
    | 'inferno'
    | 'cosmic';
  /** Overall energy multiplier (V2). */
  intensity?: number;
  /** Motion speed multiplier (V2). */
  speed?: number;
  /** Afterimage / echo amount 0…1 (V2). */
  trail?: number;
  /** Palette cycle speed in cycles per second (V2 `cycle` colour mode). */
  cycleSpeed?: number;
  /** Custom gradient stops when the palette is overridden (2–4 hex colours). */
  gradientStops?: string[];
  /** Corner radius as a fraction of the unit width (bar / rounded-bar / block). */
  cornerRadius?: number;
  direction?: 'inward' | 'outward' | 'both';
  /** Stroke width as a fraction of the unit slot (line styles). */
  lineThickness?: number;
  /** Moving layers drawn behind the main shape (1–4). */
  layerCount?: number;
  /** Spatial smoothing of the bar field 0…1 (V2). */
  smoothness?: number;
  /**
   * How the analysed spectrum is laid out on the shape (V2.1 / WO-06).
   * Absent = the geometry's default: `balanced` for the ring shapes, `raw` for
   * every other shape, so a row or ribbon layer keeps the picture it had.
   */
  spectrumMap?: 'raw' | 'balanced' | 'symmetric' | 'repeated';
  /** Floor mirror reflection intensity 0…1 (V2.2: linear, mirror, perspective). */
  reflection?: number;
  /** Floating luminous peak-hold caps above bars (V2.2). */
  peakCaps?: boolean;
  /** Directional asymmetry 0…1 for tilted orbits / sculpted arcs (V2.2: ECLIPSE, OPAL). */
  asymmetry?: number;
  /** V2.3 WebGL2 optical shader mode (overrides geometric bars when set). */
  shader?: VisualizerShaderId;
  /**
   * V2.4.1 (FIX-03) — the colour of the AE overlay's centre line.
   * Absent = `white`, the look every project saved before this option has.
   * `palette` follows the layer's Colour Mode, so the overlay reads in colour
   * even with the glow turned off.
   */
  coreColorMode?: 'white' | 'palette';

  // ── V3 colour rendering (Gate 1 / TRACK 1) ────────────────────────────────
  // One more optional axis on top of the V2 engine: when `colorRender` is
  // absent the layer draws exactly the picture it drew before V3, so every
  // saved project and every existing preset is untouched.
  /** Which of the four colour rendering modes paints the units. */
  colorRender?: 'chromatic-spectrum' | 'gradient-sweep' | 'energy-chromatic' | 'iridescent';
  /** Chroma of the rendered colour 0…1. */
  colorSaturation?: number;
  /** Colour field span / band count 0…2. */
  colorSpread?: number;
  /** Cycles per second of the travelling colour field 0…2. */
  colorSpeed?: number;
  /** How much the FFT amplitude lifts brightness and chroma 0…1. */
  colorAudioReactivity?: number;
  /** Direction of the travelling band. */
  colorDirection?: 'forward' | 'reverse' | 'pingpong';
  /** User's own core colour (hex). Absent = `coreColorMode`. */
  coreColor?: string;
  /** Bloom multiplier independent of the geometry's own glow 0…2. */
  glowIntensity?: number;
}

export type VisualizerShaderId =
  | 'ae-horizon'
  | 'ae-center'
  | 'ae-ring'
  | 'ae-eclipse'
  | 'ae-wave'
  | 'ae-needle';

export type CoverTextRole = 'title' | 'subtitle' | 'meta';

export type CoverBackgroundMode =
  | 'original'
  | 'blurred'
  | 'dimmed'
  | 'tinted'
  | 'blurred-dimmed'
  | 'blurred-cover';

/** What a backdrop presentation treats as its picture. */
export type CoverBackdropSource = 'own' | 'artwork';

export type CoverFrameStyle =
  | 'plain-square'
  | 'rounded-cover'
  | 'thin-border'
  | 'soft-shadow'
  | 'glass-frame'
  | 'glow-frame';

export interface TextData {
  content: string;
  /** Cover Layout — which of the three typography roles this layer is. */
  role?: CoverTextRole;
  family: string;
  size: number;
  weight: number;
  align: 'left' | 'center' | 'right';
  color: string;
  letterSpacing: number;
  lineHeight: number;
  shadow: boolean;
  outline: boolean;
  outlineColor: string;
  /** Rounded background plate behind the paragraph. */
  box: boolean;
  boxColor: string;
  boxOpacity: number;
  boxPadding: number;
  boxRadius: number;
  uppercase: boolean;
}

export type LyricsTransition = 'fade' | 'scroll';

/**
 * Cover-integrated lyric layouts (WO — Cover Layout Lyrics Integration).
 *
 * The value is stored on the layer so a project remembers which presentation
 * authored its numbers; the numbers themselves are ordinary `LyricsData`, so
 * every build — old or new — draws exactly what was saved.
 */
export type LyricsPresentationId = 'minimal-caption' | 'lyric-focus' | 'scrolling' | 'cinematic';

export interface LyricsData {
  family: string;
  size: number;
  align: 'left' | 'center' | 'right';
  color: string;
  activeColor: string;
  /** Lines shown around the active one (0 = active line only). */
  contextLines: number;
  shadow: boolean;
  outline: boolean;
  outlineColor: string;
  /** fade = crossfade in place, scroll = slide the block up a line. */
  transition: LyricsTransition;
  /** Seconds of crossfade at a line change. */
  crossfade: number;
  box: boolean;
  boxColor: string;
  boxOpacity: number;
  boxPadding: number;
  boxRadius: number;
  weight: number;
  lineHeight: number;
  uppercase: boolean;
  /** Placeholder when the track has no LRC file. */
  fallback: string;
  /** Cover presentation that last authored this style (absent on legacy layers). */
  presentation?: LyricsPresentationId | null;
  /** Keep type family, weight, spacing and colours in step with the cover Title. */
  followCover?: boolean;
  /** Letter spacing in px (0/absent = the engine's own). */
  letterSpacing?: number;
  /** Opacity of the previous/next lines (0…1). 0.72 when absent. */
  contextOpacity?: number;
  /** Neighbour lines are drawn at this fraction of the active line's size. */
  contextScale?: number;
  /**
   * Keep every drawn row inside the layer box: wrap long lines to its width and
   * drop context rows that would overflow its height. Off (absent) on layers
   * made before the cover integration, which keep their own rhythm.
   */
  fitToBox?: boolean;
}

export interface BackgroundLayer extends LayerBase {
  type: 'background-image';
  data: BackgroundData;
}

export interface BackgroundVideoLayer extends LayerBase {
  type: 'background-video';
  data: BackgroundVideoData;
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

// ── VFX layers (Gate 1 / TRACK 2, Phase 1) ─────────────────────────────────
// A VFX layer is an independent layer like any other: it has a z position (so
// the default stack Title → Foreground VFX → Visualizer → Ambient VFX →
// Background is just an order of z values), a transform, a timeline range, an
// opacity and a blend mode. Its own data only says *which* effect and how much.

/**
 * Phase 1: Stardust, Lens Flare, Aurora Mist.
 * Phase 2 (Gate 2): Shockwave, Light Streak, Prism Light.
 */
export type VfxKind =
  | 'stardust'
  | 'lens-flare'
  | 'aurora-mist'
  | 'shockwave'
  | 'light-streak'
  | 'prism-light';

export interface VfxData {
  kind: VfxKind;
  /** Overall strength 0…2. */
  intensity: number;
  /** How many particles / ghosts / bands 0…1. */
  density: number;
  /** Drift / rotation speed 0…3. */
  speed: number;
  /** Size multiplier 0.2…3. */
  scale: number;
  /** Drift / flare axis in degrees 0…360. */
  direction: number;
  /** Primary colour. */
  color: string;
  /** Secondary colour (aurora mist, lens flare ghosts). */
  color2: string;
  /** Follow the analysed bass/treble. */
  audioReactive: boolean;
  /** Audio sensitivity 0…2. */
  sensitivity: number;
  /** Deterministic seed — the same seed and time always draw the same field. */
  seed: number;
}

export interface VfxLayer extends LayerBase {
  type: 'vfx';
  data: VfxData;
}

export type Layer = BackgroundLayer | BackgroundVideoLayer | ArtworkLayer | VisualizerLayer | TextLayer | LyricsLayer | VfxLayer;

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

export function isBackgroundVideoLayer(layer: Layer): layer is BackgroundVideoLayer {
  return layer.type === 'background-video';
}

export function isArtworkLayer(layer: Layer): layer is ArtworkLayer {
  return layer.type === 'album-artwork';
}

export function isVfxLayer(layer: Layer): layer is VfxLayer {
  return layer.type === 'vfx';
}

// ── visual effects engine (B-05) ───────────────────────────────────────────

export interface RainEffect {
  enabled: boolean;
  /** Drops per 1000 px of composition width. */
  density: number;
  /** Degrees from vertical; negative leans left. */
  angle: number;
  /** px per second at 1080p. */
  speed: number;
  opacity: number;
  color: string;
}

export interface SnowEffect {
  enabled: boolean;
  density: number;
  speed: number;
  size: number;
  opacity: number;
  color: string;
  /** Horizontal sway in px. */
  drift: number;
}

export interface ParticleEffect {
  enabled: boolean;
  count: number;
  size: number;
  speed: number;
  color: string;
  /** 0…1: how much the particles react to bass. */
  reactive: number;
}

export interface GrainEffect {
  enabled: boolean;
  /** 0…1 */
  amount: number;
}

export interface GlowEffect {
  enabled: boolean;
  color: string;
  amount: number;
}

export interface VignetteEffect {
  enabled: boolean;
  amount: number;
  color: string;
}

export interface KenBurnsEffect {
  enabled: boolean;
  zoomFrom: number;
  zoomTo: number;
  /** -1…1 of composition width/height over the run. */
  panX: number;
  panY: number;
}

export interface ReactiveZoomEffect {
  enabled: boolean;
  amount: number;
}

/**
 * Scene-wide effects. Every effect is a pure function of (time, seed, config),
 * so the preview and the Phase C offline renderer draw identical frames.
 */
export interface EffectsConfig {
  /** Deterministic random seed for rain, snow, particles and grain. */
  seed: number;
  rain: RainEffect;
  snow: SnowEffect;
  particles: ParticleEffect;
  grain: GrainEffect;
  glow: GlowEffect;
  vignette: VignetteEffect;
  kenBurns: KenBurnsEffect;
  reactiveZoom: ReactiveZoomEffect;
}

export type EffectGroupId = 'rain' | 'snow' | 'particles' | 'grain' | 'glow' | 'vignette' | 'kenBurns' | 'reactiveZoom';
