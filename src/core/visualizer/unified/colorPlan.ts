/**
 * Unified visualizer — the colour plan.
 *
 * One colour decision per frame, read by every renderer. The geometric engine
 * and the AE overlay used to ask the same questions in different words (paint
 * vs `unitColorizer`, `haloColorFor` vs a lifted ramp midpoint, `solidColor`
 * repeated in three drawing functions), which is how a layer could show the
 * palette in the ring and the V3 field on the overlay in the same frame.
 *
 * The maths is not re-implemented here: `v2/color.ts` owns the palette ramp and
 * `v3/colorRender.ts` owns the four colour rendering modes, and both are reused
 * byte for byte. What this module removes is the *interpretation* spread across
 * call sites — it decides once which of them is in play, and hands the result to
 * the renderers so they only draw.
 */

import type { VisualizerConfig } from '../../scene/types';
import {
  haloColorFor,
  paintForV2,
  rampOffset,
  coreStops,
  colorMode2,
  coreColorFor,
  glowColorAt,
  sampleRamp,
  solidColor,
  rampColorAt,
  type Paint,
  type PaintRect,
} from '../v2/color';
import {
  colorRenderMode,
  glowIntensityOf,
  unitColorizer,
  type UnitColorFn,
  type VisualizerColorRenderMode,
} from '../v3/colorRender';
import type { VisualizerColorMode2, VisualizerGeometryId } from './vocabulary';
import { mixHex } from '../v2/color';

export interface ColorPlan {
  /** The V3 colour rendering mode, or `null` when the palette ramp paints. */
  renderMode: VisualizerColorRenderMode | null;
  /** The palette colour mode in play (solid / gradient / cycle). */
  paletteMode: VisualizerColorMode2;
  /** The ramp stops in play: the user's own, else the palette (lifted when premium). */
  stops: string[];
  /** Ramp position at this frame (0 for a fixed gradient, moving for a cycle). */
  offset: number;
  /** Axis of the spatial ramp for row shapes. */
  gradientAngle: number;
  /** Per-unit colour for a V3 mode, else `null` (the single paint is used). */
  unitColor: UnitColorFn | null;
  /** The paint a shape is stroked / filled with. */
  paint(ctx: CanvasRenderingContext2D, rect: PaintRect, geometry: VisualizerGeometryId): Paint;
  /** One flat colour for stroked / filled units that must not vary inside a shape. */
  solidAt(time: number): string;
  /** Colour of the palette ramp at `u` along the shape. */
  rampAt(u: number): string;
  /**
   * The palette ramp at `u` as the shape lays it out (the gradient axis
   * included). The AE wave's echo lines read this, so they keep the tilt the
   * spatial gradient gives them.
   */
  paletteAt(u: number, time: number): string;
  /** Colour at `u` along the shape: the V3 field when set, else the ramp. */
  at(u: number, energy: number): string;
  /** The aura / halo colour at `u` (the palette ramp, never the core colour). */
  haloAt(u: number, time: number): string;
  /** The frame's halo colour — what the bloom pass is tinted with. */
  haloColor: string;
  /** The AE overlay's centre line. */
  coreAt(u: number, time: number): string;
  /** Bloom multiplier from the colour system (V3 Glow Intensity). */
  glowIntensity: number;
}

/**
 * Resolves the colour plan for a frame.
 *
 * `time` is the frame clock: a cycle ramp and a travelling V3 field are pure
 * functions of it, so the preview and the export agree.
 */
export function resolveColorPlan(config: VisualizerConfig, time: number): ColorPlan {
  const renderMode = colorRenderMode(config);
  const unitColor = unitColorizer(config, time);
  const paletteMode = colorMode2(config);
  const stops = coreStops(config);
  const offset = rampOffset(config, time);
  const haloColor = unitColor ? mixHex(unitColor(0.5, 0.55), '#FFFFFF', 0.2) : haloColorFor(config, time);
  return {
    renderMode,
    paletteMode,
    stops,
    offset,
    gradientAngle: config.gradientAngle ?? 0,
    unitColor,
    paint: (ctx, rect, geometry) => paintForV2(ctx, config, rect, time, geometry),
    solidAt: () => solidColor(config, time),
    rampAt: (u) => sampleRamp(stops, offset + u),
    paletteAt: (u, at) => rampColorAt(config, u, at),
    at: (u, energy) => (unitColor ? unitColor(u, energy) : sampleRamp(stops, offset + u)),
    haloAt: (u) => (unitColor ? mixHex(unitColor(u, 0), '#FFFFFF', 0.2) : glowColorAt(config, u, time)),
    haloColor,
    coreAt: (u) => coreColorFor(config, u, time),
    glowIntensity: glowIntensityOf(config),
  };
}

/**
 * The paint a shape is drawn with on one pass.
 *
 * A solid layer paints every pass with one colour; a gradient or cycle layer
 * paints every pass with the same gradient, which is what the renderer did
 * before the unification when it skipped the gradient on echo passes.
 */
export function paintForPass(plan: ColorPlan, ctx: CanvasRenderingContext2D, rect: PaintRect, geometry: VisualizerGeometryId): Paint {
  return plan.paint(ctx, rect, geometry);
}

/** Short description of the colour source, for the Studio's status line. */
export function colorPlanLabel(plan: ColorPlan): string {
  return plan.renderMode ? plan.renderMode : plan.paletteMode;
}

/**
 * Colour at a unit for the continuous shapes (OPAL / KINETIX), which used to
 * spell out the V3-vs-ramp choice in their own drawing code.
 */
export function colorAtUnit(plan: ColorPlan, u: number, energy: number, rampShift = 0): string {
  if (plan.unitColor) return plan.unitColor(u, energy);
  return sampleRamp(plan.stops, plan.offset + u + rampShift);
}

/** Unused-but-exported helper kept for the AE renderer's aura. */
export function rampColor(config: VisualizerConfig, u: number, time: number): string {
  return rampColorAt(config, u, time);
}
