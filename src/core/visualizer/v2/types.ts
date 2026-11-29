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

export type VisualizerGeometryId = 'circular' | 'elliptical' | 'linear' | 'mirror' | 'ribbon' | 'liquid' | 'tunnel';

export type VisualizerRenderStyleId = 'bar' | 'rounded-bar' | 'block' | 'dot' | 'line' | 'filled-wave';

export type VisualizerMotionStyleId = 'serene' | 'dreamy' | 'bouncy' | 'groovy' | 'powerful' | 'dramatic';

export type VisualizerPaletteId = 'aurora' | 'sunset' | 'ocean' | 'sakura' | 'inferno' | 'cosmic';

/** V2 colour modes. `solid`/`gradient` reuse the Phase B field values. */
export type VisualizerColorMode2 = 'solid' | 'gradient' | 'cycle';

export type VisualizerBarDirection = 'inward' | 'outward' | 'both';

export const GEOMETRY_IDS: VisualizerGeometryId[] = ['circular', 'elliptical', 'linear', 'mirror', 'ribbon', 'liquid', 'tunnel'];

export const GEOMETRY_LABELS: Record<VisualizerGeometryId, string> = {
  circular: 'Circular',
  elliptical: 'Elliptical',
  linear: 'Linear',
  mirror: 'Mirror',
  ribbon: 'Ribbon',
  liquid: 'Liquid',
  tunnel: 'Tunnel',
};

export const GEOMETRY_NOTES: Record<VisualizerGeometryId, string> = {
  circular: '원형 링 주위로 방사',
  elliptical: '가로·세로·회전을 따로 쓰는 타원 링',
  linear: '한 줄 스펙트럼',
  mirror: '가운데를 기준으로 위아래 대칭',
  ribbon: '흐르는 리본 띠',
  liquid: '물결치는 액체 형태',
  tunnel: '중심으로 이어지는 원근 링',
};

export const RENDER_STYLE_IDS: VisualizerRenderStyleId[] = ['bar', 'rounded-bar', 'block', 'dot', 'line', 'filled-wave'];

export const RENDER_STYLE_LABELS: Record<VisualizerRenderStyleId, string> = {
  bar: 'Bar',
  'rounded-bar': 'Rounded Bar',
  block: 'Block',
  dot: 'Dot',
  line: 'Line',
  'filled-wave': 'Filled Wave',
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

export const PALETTE_IDS: VisualizerPaletteId[] = ['aurora', 'sunset', 'ocean', 'sakura', 'inferno', 'cosmic'];

export interface PaletteSpec {
  id: VisualizerPaletteId;
  label: string;
  /** Two to four hex stops, dark → light as authored. */
  stops: [string, string, string];
}

export const PALETTES: Record<VisualizerPaletteId, PaletteSpec> = {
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
  gradient: 'Gradient',
  cycle: 'Dynamic Color Cycle',
};

export const BAR_DIRECTION_IDS: VisualizerBarDirection[] = ['outward', 'inward', 'both'];

export const BAR_DIRECTION_LABELS: Record<VisualizerBarDirection, string> = {
  outward: 'Outward',
  inward: 'Inward',
  both: 'Both',
};

/**
 * WO-02 matrix: which render styles a geometry supports.
 * Linear and mirror are horizontal rows, the ring geometries carry every style,
 * the flowing shapes read as line/filled-wave and the tunnel as dot/line/filled.
 */
export const RENDER_MATRIX: Record<VisualizerGeometryId, VisualizerRenderStyleId[]> = {
  circular: ['bar', 'rounded-bar', 'block', 'dot', 'line', 'filled-wave'],
  elliptical: ['bar', 'rounded-bar', 'block', 'dot', 'line', 'filled-wave'],
  linear: ['bar', 'rounded-bar', 'block', 'dot', 'line', 'filled-wave'],
  mirror: ['bar', 'rounded-bar', 'block', 'dot', 'line', 'filled-wave'],
  ribbon: ['line', 'filled-wave'],
  liquid: ['line', 'filled-wave'],
  tunnel: ['dot', 'line', 'filled-wave'],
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
}

const preset = (
  id: string,
  name: string,
  geometry: VisualizerGeometryId,
  renderStyle: VisualizerRenderStyleId,
  motionStyle: VisualizerMotionStyleId,
  palette: VisualizerPaletteId,
  config: Partial<VisualizerConfig> = {},
): VisualizerV2Preset => ({
  id,
  name,
  note: `${GEOMETRY_LABELS[geometry]} · ${RENDER_STYLE_LABELS[renderStyle]} · ${
    MOTION_STYLE_LABELS[motionStyle].charAt(0) + MOTION_STYLE_LABELS[motionStyle].slice(1).toLowerCase()
  } · ${PALETTES[palette].label}`,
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
    ...config,
  },
});

export const V2_PRESETS: VisualizerV2Preset[] = [
  preset('soft-breathing', 'Soft Breathing', 'circular', 'line', 'serene', 'ocean', {
    radius: 0.55,
    barCount: 96,
    lineThickness: 0.34,
    intensity: 0.95,
    speed: 0.55,
    glow: 0.5,
    trail: 0.4,
    layerCount: 2,
    barWidth: 0.5,
    barSpacing: 0.3,
    direction: 'outward',
    colorMode: 'cycle',
    cycleSpeed: 0.16,
  }),
  preset('aurora-silk', 'Aurora Silk', 'ribbon', 'filled-wave', 'dreamy', 'aurora', {
    barCount: 128,
    intensity: 1,
    speed: 0.7,
    glow: 0.62,
    trail: 0.55,
    layerCount: 3,
    barWidth: 0.55,
    barSpacing: 0.25,
    smoothness: 0.7,
    colorMode: 'gradient',
    gradientAngle: 12,
    gradientStops: ['#4DFFC8', '#8F7BFF', '#FF7BD5'],
  }),
  preset('idol-bounce', 'Idol Bounce', 'elliptical', 'rounded-bar', 'bouncy', 'sakura', {
    radius: 0.62,
    barCount: 64,
    barWidth: 0.72,
    barSpacing: 0.24,
    cornerRadius: 0.9,
    direction: 'outward',
    intensity: 1.05,
    speed: 1.15,
    glow: 0.55,
    trail: 0.2,
    layerCount: 1,
    colorMode: 'gradient',
    gradientAngle: 0,
  }),
  preset('city-groove', 'City Groove', 'mirror', 'bar', 'groovy', 'sunset', {
    barCount: 64,
    barWidth: 0.58,
    barSpacing: 0.34,
    direction: 'both',
    intensity: 1,
    speed: 1,
    glow: 0.45,
    trail: 0.3,
    layerCount: 2,
    colorMode: 'cycle',
    cycleSpeed: 0.22,
  }),
  preset('bass-impact', 'Bass Impact', 'circular', 'bar', 'powerful', 'inferno', {
    radius: 0.42,
    barCount: 72,
    barWidth: 0.7,
    barSpacing: 0.2,
    direction: 'outward',
    intensity: 1.15,
    speed: 1.1,
    glow: 0.7,
    trail: 0.25,
    layerCount: 1,
    colorMode: 'gradient',
    gradientAngle: 90,
    gradientStops: ['#FFD54A', '#FF3B1F', '#FF8A00'],
  }),
  preset('digital-beat', 'Digital Beat', 'linear', 'block', 'bouncy', 'cosmic', {
    barCount: 48,
    barWidth: 0.62,
    barSpacing: 0.36,
    direction: 'outward',
    intensity: 1,
    speed: 1.2,
    glow: 0.4,
    trail: 0.15,
    layerCount: 1,
    colorMode: 'gradient',
    gradientAngle: 0,
  }),
  preset('stardust', 'Stardust', 'elliptical', 'dot', 'dreamy', 'cosmic', {
    radius: 0.58,
    barCount: 96,
    barWidth: 0.62,
    barSpacing: 0.2,
    direction: 'both',
    intensity: 0.95,
    speed: 0.6,
    glow: 0.8,
    trail: 0.5,
    layerCount: 3,
    colorMode: 'cycle',
    cycleSpeed: 0.12,
  }),
  preset('cinematic-rise', 'Cinematic Rise', 'tunnel', 'line', 'dramatic', 'aurora', {
    barCount: 64,
    lineThickness: 0.3,
    intensity: 1.1,
    speed: 0.65,
    glow: 0.7,
    trail: 0.55,
    layerCount: 3,
    radius: 0.3,
    colorMode: 'gradient',
    gradientAngle: 90,
  }),
];

export function v2PresetById(id: string): VisualizerV2Preset | null {
  return V2_PRESETS.find((item) => item.id === id) ?? null;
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
  palette: 'aurora',
  colorMode: 'gradient',
  intensity: 1,
  speed: 1,
  trail: 0.35,
  cycleSpeed: 0.2,
  gradientStops: ['#4DFFC8', '#8F7BFF', '#FF7BD5'],
  cornerRadius: 0.5,
  direction: 'outward',
  lineThickness: 0.35,
  layerCount: 2,
  smoothness: 0.45,
  sensitivity: 0.8,
};
