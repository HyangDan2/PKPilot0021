/**
 * Unified visualizer — capability resolution.
 *
 * The Studio asks one question per control: "does this control reach the picture
 * for this layer?" Before the unification the answer was written inline in the
 * Inspector as a run of `ae`, `aeRing`, `aeWave`, `radial`, `showsUnits`,
 * `showsCorners` and `supportsReflection` booleans, and the mobile Style panel
 * could disagree with the desktop panel because it computed them again.
 *
 * Here they are derived once from the resolved spec, and the four-tab Studio
 * (desktop and mobile alike) reads nothing else. A control that does not reach
 * the renderer is not offered, so the Advanced tab cannot show a slider that
 * silently does nothing.
 */

import type { VisualizerConfig } from '../../scene/types';
import { resolveVisualizerSpec, type VisualizerRendererKind, type VisualizerSpec } from './contract';
import {
  COLOR_MODE_IDS,
  GEOMETRY_FAMILY_LABELS,
  MOTION_STYLE_IDS,
  PALETTE_IDS,
  RENDER_STYLE_IDS,
  stylesFor,
  type VisualizerColorMode2,
  type VisualizerGeometryId,
  type VisualizerMotionStyleId,
  type VisualizerPaletteId,
  type VisualizerRenderStyleId,
} from './vocabulary';
import { COLOR_RENDER_IDS, type VisualizerColorRenderMode } from '../v3/colorRender';

const ringShapes: VisualizerGeometryId[] = ['circular', 'elliptical'];

/** The units that are drawn as discrete cells (width / spacing apply). */
const unitStyles: VisualizerRenderStyleId[] = ['bar', 'rounded-bar', 'block', 'dot', 'glass-blade'];
/** The styles that read the corner radius. */
const cornerStyles: VisualizerRenderStyleId[] = ['bar', 'rounded-bar', 'block'];
/** The styles that read the stroke thickness. */
const strokeStyles: VisualizerRenderStyleId[] = ['line', 'filled-wave', 'fine-bar', 'spike', 'thin-wave'];

export interface ColorControlVisibility {
  /** Custom stops (the user's own gradient) — palette ramps only. */
  customStops: boolean;
  palette: boolean;
  /** Cycle speed — the `cycle` palette mode. */
  cycleSpeed: boolean;
  saturation: boolean;
  spread: boolean;
  speed: boolean;
  direction: boolean;
  reactivity: boolean;
  glowIntensity: boolean;
  /** The AE centre line only exists on the overlay. */
  coreColorMode: boolean;
  coreColor: boolean;
}

export interface AdvancedControlVisibility {
  spectrumMap: boolean;
  direction: boolean;
  radius: boolean;
  barCount: boolean;
  barWidth: boolean;
  barSpacing: boolean;
  cornerRadius: boolean;
  lineThickness: boolean;
  reflection: boolean;
  peakCaps: boolean;
  asymmetry: boolean;
  sensitivity: boolean;
  smoothing: boolean;
  engineToggle: boolean;
}

export interface VisualizerCapabilities {
  renderer: VisualizerRendererKind;
  shape: VisualizerGeometryId | null;
  shapeFamily: string | null;
  /** Shape tab: the render styles this shape can be drawn with. */
  renderStyles: VisualizerRenderStyleId[];
  /** The four Studio tabs are always present for a V2/AE layer. */
  tabs: Array<'shape' | 'motion' | 'color' | 'advanced'>;
  motionStyles: VisualizerMotionStyleId[];
  /** Shape tab. */
  shapePicker: boolean;
  stylePicker: boolean;
  /** Motion tab: the three common controls. */
  motionControls: { intensity: boolean; speed: boolean; audioReactivity: boolean };
  /** Color tab: every colour source in one list, palette modes first. */
  colorModeOptions: Array<VisualizerColorMode2 | VisualizerColorRenderMode>;
  palettes: VisualizerPaletteId[];
  color: ColorControlVisibility;
  advanced: AdvancedControlVisibility;
  /** Notes the Studio shows instead of a control that does not apply. */
  notes: string[];
  ae: { ring: boolean; wave: boolean; shader: string | null };
}

export function visualizerCapabilities(config: VisualizerConfig): VisualizerCapabilities {
  const spec = resolveVisualizerSpec(config);
  const shape = spec.geometry;
  const ae = spec.renderer === 'ae';
  const aeRing = Boolean(ae && spec.aeParams?.ring);
  const aeWave = Boolean(ae && config.shader === 'ae-wave');
  const style = spec.geometryParams.style;
  const ringShape = Boolean(shape && ringShapes.includes(shape));

  const showsUnits = !ae && unitStyles.includes(style);
  const showsCorners = !ae && cornerStyles.includes(style);
  const showsStroke = !ae && strokeStyles.includes(style);
  // The arc and perspective sculptures take their direction from their own
  // composition, so a Direction control there would do nothing.
  const directionApplies = ae ? aeRing : Boolean(shape && shape !== 'arc' && shape !== 'perspective');
  const reflectionApplies = !ae && Boolean(shape === 'perspective' || shape === 'linear' || shape === 'mirror');
  const asymmetryApplies = ae ? config.shader === 'ae-eclipse' : Boolean(shape === 'arc' || shape === 'elliptical' || shape === 'circular');
  const pickerEligible = !ae;

  const notes: string[] = [];
  if (aeWave) notes.push('AE WAVE는 프리셋의 180샘플 3중 곡선을 그대로 씁니다 — Bar Count는 적용되지 않습니다.');
  if (ae) notes.push('AE 오버레이는 같은 FFT·Spectrum Map·Motion을 쓰고, 모양은 Shape가 아니라 프리셋이 정합니다.');
  if (ringShape && spec.spectrumMap === 'balanced' && !config.spectrumMap) {
    notes.push('원형 기본값: Balanced — 저역이 한쪽만 차지하지 않도록 고르게 반응합니다.');
  }
  if (aeRing && !config.spectrumMap) notes.push('AE 원형 기본값: Balanced + Repeated (연결부 불연속 없음).');

  return {
    renderer: spec.renderer,
    shape,
    shapeFamily: shape ? GEOMETRY_FAMILY_LABELS[shape] : null,
    renderStyles: shape && pickerEligible ? stylesFor(shape) : [],
    tabs: ['shape', 'motion', 'color', 'advanced'],
    motionStyles: MOTION_STYLE_IDS,
    shapePicker: pickerEligible,
    stylePicker: pickerEligible,
    motionControls: { intensity: true, speed: true, audioReactivity: true },
    colorModeOptions: [...COLOR_MODE_IDS, ...COLOR_RENDER_IDS],
    palettes: PALETTE_IDS,
    color: {
      customStops: !spec.colorRender && !ae ? true : !spec.colorRender,
      palette: true,
      cycleSpeed: !spec.colorRender && spec.colorMode === 'cycle',
      saturation: Boolean(spec.colorRender),
      spread: Boolean(spec.colorRender),
      speed: Boolean(spec.colorRender) && spec.colorRender !== 'energy-chromatic' && spec.colorRender !== 'chromatic-spectrum',
      direction: spec.colorRender === 'gradient-sweep',
      reactivity: Boolean(spec.colorRender) && spec.colorRender !== 'energy-chromatic',
      glowIntensity: true,
      coreColorMode: ae,
      coreColor: ae,
    },
    advanced: {
      spectrumMap: true,
      direction: directionApplies,
      radius: ae ? aeRing : ringShape,
      barCount: !aeWave,
      barWidth: showsUnits,
      barSpacing: showsUnits,
      cornerRadius: showsCorners,
      lineThickness: showsStroke,
      reflection: reflectionApplies,
      peakCaps: reflectionApplies,
      asymmetry: asymmetryApplies,
      sensitivity: true,
      smoothing: true,
      engineToggle: true,
    },
    notes,
    ae: { ring: aeRing, wave: aeWave, shader: ae ? (config.shader ?? null) : null },
  };
}

/** True when the layer draws discrete units (used by the Shape tab's preview). */
export function drawsUnits(style: VisualizerRenderStyleId | null): boolean {
  return Boolean(style && unitStyles.includes(style));
}

/** The style a shape falls back to when the requested one is impossible. */
export function fallbackStyleFor(shape: VisualizerGeometryId): VisualizerRenderStyleId {
  return RENDER_STYLE_IDS.find((style) => stylesFor(shape).includes(style)) ?? 'bar';
}

export type { VisualizerSpec };
