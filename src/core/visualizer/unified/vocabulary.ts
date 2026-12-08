/**
 * Unified visualizer — the shared vocabulary.
 *
 * Every engine generation LJÓMA has shipped reads its shapes, render styles,
 * motion styles, palettes and colour modes from here. Before the unification
 * this table lived inside `visualizer/v2/types.ts`, which is why the AE overlay,
 * the geometric engine and the V3 colour layer each carried their own copy of a
 * label list, a clamp and a compatibility matrix.
 *
 * Nothing in this file knows how to draw. It is data plus the clamps that keep a
 * hand-edited project file from reaching a renderer with an impossible value, so
 * the Studio, the preview, the offline renderer and the Unit tests all read the
 * same table.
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

/** One family name per shape, used by the Shape tab and the Preset Library. */
export const GEOMETRY_FAMILY_LABELS: Record<VisualizerGeometryId, string> = {
  circular: 'Ring',
  elliptical: 'Ellipse',
  linear: 'Row',
  mirror: 'Mirrored Row',
  ribbon: 'Flow',
  liquid: 'Flow',
  tunnel: 'Depth',
  arc: 'Sculpture',
  perspective: 'Depth',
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
 * V2.2 style matrix: which render styles a geometry supports.
 *
 * This is the one place the Shape tab, the capability resolver and the renderer
 * consult, so a Shape can never offer a Render Style its drawing code would
 * silently clamp away.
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
