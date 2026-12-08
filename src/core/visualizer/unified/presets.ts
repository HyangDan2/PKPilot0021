/**
 * Unified visualizer — the one Preset Library and its application contract.
 *
 * The 22 looks LJÓMA ships used to be split into four generations (Classic,
 * Premium, the AE overlays, the V3 colour references), each with its own accessor
 * function, its own card list and its own way of being applied. Users do not
 * think in generations: they pick a shape and a look. This file keeps the looks,
 * tags each one with the shape it draws, and gives every caller one library,
 * one apply function and one answer to "is the layer still this preset?".
 *
 * The apply contract is the important part:
 *
 *   Default Configuration + Preset Configuration → Resolved Configuration
 *                                                 → User Customization
 *
 * Applying a preset is a *replacement of the look*, not a merge into whatever
 * the previous look left behind. A layer that had `colorRender: iridescent`,
 * a custom `gradientStops`, an AE `shader` and a `coreColor` must not keep any
 * of them when it switches to a preset that never heard of them — that residue
 * is why a switch used to show a hybrid of two looks. Transform, timeline,
 * layer identity and the analysis engine settings (FFT size, smoothing,
 * frequency band) belong to the user and the project, so they are preserved.
 */

import { DEFAULT_VISUALIZER } from '../../scene/defaults';
import type { VisualizerConfig } from '../../scene/types';
import {
  GEOMETRY_IDS,
  GEOMETRY_LABELS,
  MOTION_STYLE_LABELS,
  PALETTES,
  RENDER_STYLE_LABELS,
  clampGeometry,
  type VisualizerGeometryId,
  type VisualizerMotionStyleId,
  type VisualizerPaletteId,
  type VisualizerRenderStyleId,
} from './vocabulary';
import { resolveGeometryParams } from './contract';

// ── entry shape ────────────────────────────────────────────────────────────

export interface VisualizerPresetEntry {
  id: string;
  name: string;
  /** The look in four words: Shape · Render · Motion · Palette. */
  note: string;
  config: Partial<VisualizerConfig>;
  /**
   * Kept for the historical group accessors below. The Studio does not group by
   * it any more — the Preset Library groups by shape.
   */
  group?: 'cutting-edge' | 'premium' | 'classic' | 'creative';
}

/** The name the V2 code used for an entry. */
export type VisualizerV2Preset = VisualizerPresetEntry;

const preset = (
  id: string,
  name: string,
  geometry: VisualizerGeometryId,
  renderStyle: VisualizerRenderStyleId,
  motionStyle: VisualizerMotionStyleId,
  palette: VisualizerPaletteId,
  config: Partial<VisualizerConfig> = {},
  group: 'cutting-edge' | 'premium' | 'classic' | 'creative' = 'classic',
  /**
   * The palette name in the four-word note. A preset that carries its own
   * low-chroma stops still names a palette (the fallback), but the note should
   * say what the preset really draws — "Pale Rose", not "Sakura".
   */
  paletteLabel = PALETTES[palette].label,
): VisualizerPresetEntry => ({
  id,
  name,
  group,
  note: `${GEOMETRY_LABELS[geometry]} · ${RENDER_STYLE_LABELS[renderStyle]} · ${
    MOTION_STYLE_LABELS[motionStyle].charAt(0) + MOTION_STYLE_LABELS[motionStyle].slice(1).toLowerCase()
  } · ${paletteLabel}`,
  config: {
    // A V2 config always carries a legacy preset value so exports, template
    // compatibility and any consumer that lists "drawable" presets keep working.
    preset: 'linear',
    geometry,
    renderStyle,
    motionStyle,
    palette,
    colorMode: 'gradient',
    // A preset that names a palette must not inherit the previous preset's
    // custom stops (applying a look is a merge, not a replacement).
    gradientStops: undefined,
    // V2 draws with its own Intensity, so the analyser map sits lower: the
    // default 1.15 of the legacy presets clipped most bars to full height.
    sensitivity: 0.8,
    shader: undefined,
    ...config,
  },
});

// ── the library ────────────────────────────────────────────────────────────

export const PRESET_LIBRARY: VisualizerPresetEntry[] = [
  // ── V3 colour rendering reference designs (Gate 1 / TRACK 1) ──────────────
  // Four looks, one per colour rendering mode. Geometry, render style and motion
  // stay on the existing axes; what makes each of these a *design* is where the
  // colour comes from.
  preset(
    'chroma',
    'CHROMA',
    'circular',
    'fine-bar',
    'serene',
    'opal',
    {
      radius: 0.78,
      barCount: 192,
      barWidth: 0.62,
      barSpacing: 0.2,
      lineThickness: 0.7,
      direction: 'outward',
      intensity: 1.0,
      speed: 0.6,
      glow: 0.34,
      trail: 0.04,
      layerCount: 1,
      smoothness: 0.24,
      colorMode: 'gradient',
      colorRender: 'chromatic-spectrum',
      colorSaturation: 0.9,
      colorSpread: 1,
      colorSpeed: 0.35,
      colorAudioReactivity: 0.5,
      colorDirection: 'forward',
      glowIntensity: 1.1,
    },
    'creative',
    'Full-spectrum ring',
  ),
  preset(
    'spectra',
    'SPECTRA',
    'ribbon',
    'thin-wave',
    'dreamy',
    'aurora',
    {
      barCount: 200,
      intensity: 1.0,
      speed: 0.7,
      glow: 0.28,
      trail: 0.08,
      layerCount: 3,
      lineThickness: 0.32,
      smoothness: 0.7,
      direction: 'outward',
      colorMode: 'gradient',
      gradientStops: ['#4dffc8', '#8f7bff', '#ff7bd5'],
      colorRender: 'gradient-sweep',
      colorSaturation: 0.85,
      colorSpread: 1.2,
      colorSpeed: 0.5,
      colorAudioReactivity: 0.6,
      colorDirection: 'forward',
      glowIntensity: 1,
    },
    'creative',
    'Travelling colour wave',
  ),
  preset(
    'pulse',
    'PULSE',
    'elliptical',
    'rounded-bar',
    'powerful',
    'inferno',
    {
      radius: 0.6,
      barCount: 144,
      barWidth: 0.42,
      barSpacing: 0.3,
      cornerRadius: 1,
      lineThickness: 0.4,
      direction: 'outward',
      intensity: 1.15,
      speed: 1.0,
      glow: 0.35,
      trail: 0.06,
      layerCount: 1,
      smoothness: 0.2,
      colorMode: 'gradient',
      gradientStops: ['#ffcf6b', '#ff5f7e', '#8f7bff'],
      colorRender: 'energy-chromatic',
      colorSaturation: 0.9,
      colorSpread: 0.9,
      colorSpeed: 0.2,
      colorAudioReactivity: 1,
      glowIntensity: 1.15,
    },
    'creative',
    'FFT-driven colour',
  ),
  preset(
    'iris',
    'IRIS',
    'circular',
    'spike',
    'dramatic',
    'champagne',
    {
      radius: 0.7,
      barCount: 208,
      barWidth: 0.6,
      barSpacing: 0.18,
      lineThickness: 0.4,
      direction: 'both',
      intensity: 0.98,
      speed: 0.7,
      glow: 0.3,
      trail: 0.05,
      layerCount: 1,
      smoothness: 0.25,
      colorMode: 'gradient',
      gradientStops: ['#ffb8a2', '#e5b2ff', '#8eece2'],
      colorRender: 'iridescent',
      colorSaturation: 0.72,
      colorSpread: 1.1,
      colorSpeed: 0.3,
      colorAudioReactivity: 0.35,
      glowIntensity: 1.05,
    },
    'creative',
    'Holographic optics',
  ),

  // ── V2.4 After Effects Audio Spectrum Transparent Overlays ────────────
  preset(
    'ae-horizon',
    'AE HORIZON',
    'mirror',
    'rounded-bar',
    'bouncy',
    'cosmic',
    {
      shader: 'ae-horizon',
      barCount: 116,
      intensity: 1.05,
      speed: 1.0,
      glow: 0.72,
      trail: 0,
      colorMode: 'gradient',
      gradientStops: ['#c4b5fd', '#a78bfa', '#818cf8'],
    },
    'cutting-edge',
    'White Core · Violet Aura',
  ),
  preset(
    'ae-center',
    'AE CENTER',
    'mirror',
    'rounded-bar',
    'groovy',
    'ocean',
    {
      shader: 'ae-center',
      barCount: 116,
      intensity: 1.0,
      speed: 1.0,
      glow: 0.68,
      trail: 0,
      colorMode: 'gradient',
      gradientStops: ['#bae6fd', '#7dd3fc', '#38bdf8'],
    },
    'cutting-edge',
    'Center Mirror · Sky Aura',
  ),
  preset(
    'ae-ring',
    'AE RING',
    'circular',
    'rounded-bar',
    'bouncy',
    'sakura',
    {
      shader: 'ae-ring',
      barCount: 120,
      radius: 0.62,
      intensity: 0.9,
      speed: 1.0,
      glow: 0.68,
      trail: 0,
      colorMode: 'gradient',
      gradientStops: ['#fbcfe8', '#f9a8d4', '#f472b6'],
    },
    'cutting-edge',
    'Polar Ring · Rose Aura',
  ),
  preset(
    'ae-eclipse',
    'AE ECLIPSE',
    'elliptical',
    'rounded-bar',
    'dramatic',
    'champagne',
    {
      shader: 'ae-eclipse',
      barCount: 124,
      radius: 0.66,
      intensity: 0.85,
      speed: 1.0,
      glow: 0.7,
      trail: 0,
      asymmetry: 0.85,
      colorMode: 'gradient',
      gradientStops: ['#fef08a', '#fde047', '#f59e0b'],
    },
    'cutting-edge',
    'Tilted Orbit · Gold Aura',
  ),
  preset(
    'ae-wave',
    'AE WAVE',
    'ribbon',
    'thin-wave',
    'dreamy',
    'silk',
    {
      shader: 'ae-wave',
      barCount: 120,
      intensity: 1.0,
      speed: 0.9,
      glow: 0.65,
      trail: 0,
      colorMode: 'gradient',
      gradientStops: ['#e0e7ff', '#c4b5fd', '#93c5fd'],
    },
    'cutting-edge',
    'Analog Lines · Pastel Echo',
  ),
  preset(
    'ae-needle',
    'AE NEEDLE',
    'mirror',
    'fine-bar',
    'serene',
    'frost',
    {
      shader: 'ae-needle',
      barCount: 148,
      intensity: 1.1,
      speed: 1.0,
      glow: 0.55,
      trail: 0,
      colorMode: 'gradient',
      gradientStops: ['#ffffff', '#e0f2fe', '#bae6fd'],
    },
    'cutting-edge',
    'Hairline 1.5px · Pure White',
  ),

  // ── V2.1 premium reference designs (WO-04) ────────────────────────────
  // PURE — a white circular ring of hairline bars. Restraint is the design:
  // one thin unit width, almost no trail, a quiet glow, a slow breath.
  preset(
    'pure',
    'PURE',
    'circular',
    'fine-bar',
    'serene',
    'frost',
    {
      radius: 0.78,
      barCount: 224,
      barWidth: 0.66,
      barSpacing: 0.16,
      lineThickness: 0.42,
      direction: 'outward',
      intensity: 0.98,
      speed: 0.55,
      glow: 0.14,
      trail: 0.06,
      layerCount: 1,
      smoothness: 0.2,
      colorMode: 'gradient',
      gradientAngle: 90,
    },
    'premium',
  ),
  // SILK — many thin translucent strands flowing across the frame.
  preset(
    'silk',
    'SILK',
    'ribbon',
    'thin-wave',
    'dreamy',
    'silk',
    {
      barCount: 176,
      intensity: 0.95,
      speed: 0.55,
      glow: 0.24,
      trail: 0.28,
      layerCount: 4,
      lineThickness: 0.22,
      smoothness: 0.78,
      direction: 'outward',
      colorMode: 'gradient',
      gradientAngle: 12,
    },
    'premium',
  ),
  // PRISM — a dense elliptical ring of rounded bars that springs on the beat.
  preset(
    'prism',
    'PRISM',
    'elliptical',
    'rounded-bar',
    'bouncy',
    'prism',
    {
      radius: 0.66,
      barCount: 150,
      barWidth: 0.3,
      barSpacing: 0.42,
      cornerRadius: 1,
      lineThickness: 0.4,
      direction: 'outward',
      intensity: 1.02,
      speed: 1.05,
      glow: 0.14,
      trail: 0.08,
      layerCount: 1,
      smoothness: 0.22,
      colorMode: 'gradient',
      gradientAngle: 90,
    },
    'premium',
  ),
  // NOVA — sharp ice-blue spikes, sparkle particles, a soft halo.
  preset(
    'nova',
    'NOVA',
    'circular',
    'spike',
    'dramatic',
    'nova',
    {
      radius: 0.3,
      barCount: 192,
      barWidth: 0.6,
      barSpacing: 0.18,
      lineThickness: 0.55,
      direction: 'outward',
      intensity: 1.05,
      speed: 1.05,
      glow: 0.34,
      trail: 0.16,
      layerCount: 2,
      smoothness: 0.16,
      colorMode: 'gradient',
      gradientAngle: 90,
    },
    'premium',
  ),

  // ── the eight original looks, corrected to V2.1 (WO-06) ───────────────
  // Every one keeps its geometry, its name and the shape it is known for; only
  // the drawing unit, the colour and the motion numbers are brought to the V2.1
  // standard: hairline or refined units instead of fat bars and ribbons, a
  // low-chroma ramp, a quiet halo, and almost no echo.
  //
  // The two ring presets use `elliptical` rather than `circular` on purpose: a
  // premium hairline style on `circular` draws a true circle whatever the layer
  // box, which would shrink the ring to the box's short side. `elliptical` keeps
  // the ring following the layer box, exactly the footprint these presets had.
  //
  // Soft Breathing — a slow ring that breathes in and out of the line.
  preset(
    'soft-breathing',
    'Soft Breathing',
    'elliptical',
    'fine-bar',
    'serene',
    'silk',
    {
      radius: 0.55,
      barCount: 176,
      barWidth: 0.6,
      barSpacing: 0.16,
      lineThickness: 0.32,
      direction: 'both',
      intensity: 0.92,
      speed: 0.45,
      glow: 0.12,
      trail: 0.04,
      layerCount: 1,
      smoothness: 0.24,
      colorMode: 'gradient',
      gradientAngle: 90,
    },
  ),
  // Aurora Silk — the flowing band, now a bundle of strands in silver.
  preset(
    'aurora-silk',
    'Aurora Silk',
    'ribbon',
    'thin-wave',
    'dreamy',
    'prism',
    {
      barCount: 200,
      intensity: 0.95,
      speed: 0.6,
      glow: 0.16,
      trail: 0.06,
      layerCount: 2,
      lineThickness: 0.3,
      smoothness: 0.62,
      direction: 'outward',
      colorMode: 'gradient',
      gradientAngle: 14,
    },
  ),
  // Idol Bounce — the capsule ring, now a clean row of pale rose capsules.
  preset(
    'idol-bounce',
    'Idol Bounce',
    'elliptical',
    'rounded-bar',
    'bouncy',
    'sakura',
    {
      radius: 0.6,
      barCount: 140,
      barWidth: 0.2,
      barSpacing: 0.52,
      cornerRadius: 1,
      direction: 'outward',
      intensity: 1.02,
      speed: 1.05,
      glow: 0.12,
      trail: 0.04,
      layerCount: 1,
      smoothness: 0.22,
      colorMode: 'gradient',
      gradientAngle: 0,
      gradientStops: ['#FFFFFF', '#F7E3EC', '#DDB3C6'],
    },
    'classic',
    'Pale Rose',
  ),
  // City Groove — the mirrored row, now thin warm hairlines that sway.
  preset(
    'city-groove',
    'City Groove',
    'mirror',
    'fine-bar',
    'groovy',
    'sunset',
    {
      barCount: 128,
      barWidth: 0.46,
      barSpacing: 0.4,
      direction: 'both',
      intensity: 1,
      speed: 1,
      glow: 0.1,
      trail: 0.05,
      layerCount: 1,
      smoothness: 0.3,
      colorMode: 'cycle',
      cycleSpeed: 0.12,
      gradientStops: ['#FFFFFF', '#F4E4D2', '#D4B79B'],
    },
    'classic',
    'Warm Neutral',
  ),
  // Bass Impact — sharp pale-copper spikes; the punch stays, the fat bars go.
  preset(
    'bass-impact',
    'Bass Impact',
    'elliptical',
    'spike',
    'powerful',
    'inferno',
    {
      radius: 0.42,
      barCount: 144,
      barWidth: 0.66,
      barSpacing: 0.22,
      lineThickness: 0.5,
      direction: 'outward',
      intensity: 1.02,
      speed: 1.05,
      glow: 0.24,
      trail: 0.08,
      layerCount: 1,
      smoothness: 0.2,
      colorMode: 'gradient',
      gradientAngle: 90,
      gradientStops: ['#FFFFFF', '#F7E9DC', '#D8B79B'],
    },
    'classic',
    'Pale Copper',
  ),
  // Digital Beat — the LED grid becomes one row of small pale ice dots.
  preset(
    'digital-beat',
    'Digital Beat',
    'linear',
    'dot',
    'bouncy',
    'cosmic',
    {
      barCount: 128,
      barWidth: 0.44,
      barSpacing: 0.5,
      direction: 'outward',
      intensity: 1,
      speed: 1.15,
      glow: 0.12,
      trail: 0.04,
      layerCount: 1,
      smoothness: 0.26,
      colorMode: 'gradient',
      gradientAngle: 0,
      gradientStops: ['#FFFFFF', '#E4F3F1', '#B3D4D2'],
    },
    'classic',
    'Pale Mint',
  ),
  // Stardust — the ring of dots, now fine ice grains drifting in colour.
  preset(
    'stardust',
    'Stardust',
    'elliptical',
    'dot',
    'dreamy',
    'nova',
    {
      radius: 0.6,
      barCount: 120,
      barWidth: 0.34,
      barSpacing: 0.46,
      direction: 'both',
      intensity: 0.95,
      speed: 0.55,
      glow: 0.24,
      trail: 0.08,
      layerCount: 1,
      smoothness: 0.34,
      colorMode: 'cycle',
      cycleSpeed: 0.08,
    },
  ),
  // Cinematic Rise — the tunnel, now silver hairlines and a quiet halo.
  preset(
    'cinematic-rise',
    'Cinematic Rise',
    'tunnel',
    'line',
    'dramatic',
    'prism',
    {
      barCount: 96,
      lineThickness: 0.12,
      intensity: 1.05,
      speed: 0.6,
      glow: 0.26,
      trail: 0.1,
      layerCount: 1,
      radius: 0.3,
      direction: 'outward',
      colorMode: 'gradient',
      gradientAngle: 90,
    },
  ),
];

/** The name the V2 code used for the library. */
export const V2_PRESETS = PRESET_LIBRARY;

export function presetById(id: string): VisualizerPresetEntry | null {
  return PRESET_LIBRARY.find((item) => item.id === id) ?? null;
}

/** The name the V2 code used for the lookup. */
export const v2PresetById = presetById;

// ── shape grouping (the only grouping the Studio shows) ────────────────────

export interface PresetShapeGroup {
  shape: VisualizerGeometryId;
  label: string;
  items: VisualizerPresetEntry[];
}

/** The library grouped by the shape each look draws, in the Shape tab's order. */
export function presetShapeGroups(): PresetShapeGroup[] {
  return GEOMETRY_IDS.map((shape) => ({
    shape,
    label: GEOMETRY_LABELS[shape],
    items: PRESET_LIBRARY.filter((entry) => clampGeometry(entry.config.geometry) === shape),
  })).filter((group) => group.items.length > 0);
}

/** Every shape that draws this render style (the Shape tab's inverse lookup). */
export function shapesForStyle(style: VisualizerRenderStyleId): VisualizerGeometryId[] {
  return GEOMETRY_IDS.filter((shape) => (resolveGeometryParams({ ...DEFAULT_VISUALIZER, geometry: shape, renderStyle: style }).style === style));
}

// ── apply contract ─────────────────────────────────────────────────────────

/**
 * Fields a preset owns. Applying a preset rewrites all of them from the preset's
 * own resolved configuration, so nothing from a previous look survives.
 */
export const PRESET_LOOK_KEYS = [
  'geometry',
  'renderStyle',
  'motionStyle',
  'palette',
  'colorMode',
  'color1',
  'color2',
  'glow',
  'glowColor',
  'gradientAngle',
  'barWidth',
  'barSpacing',
  'radius',
  'barCount',
  'intensity',
  'speed',
  'trail',
  'cycleSpeed',
  'gradientStops',
  'cornerRadius',
  'direction',
  'lineThickness',
  'layerCount',
  'smoothness',
  'spectrumMap',
  'reflection',
  'peakCaps',
  'asymmetry',
  'shader',
  'coreColorMode',
  'colorRender',
  'colorSaturation',
  'colorSpread',
  'colorSpeed',
  'colorAudioReactivity',
  'colorDirection',
  'coreColor',
  'glowIntensity',
] as const;

/**
 * Fields the project and the user own. A preset application never touches them:
 * the FFT chain, the smoothing the user tuned, and the legacy drawable preset id
 * that keeps templates and exports compatible.
 */
export const PROJECT_OWNED_KEYS = [
  'preset',
  'fftSize',
  'smoothing',
  'frequencyMin',
  'frequencyMax',
  'bass',
  'mid',
  'treble',
  'style',
] as const;

/**
 * The neutral configuration a preset is laid on: the project defaults with every
 * look key at its neutral value. `undefined` means "this look does not use it",
 * which is exactly what stops a shader or a colour rendering mode from leaking
 * into the next preset.
 */
export const PRESET_LOOK_DEFAULTS: VisualizerConfig = {
  ...DEFAULT_VISUALIZER,
  preset: 'linear',
  colorMode: 'gradient',
  gradientAngle: 0,
  gradientStops: undefined,
  // Every optional look field starts absent.
  geometry: undefined,
  renderStyle: undefined,
  motionStyle: undefined,
  palette: undefined,
  intensity: undefined,
  speed: undefined,
  trail: undefined,
  cycleSpeed: undefined,
  cornerRadius: undefined,
  direction: undefined,
  lineThickness: undefined,
  layerCount: undefined,
  smoothness: undefined,
  spectrumMap: undefined,
  reflection: undefined,
  peakCaps: undefined,
  asymmetry: undefined,
  shader: undefined,
  coreColorMode: undefined,
  colorRender: undefined,
  colorSaturation: undefined,
  colorSpread: undefined,
  colorSpeed: undefined,
  colorAudioReactivity: undefined,
  colorDirection: undefined,
  coreColor: undefined,
  glowIntensity: undefined,
};

/** Default Configuration + Preset Configuration → Resolved Configuration. */
export function resolvePresetConfig(entry: VisualizerPresetEntry): VisualizerConfig {
  return { ...PRESET_LOOK_DEFAULTS, ...entry.config };
}

/**
 * Applies a preset to a layer's current data.
 *
 * Returns the whole next `VisualizerConfig` — the caller writes it in one
 * `updateLayer`, which is one undo step. Transform, timeline, identity and the
 * project-owned analysis settings are carried over untouched.
 */
export function applyVisualizerPreset(current: VisualizerConfig, entry: VisualizerPresetEntry): VisualizerConfig {
  const resolved = resolvePresetConfig(entry);
  const next: VisualizerConfig = { ...resolved };
  for (const key of PROJECT_OWNED_KEYS) {
    if (typeof current[key] !== 'undefined') {
      (next as unknown as Record<string, unknown>)[key] = current[key];
    }
  }
  // The legacy drawable id stays meaningful: a layer that had the visualizer
  // switched off stays off until its owner turns it back on.
  next.preset = current.preset === 'off' ? 'linear' : current.preset;
  return next;
}

// ── active state ───────────────────────────────────────────────────────────

const LOOK_SIGNATURE_KEYS = PRESET_LOOK_KEYS.filter((key) => key !== 'color1' && key !== 'color2' && key !== 'glowColor');

function lookValue(config: VisualizerConfig, key: (typeof PRESET_LOOK_KEYS)[number]): unknown {
  const value = (config as unknown as Record<string, unknown>)[key];
  if (Array.isArray(value)) return value.join(',');
  if (value === null) return undefined;
  return value;
}

/** A stable signature of the look fields, for comparing a layer with a preset. */
export function lookSignature(config: VisualizerConfig): string {
  return LOOK_SIGNATURE_KEYS.map((key) => `${key}=${String(lookValue(config, key))}`).join('|');
}

/** The preset this layer still looks exactly like, or `null` when it is Custom. */
export function activePresetFor(config: VisualizerConfig): VisualizerPresetEntry | null {
  if (!config.geometry) return null;
  const signature = lookSignature(config);
  return PRESET_LIBRARY.find((entry) => lookSignature(resolvePresetConfig(entry)) === signature) ?? null;
}

export type PresetStatus = 'preset' | 'custom' | 'none';

export interface PresetState {
  status: PresetStatus;
  /** The matching preset, or the one whose family the custom look started from. */
  preset: VisualizerPresetEntry | null;
}

/**
 * What the Studio shows next to the library button: the preset name while the
 * layer is untouched, `Custom` as soon as any look control moves.
 *
 * A custom look still reports the preset whose shape it shares, so the status
 * line can read `PURE · Custom` instead of losing the starting point.
 */
export function presetStateOf(config: VisualizerConfig): PresetState {
  if (!config.geometry && !config.shader) return { status: 'none', preset: null };
  const exact = activePresetFor(config);
  if (exact) return { status: 'preset', preset: exact };
  // The family is the closest look the custom state started from: the same AE
  // overlay first, then the same shape *and* style *and* motion, then the same
  // shape and style, and finally any look on the same shape.
  if (config.shader) {
    const byShader = PRESET_LIBRARY.find((entry) => entry.config.shader === config.shader);
    if (byShader) return { status: 'custom', preset: byShader };
  }
  const geometry = clampGeometry(config.geometry);
  const style = config.renderStyle;
  const motion = config.motionStyle;
  const sameShape = PRESET_LIBRARY.filter(
    (entry) => !entry.config.shader && clampGeometry(entry.config.geometry) === geometry,
  );
  const palette = config.palette;
  const family =
    sameShape.find(
      (entry) => entry.config.renderStyle === style && entry.config.motionStyle === motion && entry.config.palette === palette,
    ) ??
    sameShape.find((entry) => entry.config.renderStyle === style && entry.config.motionStyle === motion) ??
    sameShape.find((entry) => entry.config.renderStyle === style) ??
    sameShape[0] ??
    null;
  return { status: 'custom', preset: family };
}

/** The historical group accessors, kept as thin views over the one library. */
export const CUTTING_EDGE_PRESET_IDS = ['ae-horizon', 'ae-center', 'ae-ring', 'ae-eclipse', 'ae-wave', 'ae-needle'] as const;
export const CREATIVE_PRESET_IDS = ['chroma', 'spectra', 'pulse', 'iris'] as const;
export const PREMIUM_PRESET_IDS = ['pure', 'silk', 'prism', 'nova'] as const;

function byIds(ids: readonly string[]): VisualizerPresetEntry[] {
  return ids.map((id) => presetById(id)).filter((item): item is VisualizerPresetEntry => Boolean(item));
}

export function cuttingEdgePresets(): VisualizerPresetEntry[] {
  return byIds(CUTTING_EDGE_PRESET_IDS);
}

export function creativePresets(): VisualizerPresetEntry[] {
  return byIds(CREATIVE_PRESET_IDS);
}

export function premiumPresets(): VisualizerPresetEntry[] {
  return byIds(PREMIUM_PRESET_IDS);
}

export function classicPresets(): VisualizerPresetEntry[] {
  return PRESET_LIBRARY.filter((item) => item.group !== 'premium' && item.group !== 'cutting-edge' && item.group !== 'creative');
}

// ── defaults for a fresh V2 layer ──────────────────────────────────────────

/** Fields the V2 inspector writes; used to seed a legacy layer when V2 is enabled. */
export const V2_DEFAULTS: Required<
  Pick<
    VisualizerConfig,
    | 'geometry'
    | 'renderStyle'
    | 'motionStyle'
    | 'palette'
    | 'colorMode'
    | 'intensity'
    | 'speed'
    | 'trail'
    | 'cycleSpeed'
    | 'gradientStops'
    | 'cornerRadius'
    | 'direction'
    | 'lineThickness'
    | 'layerCount'
    | 'smoothness'
    | 'sensitivity'
  >
> = {
  geometry: 'linear',
  renderStyle: 'bar',
  motionStyle: 'serene',
  palette: 'frost',
  colorMode: 'gradient',
  intensity: 1,
  speed: 1,
  trail: 0.22,
  cycleSpeed: 0.2,
  gradientStops: ['#FFFFFF', '#EAF0F8', '#C9D8E8'],
  cornerRadius: 0.5,
  direction: 'outward',
  lineThickness: 0.35,
  layerCount: 1,
  smoothness: 0.45,
  sensitivity: 0.8,
};
