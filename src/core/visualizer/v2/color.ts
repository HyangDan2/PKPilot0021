/**
 * Visualizer engine V2 — dynamic colour (WO-04).
 *
 * Three modes over one palette ramp:
 *   solid     one custom colour
 *   gradient  the palette (or the user's own stops) laid across the shape
 *   cycle     the same ramp, sliding through itself at `cycleSpeed` — a smooth
 *             loop, never a jump, because the position is a continuous function
 *             of time and the ramp wraps with interpolation.
 */

import type { VisualizerConfig } from '../../scene/types';
import type { VisualizerColorMode2, VisualizerCoreColorMode, VisualizerGeometryId } from './types';
import { PALETTES, clampColorMode, clampCoreColorMode, clampPalette } from './types';

type Ctx = CanvasRenderingContext2D;
export type Paint = string | CanvasGradient;

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX.test(value.trim());
}

function toRgb(hex: string): [number, number, number] {
  const value = hex.trim().replace('#', '');
  const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value;
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
}

function toHex(rgb: [number, number, number]): string {
  return `#${rgb.map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, '0')).join('')}`;
}

/** Straight sRGB interpolation — predictable, and every stop is a real colour. */
export function mixHex(a: string, b: string, t: number): string {
  const [ar, ag, ab] = toRgb(a);
  const [br, bg, bb] = toRgb(b);
  const k = Math.max(0, Math.min(1, t));
  return toHex([ar + (br - ar) * k, ag + (bg - ag) * k, ab + (bb - ab) * k]);
}

/** The stops in play: the user's own gradient stops first, else the palette. */
export function rampStops(config: Pick<VisualizerConfig, 'gradientStops' | 'palette' | 'color1' | 'color2'>): string[] {
  const custom = Array.isArray(config.gradientStops) ? config.gradientStops.filter(isHexColor) : [];
  if (custom.length >= 2) return custom.slice(0, 4);
  const palette = PALETTES[clampPalette(config.palette)];
  return [...palette.stops];
}

/**
 * Colour at `t` along a ramp that does *not* wrap: 0 is the first stop and 1 is
 * the last one. A spatial gradient uses this so its two ends are the two ends of
 * the ramp instead of meeting in the middle of a colour wheel.
 */
export function sampleRampSpan(stops: string[], t: number): string {
  if (!stops.length) return '#ffffff';
  if (stops.length === 1) return stops[0];
  const clamped = Math.max(0, Math.min(1, t));
  const scaled = clamped * (stops.length - 1);
  const index = Math.min(stops.length - 2, Math.floor(scaled));
  return mixHex(stops[index], stops[index + 1], scaled - index);
}

/** Colour at `u` along a wrapping ramp (0…1, values outside wrap smoothly). */
export function sampleRamp(stops: string[], u: number): string {
  if (!stops.length) return '#ffffff';
  if (stops.length === 1) return stops[0];
  const wrapped = ((u % 1) + 1) % 1;
  const scaled = wrapped * stops.length;
  const index = Math.floor(scaled) % stops.length;
  return mixHex(stops[index], stops[(index + 1) % stops.length], scaled - Math.floor(scaled));
}

export function colorMode2(config: Pick<VisualizerConfig, 'colorMode'>): VisualizerColorMode2 {
  return clampColorMode(config.colorMode);
}

/** Position of the ramp at a moment: fixed for gradient, moving for cycle. */
export function rampOffset(config: Pick<VisualizerConfig, 'colorMode' | 'cycleSpeed'>, time: number): number {
  if (colorMode2(config) !== 'cycle') return 0;
  const speed = Math.max(0, Math.min(2, config.cycleSpeed ?? 0.2));
  return time * speed;
}

/**
 * Colour of one point along a shared shape (V2.4.1 / FIX-03).
 *
 * `solid`       one custom colour everywhere;
 * `gradient`    the palette (or the user's own stops) laid along the shape, with
 *               `gradientAngle` tilting the axis of a row;
 * `cycle`       the same ramp sliding through itself at `cycleSpeed`.
 * This is the ramp every consumer shares — the AE aura, the AE core when it
 * follows the palette, and the geometric V2 shapes' paint.
 */
export function rampColorAt(config: VisualizerConfig, u: number, time: number): string {
  const mode = colorMode2(config);
  if (mode === 'solid' && isHexColor(config.color1)) return config.color1;
  const stops = coreStops(config);
  const offset = rampOffset(config, time);
  // A linear ramp laid at `gradientAngle` projects the position onto that axis:
  // 0° runs left→right (identity), 90° runs bottom→top, 180° reverses.
  const angle = ((config.gradientAngle ?? 0) * Math.PI) / 180;
  const span = Math.abs(Math.cos(angle)) >= Math.abs(Math.sin(angle)) ? Math.cos(angle) : Math.sin(angle);
  const projected = clamp01(0.5 + (u - 0.5) * (span >= 0 ? 1 : -1) * Math.abs(span));
  // A gradient spans the ramp once (first stop on one end, last on the other);
  // a cycle slides that same span through the ramp, so the colours keep moving.
  if (mode === 'cycle') return sampleRamp(stops, offset + projected);
  return sampleRampSpan(stops, projected);
}

/** Where the centre line's own colour comes from (V2.4.1 / FIX-03). */
export function coreColorMode(config: Pick<VisualizerConfig, 'coreColorMode'>): VisualizerCoreColorMode {
  return clampCoreColorMode(config.coreColorMode);
}

/**
 * Colour of the drawn unit's core line.
 *
 * `white`   the existing look and the default of every project that predates
 *           the option: a bright white centre inside the coloured aura;
 * `palette` the same Colour Mode the aura uses, laid along the shape, so the
 *           overlay reads in one colour even with no glow at all.
 */
export function coreColorFor(config: VisualizerConfig, u: number, time: number): string {
  // V3 — a Core Colour the user picked wins over the mode; it is drawn on the
  // AE overlay's centre line, which is the one place a core exists.
  if (isHexColor(config.coreColor)) return config.coreColor;
  if (coreColorMode(config) === 'white') return '#FFFFFF';
  return rampColorAt(config, u, time);
}

/**
 * Colour of the glow / aura at `u`.
 *
 * The aura follows the Colour Mode and is never taken from the core: setting the
 * core to White keeps a coloured halo, and following the palette keeps the halo
 * coloured when the core does the same. Glow amount only decides how wide and
 * how strong it is drawn — at 0 the coloured core is still there.
 */
export function glowColorAt(config: VisualizerConfig, u: number, time: number): string {
  return rampColorAt(config, u, time);
}

/** One flat colour for stroked/filled units that must not vary inside a shape. */
export function solidColor(config: VisualizerConfig, time: number): string {
  const mode = colorMode2(config);
  if (mode === 'solid' && isHexColor(config.color1)) return config.color1;
  const stops = rampStops(config);
  if (mode === 'cycle') return sampleRamp(stops, rampOffset(config, time));
  return stops[Math.min(stops.length - 1, Math.max(0, Math.floor(stops.length / 2)))];
}

/** Glow colour: the user's own when set, else the live ramp midpoint. */
export function glowColorFor(config: VisualizerConfig, time: number): string {
  if (isHexColor(config.glowColor)) return config.glowColor;
  return solidColor(config, time);
}

/**
 * The halo colour of the V2.1 glow (WO-02): the glow tint lifted towards white,
 * so the soft edge never reads as a coloured smear over the background.
 */
export function haloColorFor(config: VisualizerConfig, time: number): string {
  return mixHex(glowColorFor(config, time), '#FFFFFF', 0.3);
}

/** True when the config carries its own gradient stops (they win over a palette). */
export function hasCustomStops(config: Pick<VisualizerConfig, 'gradientStops'>): boolean {
  return Array.isArray(config.gradientStops) && config.gradientStops.filter(isHexColor).length >= 2;
}

export function hexToRgba(hex: string, alpha: number): string {
  const [r, g, b] = toRgb(isHexColor(hex) ? hex : '#ffffff');
  return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

/**
 * The stops of the crisp core stroke. V2.1 monochrome ramps get lifted slightly
 * toward white; V2.2 iridescent pastel ramps keep their rich creamy hues intact.
 */
export function coreStops(
  config: Pick<VisualizerConfig, 'gradientStops' | 'palette' | 'color1' | 'color2'>,
): string[] {
  const stops = rampStops(config);
  if (hasCustomStops(config)) return stops;
  const id = clampPalette(config.palette);
  if (id === 'opal' || id === 'kinetix' || id === 'champagne') return stops;
  if (!PALETTES[id].premium) return stops;
  return stops.map((stop) => mixHex(stop, '#FFFFFF', 0.24));
}

const RING_GEOMETRIES: VisualizerGeometryId[] = ['circular', 'elliptical', 'liquid', 'tunnel'];

export interface PaintRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The paint for one draw. Rings get a radial ramp from the centre (the shape is
 * a ring, so a linear ramp would only shade one side); rows and ribbons get a
 * linear ramp at `gradientAngle`.
 */
export function paintForV2(ctx: Ctx, config: VisualizerConfig, rect: PaintRect, time: number, geometry: VisualizerGeometryId): Paint {
  const mode = colorMode2(config);
  if (mode === 'solid') return solidColor(config, time);
  const stops = coreStops(config);
  const offset = rampOffset(config, time);
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const samples = stops.length + 1;

  if (typeof ctx.createRadialGradient !== 'function' || !RING_GEOMETRIES.includes(geometry)) {
    if (typeof ctx.createLinearGradient !== 'function') return solidColor(config, time);
    const angle = ((config.gradientAngle || 0) * Math.PI) / 180;
    const half = Math.hypot(rect.w, rect.h) / 2;
    const gradient = ctx.createLinearGradient(
      cx - Math.cos(angle) * half,
      cy - Math.sin(angle) * half,
      cx + Math.cos(angle) * half,
      cy + Math.sin(angle) * half,
    );
    for (let i = 0; i <= samples; i += 1) gradient.addColorStop(i / samples, sampleRamp(stops, offset + i / samples));
    return gradient;
  }

  const extent = Math.max(rect.w, rect.h) / 2;
  const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(1, extent));
  for (let i = 0; i <= samples; i += 1) gradient.addColorStop(i / samples, sampleRamp(stops, offset + i / samples));
  return gradient;
}
