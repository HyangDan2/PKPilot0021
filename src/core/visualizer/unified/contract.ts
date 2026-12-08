/**
 * Unified visualizer — the Config Resolver.
 *
 * One layer reads `VisualizerConfig` and answers every question a renderer, the
 * Inspector or a QA harness may ask about it: which renderer draws this layer,
 * which shape and unit style it ends up with, what the geometry and AE drawing
 * code will actually use for width, spacing, radius, intensity, glow, trail and
 * the spectrum layout.
 *
 * Before this module the answers lived in three places — `v2Settings()` inside
 * the geometry renderer, a dozen inline `clamp(config.x ?? …)` reads inside the
 * AE renderer, and a set of ad-hoc booleans inside the Inspector — which is how
 * the same project could be drawn one way and described another. The values
 * below are the ones those call sites used, moved here unchanged, so unifying
 * the interpretation does not move a single pixel.
 */

import type { VisualizerConfig } from '../../scene/types';
import { motionProfile, type MotionProfile } from '../v2/motion';
import { resolveAeSpectrumMap, resolveSpectrumMap, type VisualizerSpectrumMapId } from '../v2/mapping';
import { isAeRing, isSupportedShader } from '../v2/shader';
import type { VisualizerShaderId } from '../../scene/types';
import { colorMode2 } from '../v2/color';
import { colorRenderMode, type VisualizerColorRenderMode } from '../v3/colorRender';
import {
  clampColorMode,
  clampDirection,
  clampGeometry,
  clampMotion,
  clampPalette,
  clampRenderStyle,
  type VisualizerBarDirection,
  type VisualizerColorMode2,
  type VisualizerGeometryId,
  type VisualizerMotionStyleId,
  type VisualizerPaletteId,
  type VisualizerRenderStyleId,
} from './vocabulary';

const clamp = (value: number, min: number, max: number) => (value < min ? min : value > max ? max : value);
const clamp01 = (value: number) => clamp(value, 0, 1);

/**
 * The numeric ranges every visualizer control is held to.
 *
 * `repairVisualizer()` (project load), the Config Resolver and the Inspector's
 * sliders all read this table, so a value the Studio can write is a value the
 * renderer accepts, and a hand-edited file cannot fall outside it.
 */
export const VISUALIZER_RANGES = {
  intensity: { min: 0, max: 3, fallback: 1 },
  speed: { min: 0.05, max: 4, fallback: 1 },
  trail: { min: 0, max: 1, fallback: 0.35 },
  cycleSpeed: { min: 0, max: 2, fallback: 0.2 },
  cornerRadius: { min: 0, max: 1, fallback: 0.5 },
  lineThickness: { min: 0.02, max: 1, fallback: 0.35 },
  layerCount: { min: 1, max: 4, fallback: 2 },
  smoothness: { min: 0, max: 1, fallback: 0.45 },
  barCount: { min: 8, max: 240, fallback: 72 },
  /** Geometry renderer: unit width as a fraction of its slot. */
  barWidth: { min: 0.04, max: 1, fallback: 0.6 },
  /** Geometry renderer: gap between units as a fraction of the slot. */
  barSpacing: { min: 0, max: 0.95, fallback: 0.3 },
  /** Ring radius as a fraction of the elliptical extent (geometry). */
  radius: { min: 0.05, max: 0.95, fallback: 0.5 },
  /** Ring radius (AE overlay). */
  aeRadius: { min: 0.05, max: 0.95, fallback: 0.45 },
  /** AE overlay intensity is capped tighter than the geometry engine's. */
  aeIntensity: { min: 0.2, max: 2.5, fallback: 1 },
  /** AE overlay glow / trail defaults differ from the geometry engine's. */
  aeGlow: { min: 0, max: 1, fallback: 0.62 },
} as const;

export function clampVisualizerNumber(
  value: unknown,
  range: { min: number; max: number; fallback: number },
): number {
  const number = typeof value === 'number' && Number.isFinite(value) ? value : range.fallback;
  return Math.min(range.max, Math.max(range.min, number));
}

// ── geometry renderer parameters ───────────────────────────────────────────

export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface GeometryParams {
  geometry: VisualizerGeometryId;
  style: VisualizerRenderStyleId;
  direction: VisualizerBarDirection;
  /** Unit width as a fraction of its slot. */
  barWidth: number;
  /** Gap between units as a fraction of the slot. */
  barSpacing: number;
  /** Corner radius as a fraction of the unit's half width. */
  cornerRadius: number;
  /** Stroke width as a fraction of the slot (line styles). */
  lineThickness: number;
  /** Ring radius as a fraction of the elliptical extent. */
  radius: number;
  /** Mirror floor reflection intensity 0…1 (V2.2). */
  reflection: number;
  /** Floating luminous peak-hold caps (V2.2). */
  peakCaps: boolean;
  /** Directional asymmetry 0…1 for orbits & arcs (V2.2). */
  asymmetry: number;
}

/** The name the geometry renderer used before the unification. */
export type V2Settings = GeometryParams;

export function resolveGeometryParams(config: VisualizerConfig): GeometryParams {
  const geometry = clampGeometry(config.geometry) ?? 'linear';
  return {
    geometry,
    style: clampRenderStyle(geometry, config.renderStyle),
    direction: clampDirection(config.direction),
    barWidth: clamp(config.barWidth ?? 0.6, VISUALIZER_RANGES.barWidth.min, VISUALIZER_RANGES.barWidth.max),
    barSpacing: clamp(config.barSpacing ?? 0.3, VISUALIZER_RANGES.barSpacing.min, VISUALIZER_RANGES.barSpacing.max),
    cornerRadius: clamp(config.cornerRadius ?? 0.5, VISUALIZER_RANGES.cornerRadius.min, VISUALIZER_RANGES.cornerRadius.max),
    lineThickness: clamp(config.lineThickness ?? 0.35, VISUALIZER_RANGES.lineThickness.min, VISUALIZER_RANGES.lineThickness.max),
    radius: clamp(config.radius ?? 0.5, VISUALIZER_RANGES.radius.min, VISUALIZER_RANGES.radius.max),
    reflection: clamp01(config.reflection ?? (geometry === 'perspective' ? 0.5 : 0)),
    peakCaps: Boolean(config.peakCaps),
    asymmetry: clamp01(config.asymmetry ?? (geometry === 'arc' ? 0.8 : 0)),
  };
}

/** The name the renderer and `extent.ts` used before the unification. */
export const v2Settings = resolveGeometryParams;

/** Ring styles that belong to the V2.1 reference designs (true-circle rings). */
export const PREMIUM_RING_STYLES: VisualizerRenderStyleId[] = ['fine-bar', 'spike', 'thin-wave'];

/**
 * True when this geometry + style pair draws a true circle instead of a ring
 * that follows the layer box. Circular keeps the premium ring styles on a
 * circle whatever the box, which is why PURE / NOVA stay round on a wide layer.
 */
export function isTrueCircleRing(geometry: VisualizerGeometryId, style: VisualizerRenderStyleId): boolean {
  return geometry === 'circular' && PREMIUM_RING_STYLES.includes(style);
}

// ── AE overlay parameters ──────────────────────────────────────────────────

export interface AeParams {
  shader: VisualizerShaderId;
  ring: boolean;
  /** Requested unit count (`barCount`), before the shader's own limits. */
  countRequest: number;
  radius: number;
  /**
   * The AE layout reads the direction value as stored — an unknown string falls
   * back to `outward` rather than being clamped to the nearest known value, so
   * an old file draws what it always drew.
   */
  direction: string;
  /** Stored asymmetry (the shader decides whether it applies it). */
  asymmetry: number;
  intensity: number;
  glow: number;
  speed: number;
  trail: number;
  geometry: VisualizerGeometryId | null;
}

export function isAeConfig(config: VisualizerConfig): boolean {
  return Boolean(config.shader && isSupportedShader(config.shader));
}

export function resolveAeParams(config: VisualizerConfig): AeParams {
  const shader = (config.shader && isSupportedShader(config.shader) ? config.shader : 'ae-horizon') as VisualizerShaderId;
  const fallback = shader === 'ae-needle' ? 148 : isAeRing(shader) ? 120 : 116;
  return {
    shader,
    ring: isAeRing(shader),
    countRequest: Math.round(config.barCount ?? fallback),
    radius: clamp(config.radius ?? 0.45, VISUALIZER_RANGES.aeRadius.min, VISUALIZER_RANGES.aeRadius.max),
    direction: config.direction ?? 'outward',
    asymmetry: typeof config.asymmetry === 'number' && Number.isFinite(config.asymmetry) ? config.asymmetry : 0.85,
    intensity: clamp(config.intensity ?? 1, VISUALIZER_RANGES.aeIntensity.min, VISUALIZER_RANGES.aeIntensity.max),
    glow: clamp01(config.glow ?? VISUALIZER_RANGES.aeGlow.fallback),
    speed: clamp(config.speed ?? 1, VISUALIZER_RANGES.speed.min, VISUALIZER_RANGES.speed.max),
    trail: clamp01(config.trail ?? motionProfile(config).trail),
    geometry: clampGeometry(config.geometry),
  };
}

// ── the resolved spec ──────────────────────────────────────────────────────

export type VisualizerRendererKind = 'legacy' | 'geometry' | 'ae';

/**
 * Everything one layer resolves to, once.
 *
 * The Studio reads it to decide which controls to show, the pipeline reads it to
 * draw, and the preset contract reads it to tell whether the layer still looks
 * like the preset it came from. One object, one interpretation.
 */
export interface VisualizerSpec {
  renderer: VisualizerRendererKind;
  /** `null` for a legacy (Phase A/B) layer, which the old renderer draws. */
  geometry: VisualizerGeometryId | null;
  style: VisualizerRenderStyleId | null;
  motion: VisualizerMotionStyleId;
  profile: MotionProfile;
  palette: VisualizerPaletteId;
  colorMode: VisualizerColorMode2;
  colorRender: VisualizerColorRenderMode | null;
  /** The spectrum layout the active renderer actually uses. */
  spectrumMap: VisualizerSpectrumMapId;
  intensity: number;
  speed: number;
  trail: number;
  /** Strands / depth layers the shape is drawn with. */
  strands: number;
  /** True when the field wraps (every shape except the rows and the sculptures). */
  wrap: boolean;
  geometryParams: GeometryParams;
  aeParams: AeParams | null;
  /** Analysis settings the FFT chain reads. */
  analysis: {
    fftSize: number;
    sensitivity: number;
    smoothing: number;
    frequencyMin: number;
    frequencyMax: number;
  };
}

export function resolveVisualizerSpec(config: VisualizerConfig): VisualizerSpec {
  const geometry = clampGeometry(config.geometry);
  const ae = isAeConfig(config);
  const geometryParams = resolveGeometryParams(config);
  const profile = motionProfile(config);
  const strands = Math.round(clamp(config.layerCount ?? profile.layers, VISUALIZER_RANGES.layerCount.min, VISUALIZER_RANGES.layerCount.max));
  return {
    renderer: ae ? 'ae' : geometry ? 'geometry' : 'legacy',
    geometry,
    style: geometry ? geometryParams.style : null,
    motion: clampMotion(config.motionStyle),
    profile,
    palette: clampPalette(config.palette),
    colorMode: clampColorMode(config.colorMode),
    colorRender: colorRenderMode(config),
    spectrumMap: ae ? resolveAeSpectrumMap(geometry, config.spectrumMap) : resolveSpectrumMap(geometry, config.spectrumMap),
    intensity: clamp(config.intensity ?? 1, 0, VISUALIZER_RANGES.intensity.max),
    speed: clamp(config.speed ?? 1, VISUALIZER_RANGES.speed.min, VISUALIZER_RANGES.speed.max),
    trail: clamp01(config.trail ?? profile.trail),
    strands,
    wrap: geometry !== 'linear' && geometry !== 'mirror' && geometry !== 'arc' && geometry !== 'perspective',
    geometryParams,
    aeParams: ae ? resolveAeParams(config) : null,
    analysis: {
      fftSize: config.fftSize,
      sensitivity: config.sensitivity,
      smoothing: config.smoothing,
      frequencyMin: config.frequencyMin,
      frequencyMax: config.frequencyMax,
    },
  };
}

/** True when a config asks for the V3 colour rendering layer. */
export function hasColorRender(config: VisualizerConfig): boolean {
  return colorRenderMode(config) !== null;
}

/** True when the layer paints `solid` (one colour) rather than a ramp. */
export function isSolidColor(config: VisualizerConfig): boolean {
  return colorMode2(config) === 'solid';
}
