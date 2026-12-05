/**
 * Visualizer engine V2 — vocabulary (WO-01 … WO-06).
 *
 * V2 does not replace the Phase A/B presets: a project that has no `geometry`
 * keeps the legacy renderer byte for byte. A project that carries a `geometry`
 * is drawn by `drawVisualizerV2`, which composes three independent axes —
 * geometry (where the energy sits), render style (what each unit looks like)
 * and motion style (how it moves over time) — plus the dynamic colour system.
 *
 * Everything here is data: no DOM, no canvas, no randomness — so the Unit
 * tests, the preview and the offline renderer read the same table.
 */

import type { VisualizerConfig } from '../../scene/types';

export type VisualizerGeometryId =
  | 'circular'
  | 'elliptical'
  | 'linear'
  | 'mirror'
  | 'ribbon'
  | 'liquid'
  | 'tunnel'
  | 'arc'
  | 'perspective';

export type VisualizerRenderStyleId =
  | 'bar'
  | 'rounded-bar'
  | 'block'
  | 'dot'
  | 'line'
  | 'filled-wave'
  // V2.1 premium styles — the reference designs of WO-04.
  | 'fine-bar'
  | 'spike'
  | 'thin-wave'
  // V2.2 cutting-edge editorial style — frosted translucent pastel blades.
  | 'glass-blade';

export type VisualizerMotionStyleId = 'serene' | 'dreamy' | 'bouncy' | 'groovy' | 'powerful' | 'dramatic';

/**
 * Named colour ramps. The `premium` ramps sit at the head of the list:
 * white/silver/ice plus fluid iridescent pastel tones (OPAL, KINETIX, CHAMPAGNE).
 */
export type VisualizerPaletteId =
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

/** V2 colour modes. `solid`/`gradient` reuse the Phase B field values. */
export type VisualizerColorMode2 = 'solid' | 'gradient' | 'cycle';

/**
 * Where the AE overlay's centre line takes its colour from (V2.4.1 / FIX-03).
 * `white` is the look every project saved before the option has, so an absent
 * value must always mean `white`.
 */
export type VisualizerCoreColorMode = 'white' | 'palette';

export type VisualizerBarDirection = 'inward' | 'outward' | 'both';

export const GEOMETRY_IDS: VisualizerGeometryId[] = [
  'circular',
  'elliptical',
  'linear',
  'mirror',
  'ribbon',
  'liquid',
  'tunnel',
  'arc',
  'perspective',
];

export const GEOMETRY_LABELS: Record<VisualizerGeometryId, string> = {
  circular: 'Circular',
  elliptical: 'Elliptical',
  linear: 'Linear',
  mirror: 'Mirror',
  ribbon: 'Ribbon',
  liquid: 'Liquid',
  tunnel: 'Tunnel',
  arc: 'Sculpted Arc',
  perspective: 'Perspective Plane',
};

export const GEOMETRY_NOTES: Record<VisualizerGeometryId, string> = {
  circular: '원형 링 주위로 방사',
  elliptical: '가로·세로·회전·비대칭을 쓰는 타원 링',
  linear: '한 줄 스펙트럼',
  mirror: '가운데를 기준으로 위아래 대칭',
  ribbon: '흐르는 리본 띠',
  liquid: '물결치는 액체 형태',
  tunnel: '중심으로 이어지는 원근 링',
  arc: '좌측에서 우측으로 유려하게 흩어지는 비대칭 곡선 조형 (OPAL)',
  perspective: '좌측 전경에서 우측 소실점으로 뻗는 3D 대각선 원근 평면 (KINETIX)',
};

export const RENDER_STYLE_IDS: VisualizerRenderStyleId[] = [
  'bar',
  'rounded-bar',
  'block',
  'dot',
  'line',
  'filled-wave',
  'fine-bar',
  'spike',
  'thin-wave',
  'glass-blade',
];

export const RENDER_STYLE_LABELS: Record<VisualizerRenderStyleId, string> = {
  bar: 'Bar',
  'rounded-bar': 'Rounded Bar',
  block: 'Block',
  dot: 'Dot',
  line: 'Line',
  'filled-wave': 'Filled Wave',
  'fine-bar': 'Fine Bar',
  spike: 'Spike',
  'thin-wave': 'Thin Wave',
  'glass-blade': 'Glass Blade',
};

export const RENDER_STYLE_NOTES: Partial<Record<VisualizerRenderStyleId, string>> = {
  'fine-bar': '머리카락 굵기의 촘촘한 Bar — PURE',
  spike: '끝이 뾰족한 방사 스파이크 — NOVA / ECLIPSE',
  'thin-wave': '여러 가닥의 얇은 곡선 — SILK',
  'glass-blade': '반투명 유리 질감과 하이라이트 엣지를 가진 테이퍼드 블레이드 — OPAL / KINETIX',
};

export const MOTION_STYLE_IDS: VisualizerMotionStyleId[] = ['serene', 'dreamy', 'bouncy', 'groovy', 'powerful', 'dramatic'];

export const MOTION_STYLE_LABELS: Record<VisualizerMotionStyleId, string> = {
  serene: 'SERENE',
  dreamy: 'DREAMY',
  bouncy: 'BOUNCY',
  groovy: 'GROOVY',
  powerful: 'POWERFUL',
  dramatic: 'DRAMATIC',
};

export const MOTION_STYLE_NOTES: Record<VisualizerMotionStyleId, string> = {
  serene: '느린 호흡 · 부드러운 잔상',
  dreamy: '몽환적인 다중 레이어',
  bouncy: '짧은 반동과 탄성',
  groovy: '좌우로 흐르는 그루브',
  powerful: '강한 타격 · 낮은 잔향',
  dramatic: '느린 상승 · 큰 스웰',
};

export const PALETTE_IDS: VisualizerPaletteId[] = [
  'frost',
  'silk',
  'prism',
  'nova',
  'opal',
  'kinetix',
  'champagne',
  'aurora',
  'sunset',
  'ocean',
  'sakura',
  'inferno',
  'cosmic',
];

export interface PaletteSpec {
  id: VisualizerPaletteId;
  label: string;
  /** Three hex stops, authored for smooth iridescent progression. */
  stops: [string, string, string];
  /** True for the white / low-chroma / iridescent pastel ramps of V2.1 & V2.2. */
  premium?: boolean;
}

export const PALETTES: Record<VisualizerPaletteId, PaletteSpec> = {
  // Premium ramps: white core, silver, ice blue, pale lavender, and V2.2 iridescent pastels.
  frost: { id: 'frost', label: 'Frost · White', premium: true, stops: ['#FFFFFF', '#F4F7FB', '#D6E0EC'] },
  silk: { id: 'silk', label: 'Silk · Lavender', premium: true, stops: ['#FAF7FF', '#E4DCF6', '#C7D9F2'] },
  prism: { id: 'prism', label: 'Prism · Silver', premium: true, stops: ['#FFFFFF', '#E6EDF6', '#B9CADF'] },
  nova: { id: 'nova', label: 'Nova · Ice', premium: true, stops: ['#FFFFFF', '#E4F2FF', '#9FCBF7'] },
  opal: { id: 'opal', label: 'Opal · Iridescent', premium: true, stops: ['#FFB8A2', '#E5B2FF', '#8EECE2'] },
  kinetix: { id: 'kinetix', label: 'Kinetix · Pastel', premium: true, stops: ['#F78F9C', '#FFEBC2', '#7CE8DC'] },
  champagne: { id: 'champagne', label: 'Champagne · Pearl', premium: true, stops: ['#FFC2B0', '#DFB8FF', '#9BE8F0'] },
  aurora: { id: 'aurora', label: 'Aurora', stops: ['#4DFFC8', '#8F7BFF', '#FF7BD5'] },
  sunset: { id: 'sunset', label: 'Sunset', stops: ['#FF9A3C', '#FF5F7E', '#D62BB0'] },
  ocean: { id: 'ocean', label: 'Ocean', stops: ['#2F8BFF', '#35E0FF', '#EAF7FF'] },
  sakura: { id: 'sakura', label: 'Sakura', stops: ['#FFE1EC', '#FFB7CE', '#FF8FB3'] },
  inferno: { id: 'inferno', label: 'Inferno', stops: ['#FF3B1F', '#FF8A00', '#FFD54A'] },
  cosmic: { id: 'cosmic', label: 'Cosmic', stops: ['#7B5CFF', '#4A8BFF', '#C46BFF'] },
};

export const COLOR_MODE_IDS: VisualizerColorMode2[] = ['solid', 'gradient', 'cycle'];

export const COLOR_MODE_LABELS: Record<VisualizerColorMode2, string> = {
  solid: 'Single Color',
  gradient: 'Spatial Gradient',
  cycle: 'Dynamic Color Cycle',
};

export const CORE_COLOR_IDS: VisualizerCoreColorMode[] = ['white', 'palette'];

export const CORE_COLOR_LABELS: Record<VisualizerCoreColorMode, string> = {
  white: 'White (기본)',
  palette: 'Follow Palette',
};

export const BAR_DIRECTION_IDS: VisualizerBarDirection[] = ['outward', 'inward', 'both'];

export const BAR_DIRECTION_LABELS: Record<VisualizerBarDirection, string> = {
  outward: 'Outward',
  inward: 'Inward',
  both: 'Both',
};

/**
 * WO-02 + V2.2 matrix: which render styles a geometry supports.
 */
export const RENDER_MATRIX: Record<VisualizerGeometryId, VisualizerRenderStyleId[]> = {
  circular: ['bar', 'rounded-bar', 'block', 'dot', 'line', 'filled-wave', 'fine-bar', 'spike', 'thin-wave', 'glass-blade'],
  elliptical: ['bar', 'rounded-bar', 'block', 'dot', 'line', 'filled-wave', 'fine-bar', 'spike', 'thin-wave', 'glass-blade'],
  linear: ['bar', 'rounded-bar', 'block', 'dot', 'line', 'filled-wave', 'fine-bar', 'spike', 'glass-blade'],
  mirror: ['bar', 'rounded-bar', 'block', 'dot', 'line', 'filled-wave', 'fine-bar', 'spike', 'glass-blade'],
  ribbon: ['line', 'filled-wave', 'thin-wave'],
  liquid: ['line', 'filled-wave', 'thin-wave'],
  tunnel: ['dot', 'line', 'filled-wave'],
  arc: ['glass-blade', 'fine-bar', 'spike', 'thin-wave'],
  perspective: ['glass-blade', 'bar', 'rounded-bar', 'fine-bar', 'line'],
};

/** Styles a geometry may use, in matrix order. */
export function stylesFor(geometry: VisualizerGeometryId): VisualizerRenderStyleId[] {
  return RENDER_MATRIX[geometry] ?? RENDER_MATRIX.circular;
}

/** The requested style when the matrix allows it, else the geometry's first. */
export function clampRenderStyle(
  geometry: VisualizerGeometryId,
  style: VisualizerRenderStyleId | undefined,
): VisualizerRenderStyleId {
  const allowed = stylesFor(geometry);
  return style && allowed.includes(style) ? style : allowed[0];
}

export function clampGeometry(value: string | undefined): VisualizerGeometryId | null {
  return value && (GEOMETRY_IDS as string[]).includes(value) ? (value as VisualizerGeometryId) : null;
}

export function clampMotion(value: string | undefined): VisualizerMotionStyleId {
  return value && (MOTION_STYLE_IDS as string[]).includes(value) ? (value as VisualizerMotionStyleId) : 'serene';
}

export function clampPalette(value: string | undefined): VisualizerPaletteId {
  return value && (PALETTE_IDS as string[]).includes(value) ? (value as VisualizerPaletteId) : 'aurora';
}

export function clampColorMode(value: string | undefined): VisualizerColorMode2 {
  return value === 'solid' || value === 'cycle' || value === 'gradient' ? value : 'gradient';
}

/** Absent or unknown means `white` — the look every earlier project draws. */
export function clampCoreColorMode(value: string | undefined): VisualizerCoreColorMode {
  return value === 'palette' ? 'palette' : 'white';
}

export function clampDirection(value: string | undefined): VisualizerBarDirection {
  return value && (BAR_DIRECTION_IDS as string[]).includes(value) ? (value as VisualizerBarDirection) : 'outward';
}

/** True when the layer is drawn by the V2 engine. */
export function isVisualizerV2(config: Pick<VisualizerConfig, 'geometry'>): boolean {
  return Boolean(config.geometry);
}

// ── WO-06 built-in presets ─────────────────────────────────────────────────

export interface VisualizerV2Preset {
  id: string;
  name: string;
  /** The V2 look in four words: Geometry · Render · Motion · Palette. */
  note: string;
  config: Partial<VisualizerConfig>;
  /**
   * `creative` marks the V3 colour-rendering reference designs (CHROMA /
   * SPECTRA / PULSE / IRIS).
   */
  group?: 'cutting-edge' | 'premium' | 'classic' | 'creative';
}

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
): VisualizerV2Preset => ({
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

export const V2_PRESETS: VisualizerV2Preset[] = [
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
      lineThickness: 0.42,
      direction: 'outward',
      intensity: 1.0,
      speed: 0.6,
      glow: 0.22,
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

export function v2PresetById(id: string): VisualizerV2Preset | null {
  return V2_PRESETS.find((item) => item.id === id) ?? null;
}

/** V2.4 After Effects Audio Spectrum transparent overlay designs. */
export const CUTTING_EDGE_PRESET_IDS = [
  'ae-horizon',
  'ae-center',
  'ae-ring',
  'ae-eclipse',
  'ae-wave',
  'ae-needle',
] as const;

export function cuttingEdgePresets(): VisualizerV2Preset[] {
  return CUTTING_EDGE_PRESET_IDS.map((id) => v2PresetById(id)).filter((item): item is VisualizerV2Preset => Boolean(item));
}

/** V3 colour rendering reference designs (Gate 1). */
export const CREATIVE_PRESET_IDS = ['chroma', 'spectra', 'pulse', 'iris'] as const;

export function creativePresets(): VisualizerV2Preset[] {
  return CREATIVE_PRESET_IDS.map((id) => v2PresetById(id)).filter((item): item is VisualizerV2Preset => Boolean(item));
}

/** The four V2.1 reference designs, in the order the work order lists them. */
export const PREMIUM_PRESET_IDS = ['pure', 'silk', 'prism', 'nova'] as const;

export function premiumPresets(): VisualizerV2Preset[] {
  return PREMIUM_PRESET_IDS.map((id) => v2PresetById(id)).filter((item): item is VisualizerV2Preset => Boolean(item));
}

export function classicPresets(): VisualizerV2Preset[] {
  return V2_PRESETS.filter((item) => item.group !== 'premium' && item.group !== 'cutting-edge' && item.group !== 'creative');
}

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
