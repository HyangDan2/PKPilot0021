/**
 * Visualizer engine V2 — the renderer (WO-01, WO-02, WO-03, WO-04).
 *
 * One entry point, `drawVisualizerV2`, draws any (geometry × render style ×
 * motion style × palette) combination the matrix allows. It is a pure function
 * of the frame it is handed: the preview canvas and the offline renderer call it
 * with the same `VisualizerFrame` for the same moment and get the same picture.
 *
 * Shapes are drawn around the local origin: the caller has already translated to
 * the layer centre and applied rotation, width/height and opacity, which is why
 * Circular and Elliptical take their width, height and rotation from the layer
 * transform rather than from a separate setting.
 */

import type { VisualizerConfig } from '../../scene/types';
import type { VisualizerFrame } from '../frame';
import { appendSmoothLoop, roundedRect, smoothClosedPath, smoothPath } from '../path';
import { drawMultiPassBloom } from './bloom';
import { colorMode2, coreStops, haloColorFor, hexToRgba, mixHex, paintForV2, rampOffset, sampleRamp, solidColor, type Paint } from './color';
import { glowIntensityOf, unitColorizer, type UnitColorFn } from '../v3/colorRender';
import { drawShaderVisualizer, isAeRing, isSupportedShader } from './shader';
import { modulateBars, motionProfile, shapeShift } from './motion';
import {
  mapSpectrum,
  mapSpectrumRing,
  resolveAeSpectrumMap,
  resolveSpectrumMap,
  type VisualizerSpectrumMapId,
} from './mapping';
import { unitReach } from './reach';
import {
  clampDirection,
  clampGeometry,
  clampRenderStyle,
  type VisualizerBarDirection,
  type VisualizerGeometryId,
  type VisualizerRenderStyleId,
} from './types';

export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

type Ctx = CanvasRenderingContext2D;

export interface V2Settings {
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

const clamp = (value: number, min: number, max: number) => (value < min ? min : value > max ? max : value);
const clamp01 = (value: number) => clamp(value, 0, 1);
const TAU = Math.PI * 2;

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

export function v2Settings(config: VisualizerConfig): V2Settings {
  const geometry = clampGeometry(config.geometry) ?? 'linear';
  return {
    geometry,
    style: clampRenderStyle(geometry, config.renderStyle),
    direction: clampDirection(config.direction),
    barWidth: clamp(config.barWidth ?? 0.6, 0.04, 1),
    barSpacing: clamp(config.barSpacing ?? 0.3, 0, 0.95),
    cornerRadius: clamp(config.cornerRadius ?? 0.5, 0, 1),
    lineThickness: clamp(config.lineThickness ?? 0.35, 0.02, 1),
    radius: clamp(config.radius ?? 0.5, 0.05, 0.95),
    reflection: clamp01(config.reflection ?? (geometry === 'perspective' ? 0.5 : 0)),
    peakCaps: Boolean(config.peakCaps),
    asymmetry: clamp01(config.asymmetry ?? (geometry === 'arc' ? 0.8 : 0)),
  };
}

// ── shared helpers ─────────────────────────────────────────────────────────

/**
 * Width of a hairline unit (WO-01). The reference designs are drawn with one- to
 * two-pixel strokes at 1080p; clamping to that band is what removes the soft,
 * fat outline the first V2 pass had, while the width still follows the layer
 * size so a 4K export keeps the same visual weight.
 */
function hairWidth(short: number, lineThickness: number, scale = 1): number {
  const base = short * 0.0017 * (0.45 + clamp01(lineThickness) * 1.5) * scale;
  return clamp(base, 0.75, 3.4);
}

/** Deterministic 0…1 value from an integer — no state, no `Math.random`. */
function hash01(n: number): number {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function radialFrame(ctx: Ctx, x: number, y: number, angle: number, draw: () => void): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  draw();
  ctx.restore();
}

/** Ramanujan's ellipse perimeter, used to space ring units by arc length. */
function ellipsePerimeter(a: number, b: number): number {
  const h = ((a - b) * (a - b)) / ((a + b) * (a + b));
  return Math.PI * (a + b) * (1 + (3 * h) / (10 + Math.sqrt(4 - 3 * h)));
}

interface RingUnit {
  /** Point on the ring (local coordinates). */
  x: number;
  y: number;
  /** Outward radial unit vector. */
  nx: number;
  ny: number;
  /** Tangential unit vector. */
  tx: number;
  ty: number;
  /** Distance to the outer edge and to the centre along the normal. */
  outLen: number;
  inLen: number;
  /** Arc length of one slot, in px. */
  arc: number;
  angle: number;
}

/**
 * One unit per bar around an ellipse. The ellipse is the layer box itself, so a
 * wide layer gives a wide ring (Elliptical) and a square one a circle. The
 * premium ring styles (V2.1) lock Circular to a true circle instead; see
 * `ringUnits` below.
 */
function ringUnits(count: number, rect: PixelRect, radiusFrac: number, trueCircle = false): RingUnit[] {
  const side = Math.min(rect.w, rect.h) / 2;
  const a = Math.max(1, trueCircle ? side : rect.w / 2);
  const b = Math.max(1, trueCircle ? side : rect.h / 2);
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const perimeter = ellipsePerimeter(a, b);
  const units: RingUnit[] = [];
  for (let i = 0; i < count; i += 1) {
    const angle = -Math.PI / 2 + (i / count) * TAU;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const px = a * radiusFrac * cos;
    const py = b * radiusFrac * sin;
    // Normal of an ellipse at parameter t is (b·cos t, a·sin t).
    const nxRaw = b * cos;
    const nyRaw = a * sin;
    const nLen = Math.hypot(nxRaw, nyRaw) || 1;
    const nx = nxRaw / nLen;
    const ny = nyRaw / nLen;
    const txRaw = -a * sin;
    const tyRaw = b * cos;
    const tLen = Math.hypot(txRaw, tyRaw) || 1;
    // Distance from the ring point to the ellipse edge along the normal.
    const A = (nx / a) * (nx / a) + (ny / b) * (ny / b);
    const B = 2 * ((px * nx) / (a * a) + (py * ny) / (b * b));
    const C = (px / a) * (px / a) + (py / b) * (py / b) - 1;
    const disc = Math.max(0, B * B - 4 * A * C);
    const root = Math.sqrt(disc);
    const s1 = (-B + root) / (2 * A);
    const s2 = (-B - root) / (2 * A);
    units.push({
      x: cx + px,
      y: cy + py,
      nx,
      ny,
      tx: txRaw / tLen,
      ty: tyRaw / tLen,
      // Reactive Polish 02 — a unit needs room to hit. With the ring drawn at
      // 0.78 of its extent, the distance from the ring to the box edge is only
      // ~22 % of the radius, so a full-scale bar grew by a few dozen pixels and
      // every bar looked the same length (the CHROMA picket fence). The reach
      // now has a floor of 45 % of the local radius: a quiet bar still sits in
      // its ring, a peak runs out well past it, and the music finally shows in
      // the picture. The layer box is not a clip, so the extra length is drawn.
      outLen: Math.max(2, Math.max(s1, Math.hypot(px, py) * 0.45)),
      inLen: Math.max(2, Math.max(-s2, Math.hypot(px, py) * 0.45)),
      arc: perimeter / count,
      angle,
    });
  }
  return units;
}

/** Value of a bar field at a fractional position around a shape (wrapping). */
function sampleAt(values: Float32Array, u: number): number {
  const count = values.length;
  if (!count) return 0;
  const wrapped = ((u % 1) + 1) % 1;
  const scaled = wrapped * count;
  const index = Math.floor(scaled) % count;
  const next = (index + 1) % count;
  const frac = scaled - Math.floor(scaled);
  return values[index] * (1 - frac) + values[next] * frac;
}

// ── per-unit colour (V3 colour rendering) ──────────────────────────────────

/**
 * Colour of one unit when the layer carries a V3 colour mode, else `null`.
 *
 * When it is `null` the drawing code keeps using the single gradient paint it
 * always used, so an existing project is painted byte for byte as before. When
 * it returns a colour, the unit is painted with that colour on its own — which
 * is what makes every bar/dot a different shade while neighbours stay close.
 */
function unitShade(colorAt: UnitColorFn | null | undefined, u: number, energy: number): string | null {
  if (!colorAt) return null;
  return colorAt(u, energy);
}

/** A linear gradient whose stops are the per-unit colours (continuous shapes). */
function rowGradient(ctx: Ctx, rect: PixelRect, colorAt: UnitColorFn, values: Float32Array): CanvasGradient | null {
  if (typeof ctx.createLinearGradient !== 'function') return null;
  const gradient = ctx.createLinearGradient(rect.x, 0, rect.x + rect.w, 0);
  const steps = 24;
  for (let i = 0; i <= steps; i += 1) {
    const u = i / steps;
    gradient.addColorStop(u, colorAt(u, sampleAt(values, u)));
  }
  return gradient;
}

/**
 * Strokes points as individual coloured segments, so a continuous curve can
 * carry a spatial colour field without being split into visible gaps.
 */
function strokePathColored(
  ctx: Ctx,
  points: Array<[number, number]>,
  colorAt: UnitColorFn,
  energies: (u: number) => number,
  closed: boolean,
): void {
  const count = points.length;
  if (count < 2) return;
  const lineWidth = ctx.lineWidth;
  const lineCap = ctx.lineCap;
  ctx.lineCap = 'round';
  const segments = closed ? count : count - 1;
  for (let i = 0; i < segments; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % count];
    const u = (i + 0.5) / count;
    ctx.strokeStyle = colorAt(u, energies(u));
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
  }
  ctx.lineWidth = lineWidth;
  ctx.lineCap = lineCap;
}

// ── horizontal geometries: linear & mirror ─────────────────────────────────

function drawRow(
  ctx: Ctx,
  values: Float32Array,
  s: V2Settings,
  rect: PixelRect,
  paint: Paint,
  mirrored: boolean,
  colorAt: UnitColorFn | null = null,
): void {
  const count = values.length;
  if (!count) return;
  const slot = rect.w / count;
  // Whole-pixel unit widths and starts: a bar that lands on a pixel boundary
  // draws a crisp edge, where a fractional one is anti-aliased into a smear.
  const unitW = Math.max(1, Math.round(slot * s.barWidth * (1 - s.barSpacing * 0.45)));
  const span = rect.h;
  const center = rect.y + rect.h / 2;
  const bottom = rect.y + rect.h;
  const baseFromTop = s.direction === 'inward';
  const centered = s.direction === 'both' || s.direction === 'outward';
  const xAt = (index: number) => Math.round(rect.x + index * slot + (slot - unitW) / 2);
  ctx.fillStyle = paint;
  ctx.strokeStyle = paint;

  if (s.style === 'filled-wave') {
    const step = count > 1 ? rect.w / (count - 1) : rect.w;
    const top: Array<[number, number]> = [];
    const bottomEdge: Array<[number, number]> = [];
    for (let i = 0; i < count; i += 1) {
      const value = unitReach(clamp(values[i], 0, 1.3));
      const x = rect.x + i * step;
      const height = value * (mirrored ? span / 2 : span);
      if (mirrored) {
        top.push([x, center - height]);
        bottomEdge.push([x, center + height]);
      } else if (baseFromTop) {
        top.push([x, rect.y]);
        bottomEdge.push([x, rect.y + height]);
      } else if (centered && s.direction === 'both') {
        top.push([x, center - height / 2]);
        bottomEdge.push([x, center + height / 2]);
      } else {
        top.push([x, bottom - height]);
        bottomEdge.push([x, bottom]);
      }
    }
    if (colorAt) {
      const gradient = rowGradient(ctx, rect, colorAt, values);
      if (gradient) ctx.fillStyle = gradient;
    }
    smoothPath(ctx, top);
    const head = bottomEdge.slice().reverse();
    for (const [x, y] of head) ctx.lineTo(x, y);
    ctx.closePath();
    ctx.fill();
    return;
  }

  if (s.style === 'line') {
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(1, slot * s.lineThickness);
    for (let i = 0; i < count; i += 1) {
      const value = unitReach(clamp(values[i], 0, 1.3));
      const x = xAt(i) + unitW / 2;
      const length = value * (mirrored ? span / 2 : span);
      const shade = unitShade(colorAt, i / count, values[i]);
      if (shade) ctx.strokeStyle = shade;
      ctx.beginPath();
      if (mirrored) {
        ctx.moveTo(x, center - length);
        ctx.lineTo(x, center + length);
      } else if (baseFromTop) {
        ctx.moveTo(x, rect.y);
        ctx.lineTo(x, rect.y + length);
      } else if (s.direction === 'both') {
        ctx.moveTo(x, center - length / 2);
        ctx.lineTo(x, center + length / 2);
      } else {
        ctx.moveTo(x, bottom);
        ctx.lineTo(x, bottom - length);
      }
      ctx.stroke();
    }
    return;
  }

  if (s.style === 'dot') {
    for (let i = 0; i < count; i += 1) {
      const energy = clamp(values[i], 0, 1.3);
      const value = unitReach(energy);
      const x = xAt(i) + unitW / 2;
      const length = value * (mirrored ? span / 2 : span);
      const radius = Math.max(1, unitW * (0.34 + energy * 0.55));
      const shade = unitShade(colorAt, i / count, energy);
      if (shade) ctx.fillStyle = shade;
      ctx.beginPath();
      if (mirrored) {
        ctx.arc(x, center - length, radius, 0, TAU);
        ctx.arc(x, center + length, radius, 0, TAU);
      } else if (baseFromTop) {
        ctx.arc(x, rect.y + length, radius, 0, TAU);
      } else if (s.direction === 'both') {
        ctx.arc(x, center - length / 2, radius, 0, TAU);
        ctx.arc(x, center + length / 2, radius, 0, TAU);
      } else {
        ctx.arc(x, bottom - length, radius, 0, TAU);
      }
      ctx.fill();
    }
    return;
  }

  if (s.style === 'block') {
    const cells = clamp(Math.round(span / Math.max(6, unitW * 1.35)), 5, 18);
    const cellGap = Math.max(1, span * 0.012);
    const cellH = (mirrored ? span / 2 : span) / cells - cellGap;
    const alpha = ctx.globalAlpha;
    for (let i = 0; i < count; i += 1) {
      const value = unitReach(clamp(values[i], 0, 1.3));
      const x = xAt(i);
      const lit = Math.round(clamp01(value) * cells);
      const shade = unitShade(colorAt, i / count, values[i]);
      if (shade) ctx.fillStyle = shade;
      for (let cell = 0; cell < cells; cell += 1) {
        ctx.globalAlpha = alpha * (cell < lit ? 1 : 0.12);
        ctx.fillRect(x, bottom - (cell + 1) * (cellH + cellGap), unitW, Math.max(1, cellH));
        if (mirrored) {
          ctx.fillRect(x, center + cell * (cellH + cellGap) + cellGap, unitW, Math.max(1, cellH));
        }
      }
    }
    ctx.globalAlpha = alpha;
    return;
  }

  if (s.style === 'fine-bar' || s.style === 'spike') {
    const hair = hairWidth(rect.h, s.lineThickness);
    ctx.lineCap = 'butt';
    ctx.lineWidth = hair;
    const paintUnit = (x: number, from: number, to: number) => {
      if (s.style === 'fine-bar') {
        ctx.beginPath();
        ctx.moveTo(x, from);
        ctx.lineTo(x, to);
        ctx.stroke();
        return;
      }
      // A spike is a tapered wedge: wide at the base, a sharp point at the tip.
      const half = Math.max(0.5, hair * 0.95);
      ctx.beginPath();
      ctx.moveTo(x - half, from);
      ctx.lineTo(x, to);
      ctx.lineTo(x + half, from);
      ctx.closePath();
      ctx.fill();
    };
    for (let i = 0; i < count; i += 1) {
      const value = unitReach(clamp(values[i], 0, 1.3));
      const x = xAt(i) + unitW / 2;
      const shade = unitShade(colorAt, i / count, values[i]);
      if (shade) {
        ctx.strokeStyle = shade;
        ctx.fillStyle = shade;
      }
      // A small always-on base keeps the row legible in quiet passages. It used
      // to be 0.16, which left a fifth of the slot drawn on silence and made a
      // loud hit differ from a quiet bar by less than half the row; at 0.08 the
      // same hit now starts from a stub and runs the whole slot (Reactive
      // Polish 02), so the row reads as a row of hits instead of a picket fence.
      const length = Math.max(hair, (0.08 + 0.92 * value) * (mirrored ? span / 2 : span));
      if (mirrored) {
        paintUnit(x, center, center - length);
        paintUnit(x, center, center + length);
      } else if (baseFromTop) {
        paintUnit(x, rect.y, rect.y + length);
      } else if (s.direction === 'both') {
        paintUnit(x, center - length / 2, center + length / 2);
      } else {
        paintUnit(x, bottom, bottom - length);
      }
    }
    return;
  }

  // bar / rounded-bar
  for (let i = 0; i < count; i += 1) {
    // WO-07 — the box is not a lid: a peak may stand a little past it (reach.ts)
    // so the loudest hit is drawn instead of being flattened at the edge. The
    // selection bounds cover that protrusion.
    const value = unitReach(clamp(values[i], 0, 1.3));
    const shade = unitShade(colorAt, i / count, values[i]);
    if (shade) ctx.fillStyle = shade;
    const x = xAt(i);
    const length = value * (mirrored ? span / 2 : span);
    const radius = s.cornerRadius * unitW * 0.5;
    const paintBar = (y: number, h: number) => {
      const height = Math.max(1, h);
      if (s.style === 'rounded-bar' && radius > 0.4) roundedRect(ctx, x, y, unitW, height, radius);
      else {
        ctx.beginPath();
        ctx.rect(x, y, unitW, height);
      }
      ctx.fill();
    };
    if (mirrored) {
      paintBar(center - length, length);
      paintBar(center, length);
    } else if (baseFromTop) {
      paintBar(rect.y, length);
    } else if (s.direction === 'both') {
      paintBar(center - length / 2, length);
    } else {
      paintBar(bottom - length, length);
    }
  }
}

// ── ring geometries: circular & elliptical ─────────────────────────────────

function drawRing(
  ctx: Ctx,
  values: Float32Array,
  s: V2Settings,
  rect: PixelRect,
  paint: Paint,
  time: number,
  speed: number,
  strands: number,
  colorAt: UnitColorFn | null = null,
): void {
  const count = values.length;
  if (!count) return;
  // PURE and NOVA are circular designs: on the premium ring styles 'circular'
  // means a true circle whatever the layer box, while the classic styles keep
  // the box-shaped ring every existing preset was drawn with.
  const trueCircle = s.geometry === 'circular' && PREMIUM_RING_STYLES.includes(s.style);
  const units = ringUnits(count, rect, s.radius, trueCircle);
  const halfWidth = clipWidth(s, units[0].arc);
  const direction = s.direction;
  ctx.fillStyle = paint;
  ctx.strokeStyle = paint;
  ctx.lineCap = 'round';

  if (s.style === 'filled-wave') {
    const outer: Array<[number, number]> = [];
    const inner: Array<[number, number]> = [];
    for (let i = 0; i < count; i += 1) {
      const unit = units[i];
      const value = unitReach(clamp(values[i], 0, 1.3));
      const outAmount = direction === 'inward' ? 0 : value * unit.outLen * (direction === 'both' ? 0.62 : 1);
      const inAmount = direction === 'outward' ? 0 : value * unit.inLen * (direction === 'both' ? 0.62 : 1);
      outer.push([unit.x + unit.nx * outAmount, unit.y + unit.ny * outAmount]);
      inner.push([unit.x - unit.nx * inAmount, unit.y - unit.ny * inAmount]);
    }
    if (colorAt) {
      // A per-unit colour on a continuous band: the band is the union of the
      // quads between neighbouring units, so filling each quad with its own
      // unit colour keeps the contour and the colour continuous at the seam.
      for (let i = 0; i < count; i += 1) {
        const j = (i + 1) % count;
        ctx.fillStyle = colorAt(i / count, values[i]);
        ctx.beginPath();
        ctx.moveTo(outer[i][0], outer[i][1]);
        ctx.lineTo(outer[j][0], outer[j][1]);
        ctx.lineTo(inner[j][0], inner[j][1]);
        ctx.lineTo(inner[i][0], inner[i][1]);
        ctx.closePath();
        ctx.fill();
      }
      return;
    }
    // One contour: smooth outer loop, then the inner edge back to the start.
    ctx.beginPath();
    appendSmoothLoop(ctx, outer);
    const back = inner.slice().reverse();
    for (const [x, y] of back) ctx.lineTo(x, y);
    ctx.closePath();
    ctx.fill();
    return;
  }

  if (s.style === 'line') {
    ctx.lineWidth = Math.max(1, halfWidth * 2 * Math.max(0.25, s.lineThickness * 2));
    for (let i = 0; i < count; i += 1) {
      const unit = units[i];
      const value = unitReach(clamp(values[i], 0, 1.3));
      const shade = unitShade(colorAt, i / count, values[i]);
      if (shade) ctx.strokeStyle = shade;
      const outLength = value * unit.outLen;
      const inLength = value * unit.inLen;
      ctx.beginPath();
      if (direction === 'outward') {
        ctx.moveTo(unit.x, unit.y);
        ctx.lineTo(unit.x + unit.nx * outLength, unit.y + unit.ny * outLength);
      } else if (direction === 'inward') {
        ctx.moveTo(unit.x, unit.y);
        ctx.lineTo(unit.x - unit.nx * inLength, unit.y - unit.ny * inLength);
      } else {
        ctx.moveTo(unit.x - unit.nx * inLength * 0.5, unit.y - unit.ny * inLength * 0.5);
        ctx.lineTo(unit.x + unit.nx * outLength * 0.5, unit.y + unit.ny * outLength * 0.5);
      }
      ctx.stroke();
    }
    return;
  }

  if (s.style === 'dot') {
    for (let i = 0; i < count; i += 1) {
      const unit = units[i];
      const value = unitReach(clamp(values[i], 0, 1.3));
      const shade = unitShade(colorAt, i / count, values[i]);
      if (shade) ctx.fillStyle = shade;
      const length = value * (direction === 'inward' ? unit.inLen : unit.outLen);
      const radius = Math.max(1, halfWidth * (0.55 + value * 0.7));
      const dx = direction === 'inward' ? -unit.nx : unit.nx;
      const dy = direction === 'inward' ? -unit.ny : unit.ny;
      const cx = unit.x + dx * length;
      const cy = unit.y + dy * length;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, TAU);
      ctx.fill();
    }
    return;
  }

  if (s.style === 'block') {
    const alpha = ctx.globalAlpha;
    for (let i = 0; i < count; i += 1) {
      const unit = units[i];
      const energy = clamp(values[i], 0, 1.3);
      const shade = unitShade(colorAt, i / count, energy);
      if (shade) ctx.fillStyle = shade;
      const length = unitReach(energy) * (direction === 'inward' ? unit.inLen : unit.outLen);
      const cells = clamp(Math.round(Math.max(3, length) / Math.max(4, halfWidth * 1.6)), 3, 14);
      const rotation = Math.atan2(unit.ny, unit.nx) + (direction === 'inward' ? Math.PI : 0);
      radialFrame(ctx, unit.x, unit.y, rotation, () => {
        const cellLen = length / cells;
        for (let cell = 0; cell < cells; cell += 1) {
          ctx.globalAlpha = alpha * (cell < cells - 1 ? 1 : 1);
          ctx.fillRect(cell * cellLen + cellLen * 0.12, -halfWidth, Math.max(1, cellLen * 0.76), halfWidth * 2);
        }
      });
    }
    ctx.globalAlpha = alpha;
    return;
  }

  if (s.style === 'rounded-bar') {
    const radius = s.cornerRadius * halfWidth * 1.6;
    for (let i = 0; i < count; i += 1) {
      const unit = units[i];
      const value = unitReach(clamp(values[i], 0, 1.3));
      const shade = unitShade(colorAt, i / count, values[i]);
      if (shade) ctx.fillStyle = shade;
      const rotation = Math.atan2(unit.ny, unit.nx);
      radialFrame(ctx, unit.x, unit.y, rotation, () => {
        if (direction === 'outward') {
          // A small always-on base keeps a dense rounded ring readable in the
          // quiet bars instead of breaking into a dotted outline.
          const length = Math.max(2, (0.12 + 0.88 * value) * unit.outLen);
          roundedRect(ctx, -halfWidth, 0, halfWidth * 2, length, radius);
          ctx.fill();
        } else if (direction === 'inward') {
          const length = Math.max(1, value * unit.inLen);
          roundedRect(ctx, -halfWidth, -length, halfWidth * 2, length, radius);
          ctx.fill();
        } else {
          const half = Math.max(1, (value * Math.min(unit.outLen, unit.inLen)) / 2);
          roundedRect(ctx, -halfWidth, -half, halfWidth * 2, half * 2, radius);
          ctx.fill();
        }
      });
    }
    return;
  }

  if (s.style === 'fine-bar' || s.style === 'spike') {
    const short = Math.min(rect.w, rect.h);
    const hair = hairWidth(short, s.lineThickness);
    const gap = hair * 1.4;
    const alpha = ctx.globalAlpha;
    const asym = s.asymmetry;
    const biasAngle = -Math.PI * 0.22; // upper-right diagonal flare for ECLIPSE
    ctx.lineCap = 'butt';
    ctx.lineWidth = hair;
    for (let i = 0; i < count; i += 1) {
      const unit = units[i];
      const value = unitReach(clamp(values[i], 0, 1.3));
      const shade = unitShade(colorAt, i / count, values[i]);
      if (shade) {
        ctx.strokeStyle = shade;
        ctx.fillStyle = shade;
      }
      const inward = direction === 'inward';
      const reach = inward ? unit.inLen : unit.outLen;
      const nx = inward ? -unit.nx : unit.nx;
      const ny = inward ? -unit.ny : unit.ny;
      // ECLIPSE directional asymmetry: short pearl ticks on near arc, soaring rays on opposite diagonal.
      const asymGain =
        asym > 0.01
          ? 1 - asym + asym * (0.14 + 1.55 * Math.pow(0.5 + 0.5 * Math.cos(unit.angle - biasAngle), 2.4))
          : 1;
      // A small always-on base keeps the ring legible between hits; the music
      // then extends a hairline that is already there. Reactive Polish 02 drops
      // the base from 0.18 to 0.08: the old floor was most of what a CHROMA bar
      // ever showed, so quiet and loud bars drew the same length.
      const base = 0.08 + 0.92 * value;
      const length = reach * base * asymGain * (direction === 'both' ? 0.55 : 1);
      const x0 = unit.x + nx * gap;
      const y0 = unit.y + ny * gap;
      const x1 = unit.x + nx * (gap + length);
      const y1 = unit.y + ny * (gap + length);
      if (s.style === 'fine-bar') {
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      } else {
        // A spike is a tapered wedge; a short hot segment at its root keeps the
        // centre of the burst bright while the tip stays a hairline point.
        const half = Math.max(0.5, hair * (1.35 + asym * 0.55 * Math.max(0, asymGain - 0.5)));
        ctx.beginPath();
        ctx.moveTo(x0 - unit.tx * half, y0 - unit.ty * half);
        ctx.lineTo(x1, y1);
        ctx.lineTo(x0 + unit.tx * half, y0 + unit.ty * half);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x0 + nx * length * 0.14, y0 + ny * length * 0.14);
        ctx.lineWidth = Math.max(0.6, hair * 0.9);
        ctx.stroke();
        ctx.lineWidth = hair;
      }
    }

    // Sparkles (NOVA): bright grains drifting just outside the spikes. Every
    // grain is a pure function of its index and the clock, so the preview and
    // the exported frame carry the same specks at the same moment.
    if (s.style === 'spike' && direction !== 'inward') {
      const grains = clamp(Math.round(count * 0.6), 24, 168);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let k = 0; k < grains; k += 1) {
        const r1 = hash01(k * 3.17 + 1.3);
        const r2 = hash01(k * 7.71 + 5.1);
        const r3 = hash01(k * 1.93 + 9.7);
        const index = Math.floor(r1 * count) % count;
        const unit = units[index];
        const value = Math.min(1, clamp(values[index], 0, 1.3));
        if (r3 > 0.3 + value * 0.65) continue;
        const dist = gap + unit.outLen * (0.2 + 0.95 * r2) * (0.45 + value);
        const spread = (r3 - 0.5) * unit.outLen * 0.22;
        const x = unit.x + unit.nx * dist + unit.tx * spread;
        const y = unit.y + unit.ny * dist + unit.ty * spread;
        const twinkle = 0.5 + 0.5 * Math.sin(TAU * (time * 0.7 + r1 * 3 + r2));
        ctx.globalAlpha = alpha * (0.1 + 0.6 * twinkle * (0.35 + 0.65 * value));
        ctx.beginPath();
        ctx.arc(x, y, Math.max(0.5, hair * (0.3 + 0.55 * r2)), 0, TAU);
        ctx.fill();
      }
      ctx.restore();
      ctx.globalAlpha = alpha;
    }
    return;
  }

  if (s.style === 'thin-wave') {
    // SILK on a ring: a nest of hair-thin filaments whose radius breathes with
    // the spectrum, each strand a fraction of a cycle behind the one inside it.
    const short = Math.min(rect.w, rect.h);
    const hair = hairWidth(short, s.lineThickness, 0.85);
    const rings = clamp(Math.round(strands + 2), 4, 10);
    const alpha = ctx.globalAlpha;
    const cx = rect.x + rect.w / 2;
    const cy = rect.y + rect.h / 2;
    ctx.lineCap = 'round';
    for (let k = 0; k < rings; k += 1) {
      const t = rings === 1 ? 0.5 : k / (rings - 1);
      const scaleR = 0.84 + t * 0.26;
      const points: Array<[number, number]> = [];
      for (let i = 0; i < count; i += 1) {
        const unit = units[i];
        const value = clamp(sampleAt(values, i / count - k * 0.006 + time * speed * 0.004), 0, 1.3);
        const grow = 1 + (value - 0.4) * (0.1 + 0.06 * Math.sin(t * Math.PI));
        points.push([cx + (unit.x - cx) * scaleR * grow, cy + (unit.y - cy) * scaleR * grow]);
      }
      ctx.globalAlpha = alpha * (0.18 + 0.48 * Math.sin(Math.PI * (0.28 + t * 0.72)));
      ctx.lineWidth = Math.max(0.6, hair);
      if (colorAt) {
        strokePathColored(ctx, points, colorAt, (u) => sampleAt(values, u), true);
      } else {
        smoothClosedPath(ctx, points);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = alpha;
    return;
  }

  // bar: a quad that follows the radial direction of its unit
  for (let i = 0; i < count; i += 1) {
    const unit = units[i];
    const value = unitReach(clamp(values[i], 0, 1.3));
    const shade = unitShade(colorAt, i / count, values[i]);
    if (shade) ctx.fillStyle = shade;
    const tipX = direction === 'inward' ? -unit.nx : unit.nx;
    const tipY = direction === 'inward' ? -unit.ny : unit.ny;
    const length = value * (direction === 'inward' ? unit.inLen : unit.outLen);
    const tx = unit.tx * halfWidth;
    const ty = unit.ty * halfWidth;
    ctx.beginPath();
    if (direction === 'both') {
      const half = length / 2;
      ctx.moveTo(unit.x - tx, unit.y - ty);
      ctx.lineTo(unit.x + unit.nx * half - tx, unit.y + unit.ny * half - ty);
      ctx.lineTo(unit.x + unit.nx * half + tx, unit.y + unit.ny * half + ty);
      ctx.lineTo(unit.x + tx, unit.y + ty);
      ctx.lineTo(unit.x - unit.nx * half + tx, unit.y - unit.ny * half + ty);
      ctx.lineTo(unit.x - unit.nx * half - tx, unit.y - unit.ny * half - ty);
    } else {
      ctx.moveTo(unit.x - tx, unit.y - ty);
      ctx.lineTo(unit.x + tipX * length - tx, unit.y + tipY * length - ty);
      ctx.lineTo(unit.x + tipX * length + tx, unit.y + tipY * length + ty);
      ctx.lineTo(unit.x + tx, unit.y + ty);
    }
    ctx.closePath();
    ctx.fill();
  }
}

function clipWidth(s: V2Settings, arc: number): number {
  const width = (arc * s.barWidth * (1 - s.barSpacing * 0.45)) / 2;
  return Math.max(0.6, width);
}

// ── flowing geometries: ribbon & liquid ────────────────────────────────────

function drawRibbon(
  ctx: Ctx,
  values: Float32Array,
  s: V2Settings,
  rect: PixelRect,
  paint: Paint,
  time: number,
  speed: number,
  strands: number,
  colorAt: UnitColorFn | null = null,
): void {
  const count = Math.max(12, values.length);
  const center = rect.y + rect.h / 2;
  // The band meanders across the box and swells with the music; the meander is
  // what makes it read as silk rather than as a thickening line.
  const meander = rect.h * 0.12;
  const minHalf = rect.h * 0.032;
  const maxHalf = rect.h * 0.085;
  const top: Array<[number, number]> = [];
  const bottom: Array<[number, number]> = [];
  for (let i = 0; i < count; i += 1) {
    const u = i / count;
    const x = rect.x + rect.w * u;
    const value = clamp(sampleAt(values, u), 0, 1.3);
    const flow = Math.sin(TAU * (u * 1.5 - time * speed * 0.12));
    const y = center + flow * meander * (0.55 + 0.45 * value);
    const energy = s.direction === 'inward' ? Math.max(0.05, 1.15 - value) : value;
    const half = minHalf + maxHalf * Math.min(1.25, energy);
    top.push([x, y - half]);
    bottom.push([x, y + half * 0.9]);
  }
  ctx.fillStyle = paint;
  ctx.strokeStyle = paint;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (s.style === 'filled-wave') {
    if (colorAt) {
      const gradient = rowGradient(ctx, rect, colorAt, values);
      if (gradient) ctx.fillStyle = gradient;
    }
    smoothPath(ctx, top);
    const back = bottom.slice().reverse();
    for (const [x, y] of back) ctx.lineTo(x, y);
    ctx.closePath();
    ctx.fill();
    ctx.save();
    ctx.lineWidth = Math.max(1, rect.h * 0.004 * (0.5 + s.lineThickness * 2));
    smoothPath(ctx, top);
    ctx.stroke();
    ctx.restore();
    return;
  }
  if (s.style === 'thin-wave') {
    // SILK (WO-01/WO-04): the thick band becomes a bundle of hair-thin strands
    // that run the width of the frame in one long, graceful wave. Neighbouring
    // strands stay close and nearly parallel — the bundle, not a lattice, is
    // what reads as silk — and each strand fades at both ends of its run.
    const strandsCount = clamp(strands * 5, 10, 26);
    const alpha = ctx.globalAlpha;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let k = 0; k < strandsCount; k += 1) {
      const t = strandsCount === 1 ? 0.5 : k / (strandsCount - 1);
      const spread = (t - 0.5) * 2;
      const phase = k * 0.055;
      const weight = Math.sin(Math.PI * (0.12 + 0.8 * t));
      const points: Array<[number, number]> = [];
      for (let i = 0; i < count; i += 1) {
        const u = i / count;
        const x = rect.x + rect.w * u;
        const value = clamp(sampleAt(values, u - k * 0.0035), 0, 1.3);
        // One long S-curve carries the wave; a slow counter-move keeps the
        // bundle from looking ruled without letting the strands cross.
        const primary = Math.sin(TAU * (u * 0.92 - time * speed * 0.09) + phase * 0.6);
        const secondary = Math.sin(TAU * (u * 0.45 + 0.18) - time * speed * 0.04 + phase * 0.35);
        const tremble = Math.sin(TAU * (u * 2.1 + phase)) * 0.008;
        const y =
          center +
          (primary * 0.8 + secondary * 0.2) * rect.h * 0.3 * (0.75 + 0.25 * value) +
          spread * rect.h * (0.03 + 0.035 * weight) +
          tremble * rect.h;
        points.push([x, y]);
      }
      ctx.lineWidth = Math.max(0.55, rect.h * 0.0021 * (0.55 + 0.75 * weight) * (0.6 + s.lineThickness * 1.4));
      ctx.globalAlpha = alpha * (0.12 + 0.4 * weight);
      if (colorAt) strokePathColored(ctx, points, colorAt, (u) => sampleAt(values, u), false);
      else {
        smoothPath(ctx, points);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = alpha;
    return;
  }

  ctx.lineWidth = Math.max(1, rect.h * s.lineThickness * 0.035);
  smoothPath(ctx, top);
  ctx.stroke();
  smoothPath(ctx, bottom);
  ctx.stroke();
}

function drawLiquid(
  ctx: Ctx,
  values: Float32Array,
  s: V2Settings,
  rect: PixelRect,
  paint: Paint,
  time: number,
  speed: number,
  strands: number,
  colorAt: UnitColorFn | null = null,
): void {
  const count = clamp(Math.round(values.length), 24, 160);
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const rx = (rect.w / 2) * 0.52;
  const ry = (rect.h / 2) * 0.52;
  const depth = Math.min(rect.w, rect.h) * 0.34;
  const points: Array<[number, number]> = [];
  for (let i = 0; i < count; i += 1) {
    const u = i / count;
    const angle = u * TAU - Math.PI / 2;
    const value = clamp(sampleAt(values, u), 0, 1.3);
    const swell = Math.sin(TAU * (u * 3 - time * speed * 0.22));
    const grow =
      s.direction === 'inward'
        ? -depth * (value * 0.55 + 0.05) + swell * depth * 0.06
        : depth * (value * 0.62 + 0.03) + swell * depth * 0.08 * (0.4 + value);
    points.push([cx + Math.cos(angle) * (rx + grow), cy + Math.sin(angle) * (ry + grow)]);
  }
  smoothClosedPath(ctx, points);
  if (s.style === 'filled-wave') {
    ctx.fillStyle = paint;
    ctx.fill();
    ctx.save();
    ctx.lineWidth = Math.max(1, Math.min(rect.w, rect.h) * 0.006 * (0.5 + s.lineThickness * 2));
    ctx.strokeStyle = paint;
    ctx.stroke();
    ctx.restore();
    return;
  }
  if (s.style === 'thin-wave') {
    // The same contour repeated as a nest of hair-thin offsets — a liquid that
    // is drawn in lines instead of filled.
    const alpha = ctx.globalAlpha;
    const rings = clamp(strands * 2 + 2, 4, 12);
    ctx.lineCap = 'round';
    for (let k = 0; k < rings; k += 1) {
      const t = rings === 1 ? 0.5 : k / (rings - 1);
      const weight = Math.sin(Math.PI * (0.18 + t * 0.82));
      const contour: Array<[number, number]> = [];
      const shrink = 1 - t * 0.16;
      for (let i = 0; i < count; i += 1) {
        const u = i / count;
        const angle = u * TAU - Math.PI / 2;
        const value = clamp(sampleAt(values, u - k * 0.004), 0, 1.3);
        const swell = Math.sin(TAU * (u * 3 - time * speed * 0.22 + k * 0.03));
        const grow =
          s.direction === 'inward'
            ? -depth * (value * 0.55 + 0.05) + swell * depth * 0.06
            : depth * (value * 0.62 + 0.03) + swell * depth * 0.08 * (0.4 + value);
        contour.push([
          cx + Math.cos(angle) * (rx + grow) * shrink,
          cy + Math.sin(angle) * (ry + grow) * shrink,
        ]);
      }
      ctx.globalAlpha = alpha * (0.2 + 0.5 * weight);
      ctx.lineWidth = Math.max(0.6, Math.min(rect.w, rect.h) * 0.0022 * (0.7 + weight) * (0.6 + s.lineThickness * 1.4));
      if (colorAt) strokePathColored(ctx, contour, colorAt, (u) => sampleAt(values, u), true);
      else {
        smoothClosedPath(ctx, contour);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = alpha;
    return;
  }
  ctx.strokeStyle = paint;
  ctx.lineWidth = Math.max(1, Math.min(rect.w, rect.h) * s.lineThickness * 0.05);
  ctx.lineCap = 'round';
  ctx.stroke();
}

// ── depth geometry: tunnel ─────────────────────────────────────────────────

function drawTunnel(
  ctx: Ctx,
  values: Float32Array,
  s: V2Settings,
  rect: PixelRect,
  paint: Paint,
  time: number,
  speed: number,
  colorAt: UnitColorFn | null = null,
): void {
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const extent = Math.min(rect.w, rect.h) / 2;
  const rings = 7;
  const alpha = ctx.globalAlpha;
  const rotation = time * speed * 0.05;
  ctx.fillStyle = paint;
  ctx.strokeStyle = paint;
  for (let k = rings - 1; k >= 0; k -= 1) {
    const depth = ((k / rings + time * speed * 0.11) % 1 + 1) % 1;
    const radius = extent * (0.1 + 0.92 * Math.pow(depth, 1.15));
    const fade = Math.pow(Math.sin(Math.PI * depth), 0.7);
    if (fade < 0.02) continue;
    const steps = clamp(Math.round(values.length / 2), 16, 96);
    const points: Array<[number, number]> = [];
    const inner: Array<[number, number]> = [];
    for (let i = 0; i < steps; i += 1) {
      const u = i / steps;
      const angle = u * TAU + rotation;
      const value = clamp(sampleAt(values, u), 0, 1.3);
      const r = radius * (1 + 0.16 * (value - 0.42));
      const band = radius * (0.035 + 0.12 * value * (s.direction === 'inward' ? -0.4 : 1));
      points.push([cx + Math.cos(angle) * r, cy + Math.sin(angle) * r]);
      inner.push([cx + Math.cos(angle) * (r - band), cy + Math.sin(angle) * (r - band)]);
    }
    ctx.save();
    ctx.globalAlpha = alpha * fade;
    if (s.style === 'dot') {
      const dots = clamp(Math.round(values.length * 0.75), 12, 72);
      for (let i = 0; i < dots; i += 1) {
        const u = i / dots;
        const angle = u * TAU + rotation;
        const value = clamp(sampleAt(values, u), 0, 1.3);
        const r = radius * (1 + 0.16 * (value - 0.42));
        const size = Math.max(1, extent * 0.012 * (0.5 + value * 1.6) * (0.5 + depth));
        const shade = unitShade(colorAt, u, value);
        if (shade) ctx.fillStyle = shade;
        ctx.beginPath();
        ctx.arc(cx + Math.cos(angle) * r, cy + Math.sin(angle) * r, size, 0, TAU);
        ctx.fill();
      }
    } else if (s.style === 'line') {
      ctx.lineWidth = Math.max(1, extent * 0.012 * (0.5 + s.lineThickness * 2) * (0.6 + depth));
      if (colorAt) strokePathColored(ctx, points, colorAt, (u) => sampleAt(values, u), true);
      else {
        smoothClosedPath(ctx, points);
        ctx.stroke();
      }
    } else {
      ctx.beginPath();
      appendSmoothLoop(ctx, points);
      for (const [x, y] of inner.slice().reverse()) ctx.lineTo(x, y);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
  ctx.globalAlpha = alpha;
}

// ── V2.2 Cutting-Edge geometries: OPAL (arc) & KINETIX (perspective) ───────

/**
 * Sculpts raw spectrum values into dramatic musical architecture so quiet
 * passages carve deep valleys while melodic/bass peaks tower cleanly —
 * eliminating the flat "picket-fence comb" look.
 */
function sculptEnergy(raw: number, u: number, index: number): number {
  const clamped = clamp(raw, 0, 1.3);
  // Emphasize musical contrast & organic harmonic clustering
  const contrast = Math.pow(clamped, 1.65);
  const harmonic = 0.58 + 0.42 * Math.abs(Math.sin(u * Math.PI * 3.2 + 0.6) * 0.65 + Math.cos(index * 1.17) * 0.35);
  return clamp(contrast * 1.38 * harmonic + clamped * 0.14, 0.04, 1.35);
}

/**
 * Draws a true 3D two-faced translucent frosted-glass crystal prism:
 *   - Left lit facet with rich translucent pastel gradient
 *   - Right refracted/shaded bevel facet for architectural 3D volume
 *   - Razor-sharp pearlescent center ridge highlight & top catchlight
 */
function drawCrystalPrism(
  ctx: Ctx,
  bx: number,
  by: number,
  tx: number,
  ty: number,
  baseHalfW: number,
  tipHalfW: number,
  color: string,
  alpha: number,
): void {
  const dx = tx - bx;
  const dy = ty - by;
  const len = Math.hypot(dx, dy);
  if (len < 1.2) return;
  const nx = -dy / len;
  const ny = dx / len;
  const ridgeShift = 0.24; // asymmetric 3D prism ridge offset
  const darkTint = mixHex(color, '#181c36', 0.42);
  const lightTint = mixHex(color, '#ffffff', 0.55);

  ctx.save();

  // 1. Left lit crystal facet (bright translucent pastel glass)
  ctx.beginPath();
  ctx.moveTo(bx - nx * baseHalfW, by - ny * baseHalfW);
  ctx.lineTo(tx - nx * tipHalfW, ty - ny * tipHalfW);
  ctx.lineTo(tx + nx * tipHalfW * ridgeShift, ty + ny * tipHalfW * ridgeShift);
  ctx.lineTo(bx + nx * baseHalfW * ridgeShift, by + ny * baseHalfW * ridgeShift);
  ctx.closePath();
  if (typeof ctx.createLinearGradient === 'function') {
    const gL = ctx.createLinearGradient(bx, by, tx, ty);
    gL.addColorStop(0, hexToRgba(color, alpha * 0.32));
    gL.addColorStop(0.55, hexToRgba(color, alpha * 0.82));
    gL.addColorStop(1, hexToRgba(lightTint, alpha * 0.96));
    ctx.fillStyle = gL;
  } else {
    ctx.fillStyle = color;
  }
  ctx.fill();

  // 2. Right shaded/refracted crystal facet (creates real 3D prism thickness)
  ctx.beginPath();
  ctx.moveTo(bx + nx * baseHalfW * ridgeShift, by + ny * baseHalfW * ridgeShift);
  ctx.lineTo(tx + nx * tipHalfW * ridgeShift, ty + ny * tipHalfW * ridgeShift);
  ctx.lineTo(tx + nx * tipHalfW, ty + ny * tipHalfW);
  ctx.lineTo(bx + nx * baseHalfW, by + ny * baseHalfW);
  ctx.closePath();
  if (typeof ctx.createLinearGradient === 'function') {
    const gR = ctx.createLinearGradient(bx, by, tx, ty);
    gR.addColorStop(0, hexToRgba(darkTint, alpha * 0.22));
    gR.addColorStop(0.65, hexToRgba(darkTint, alpha * 0.58));
    gR.addColorStop(1, hexToRgba(color, alpha * 0.82));
    ctx.fillStyle = gR;
  } else {
    ctx.fillStyle = darkTint;
  }
  ctx.fill();

  // 3. Outer frosted glass edge rim (leading side)
  ctx.beginPath();
  ctx.moveTo(bx - nx * baseHalfW, by - ny * baseHalfW);
  ctx.lineTo(tx - nx * tipHalfW, ty - ny * tipHalfW);
  ctx.strokeStyle = hexToRgba('#ffffff', alpha * 0.62);
  ctx.lineWidth = Math.max(0.65, Math.min(1.5, baseHalfW * 0.16));
  ctx.stroke();

  // 4. Center 3D specular bevel spine (catches studio light along the ridge)
  ctx.beginPath();
  ctx.moveTo(bx + nx * baseHalfW * ridgeShift, by + ny * baseHalfW * ridgeShift);
  ctx.lineTo(tx + nx * tipHalfW * ridgeShift, ty + ny * tipHalfW * ridgeShift);
  if (typeof ctx.createLinearGradient === 'function') {
    const gSpine = ctx.createLinearGradient(bx, by, tx, ty);
    gSpine.addColorStop(0, hexToRgba('#ffffff', alpha * 0.08));
    gSpine.addColorStop(0.7, hexToRgba('#ffffff', alpha * 0.68));
    gSpine.addColorStop(1, hexToRgba('#ffffff', alpha * 0.95));
    ctx.strokeStyle = gSpine;
  } else {
    ctx.strokeStyle = '#ffffff';
  }
  ctx.lineWidth = Math.max(0.7, Math.min(1.7, baseHalfW * 0.18));
  ctx.stroke();

  // 5. Crisp luminous top bevel catchlight
  ctx.beginPath();
  ctx.moveTo(tx - nx * tipHalfW, ty - ny * tipHalfW);
  ctx.lineTo(tx + nx * tipHalfW, ty + ny * tipHalfW);
  ctx.strokeStyle = hexToRgba('#ffffff', alpha * 0.9);
  ctx.lineWidth = Math.max(0.9, Math.min(2.2, tipHalfW * 0.45));
  ctx.stroke();

  ctx.restore();
}

/**
 * Draws a gracefully curved quadratic-Bezier translucent glass ribbon blade
 * for OPAL: organic sweep, frosted translucency, and pearlescent rim sheen.
 */
function drawCurvedGlassRibbon(
  ctx: Ctx,
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number,
  baseHalfW: number,
  tipHalfW: number,
  color: string,
  accentColor: string,
  alpha: number,
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  if (len < 1.5) return;
  const nx = -dy / len;
  const ny = dx / len;
  const midHalfW = baseHalfW * 0.68 + tipHalfW * 0.32;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x0 - nx * baseHalfW, y0 - ny * baseHalfW);
  ctx.quadraticCurveTo(cx - nx * midHalfW, cy - ny * midHalfW, x1 - nx * tipHalfW, y1 - ny * tipHalfW);
  ctx.lineTo(x1 + nx * tipHalfW, y1 + ny * tipHalfW);
  ctx.quadraticCurveTo(cx + nx * midHalfW, cy + ny * midHalfW, x0 + nx * baseHalfW, y0 + ny * baseHalfW);
  ctx.closePath();

  if (typeof ctx.createLinearGradient === 'function') {
    const grad = ctx.createLinearGradient(x0, y0, x1, y1);
    grad.addColorStop(0, hexToRgba(color, alpha * 0.12));
    grad.addColorStop(0.32, hexToRgba(color, alpha * 0.52));
    grad.addColorStop(0.75, hexToRgba(accentColor, alpha * 0.78));
    grad.addColorStop(1, hexToRgba('#ffffff', alpha * 0.9));
    ctx.fillStyle = grad;
  } else {
    ctx.fillStyle = color;
  }
  ctx.fill();

  // Leading pearlescent specular edge
  ctx.beginPath();
  ctx.moveTo(x0 - nx * baseHalfW, y0 - ny * baseHalfW);
  ctx.quadraticCurveTo(cx - nx * midHalfW, cy - ny * midHalfW, x1 - nx * tipHalfW, y1 - ny * tipHalfW);
  ctx.strokeStyle = hexToRgba('#ffffff', alpha * 0.65);
  ctx.lineWidth = Math.max(0.65, Math.min(1.6, baseHalfW * 0.14));
  ctx.stroke();

  // Trailing iridescent tinted edge
  ctx.beginPath();
  ctx.moveTo(x0 + nx * baseHalfW, y0 + ny * baseHalfW);
  ctx.quadraticCurveTo(cx + nx * midHalfW, cy + ny * midHalfW, x1 + nx * tipHalfW, y1 + ny * tipHalfW);
  ctx.strokeStyle = hexToRgba(accentColor, alpha * 0.6);
  ctx.lineWidth = Math.max(0.55, Math.min(1.3, baseHalfW * 0.12));
  ctx.stroke();

  ctx.restore();
}

/**
 * OPAL (`arc`): sweeping asymmetric sculptural arc of overlapping curved
 * translucent frosted-glass ribbons, backed by soft pastel bokeh clouds and
 * dissolving into luminous micro-stardust & gossamer filaments toward the right.
 */
function drawArc(
  ctx: Ctx,
  values: Float32Array,
  s: V2Settings,
  rect: PixelRect,
  config: VisualizerConfig,
  time: number,
  speed: number,
  strands: number,
  colorAt: UnitColorFn | null = null,
): void {
  // Sculptural density: wide overlapping ribbons instead of skinny comb ticks.
  const count = clamp(Math.round(values.length * 0.62), 20, 56);
  const stops = coreStops(config);
  const offset = rampOffset(config, time);
  const baseAlpha = ctx.globalAlpha;
  const asym = s.asymmetry;
  const slot = (rect.w * 0.92) / count;

  // 1. Soft atmospheric pastel bokeh clouds breathing behind the sculpted arc.
  if (typeof ctx.createRadialGradient === 'function') {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const clouds = [
      { ux: 0.18, uy: 0.42, r: 0.34, c: sampleRamp(stops, offset + 0.05), a: 0.22 },
      { ux: 0.46, uy: 0.48, r: 0.32, c: sampleRamp(stops, offset + 0.45), a: 0.2 },
      { ux: 0.74, uy: 0.66, r: 0.28, c: sampleRamp(stops, offset + 0.85), a: 0.16 },
    ];
    for (const cloud of clouds) {
      const gx = rect.x + rect.w * cloud.ux;
      const gy = rect.y + rect.h * cloud.uy;
      const gr = Math.max(rect.w, rect.h) * cloud.r;
      const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
      g.addColorStop(0, hexToRgba(cloud.c, baseAlpha * cloud.a));
      g.addColorStop(0.55, hexToRgba(cloud.c, baseAlpha * cloud.a * 0.32));
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(gx - gr, gy - gr, gr * 2, gr * 2);
    }
    ctx.restore();
  }

  // 2. Gossamer silk filaments threading through the sweeping right-hand tail.
  const ribbonCount = clamp(strands + 3, 4, 7);
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.lineCap = 'round';
  for (let r = 0; r < ribbonCount; r += 1) {
    const rt = ribbonCount === 1 ? 0.5 : r / (ribbonCount - 1);
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < count; i += 1) {
      const u = i / Math.max(1, count - 1);
      const x = rect.x + rect.w * (0.04 + 0.94 * u);
      const energy = sampleAt(values, u);
      const wave = Math.sin(u * Math.PI * 1.4 - 0.4 + time * speed * 0.16 + r * 0.38);
      const spineY =
        rect.y +
        rect.h * (0.72 - 0.22 * Math.sin(u * Math.PI * 1.05) + 0.28 * u * u) +
        wave * rect.h * 0.045 * (0.35 + energy * 0.65) +
        (rt - 0.5) * rect.h * (0.015 + 0.08 * u);
      pts.push([x, spineY]);
    }
    ctx.strokeStyle = hexToRgba(sampleRamp(stops, offset + rt * 0.9), baseAlpha * (0.16 + 0.28 * (1 - Math.abs(rt - 0.5) * 1.4)));
    ctx.lineWidth = Math.max(0.65, Math.min(1.6, rect.h * 0.0032));
    smoothPath(ctx, pts);
    ctx.stroke();
  }
  ctx.restore();

  // 3. Two depth passes (soft background glass sheets + crisp foreground curved ribbons).
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  for (let depthPass = 0; depthPass < 2; depthPass += 1) {
    const isBack = depthPass === 0;
    for (let i = 0; i < count; i += 1) {
      const u = i / Math.max(1, count - 1);
      const raw = sampleAt(values, u);
      const energy = sculptEnergy(raw, u, i + depthPass * 7);

      // Dramatic asymmetric envelope: soaring & dense on left, dissolving smoothly to right.
      const asymEnv = 1 - asym + asym * (1.35 * Math.pow(1 - u, 1.45) + 0.06);
      const x0 = rect.x + rect.w * (0.02 + 0.92 * Math.pow(u, 0.94)) + (isBack ? -slot * 0.45 : 0);
      const spineY =
        rect.y +
        rect.h * (0.82 - 0.24 * Math.sin(u * Math.PI * 1.08) + 0.18 * u * u) +
        (isBack ? rect.h * 0.04 : 0);

      // Progressive graceful sweep bend toward the right tail.
      const tilt = -0.14 + Math.pow(u, 1.28) * 1.38 + Math.sin(time * speed * 0.28 + u * 3.5 + depthPass) * 0.04;
      const length = Math.max(6, rect.h * (0.24 + 0.78 * energy) * asymEnv * (isBack ? 0.88 : 1.06));
      const x1 = x0 + Math.sin(tilt) * length;
      const y1 = spineY - Math.cos(tilt) * length;

      // Quadratic curve control point gives each glass ribbon an organic S-bend instead of a stiff stick.
      const bend = length * (0.14 + 0.24 * u) * (isBack ? -0.6 : 1);
      const cx = (x0 + x1) * 0.5 - Math.cos(tilt) * bend * 0.45;
      const cy = (spineY + y1) * 0.5 - Math.sin(tilt) * bend * 0.35;

      const color = colorAt
        ? colorAt(u, raw)
        : colorMode2(config) === 'solid'
          ? solidColor(config, time)
          : sampleRamp(stops, offset + u * 0.92 + (isBack ? 0.08 : 0));
      const accent = colorAt
        ? mixHex(colorAt(u, raw), '#ffffff', 0.35)
        : colorMode2(config) === 'solid'
          ? mixHex(color, '#ffffff', 0.35)
          : sampleRamp(stops, offset + u * 0.92 + 0.18);

      // Wide overlapping frosted glass sheets on the left, tapering to gossamer needles on the right.
      const widthScale = (1 - u * 0.76) * (0.7 + 0.65 * s.barWidth);
      const baseHalfW = Math.max(0.85, slot * widthScale * (isBack ? 0.88 : 0.66));
      const tipHalfW = Math.max(0.25, baseHalfW * (s.style === 'spike' ? 0.06 : 0.16));
      const unitAlpha = baseAlpha * (isBack ? 0.34 : 0.86) * (0.32 + 0.68 * (1 - u * 0.52));

      if (s.style === 'glass-blade' || s.style === 'spike') {
        drawCurvedGlassRibbon(ctx, x0, spineY, cx, cy, x1, y1, baseHalfW, tipHalfW, color, accent, unitAlpha);
      } else {
        ctx.save();
        ctx.strokeStyle = hexToRgba(color, unitAlpha);
        ctx.lineWidth = Math.max(0.8, baseHalfW * 0.45);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(x0, spineY);
        ctx.quadraticCurveTo(cx, cy, x1, y1);
        ctx.stroke();
        ctx.restore();
      }

      // 4. Luminous iridescent stardust streaming off the sculpted right-hand tail.
      if (!isBack && u > 0.32) {
        for (let d = 0; d < 2; d += 1) {
          const r1 = hash01(i * 5.31 + d * 13.7 + 2.7);
          const r2 = hash01(i * 9.17 + d * 7.1 + 4.3);
          if (r1 > 0.58 + raw * 0.35) continue;
          const drift = (0.12 + r2 * 0.95) * rect.h * 0.2;
          const sx = x1 + Math.sin(tilt + 0.3) * drift + (r1 - 0.5) * rect.w * 0.04;
          const sy = y1 - Math.cos(tilt + 0.3) * drift * 0.45 + Math.sin(time * 1.4 + i + d) * 4;
          const twinkle = 0.4 + 0.6 * Math.sin(TAU * (time * 0.55 + r1 * 2.3 + r2));
          ctx.fillStyle = hexToRgba(accent, baseAlpha * twinkle * (0.3 + 0.65 * raw));
          ctx.beginPath();
          ctx.arc(sx, sy, Math.max(0.7, (1.2 + r2 * 1.8) * (1 - u * 0.3)), 0, TAU);
          ctx.fill();
        }
      }
    }
  }
  ctx.restore();
  ctx.globalAlpha = baseAlpha;
}

/**
 * KINETIX (`perspective`): dramatic diagonal 3D perspective plane of sculpted
 * two-faced frosted crystal prisms receding from foreground-left toward a
 * distant upper-right vanishing point, with diffused pastel floor glow pools,
 * silky perspective reflections, and floating peak catchlights.
 */
function drawPerspective(
  ctx: Ctx,
  values: Float32Array,
  s: V2Settings,
  rect: PixelRect,
  config: VisualizerConfig,
  time: number,
  colorAt: UnitColorFn | null = null,
): void {
  // Architectural prism count: substantial 3D columns with real bevel width, never a toothpick comb.
  const count = clamp(Math.round(values.length * 0.56), 18, 48);
  const stops = coreStops(config);
  const offset = rampOffset(config, time);
  const baseAlpha = ctx.globalAlpha;

  // Dramatic diagonal 3D horizon: low foreground-left → distant upper-right vanishing point.
  const xStart = rect.x + rect.w * 0.04;
  const yStart = rect.y + rect.h * 0.88;
  const xEnd = rect.x + rect.w * 0.97;
  const yEnd = rect.y + rect.h * 0.28;

  // Subtle volumetric light fog along the diagonal horizon plane.
  if (typeof ctx.createRadialGradient === 'function') {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const fx = rect.x + rect.w * 0.44;
    const fy = rect.y + rect.h * 0.56;
    const fr = rect.w * 0.42;
    const fog = ctx.createRadialGradient(fx, fy, 0, fx, fy, fr);
    fog.addColorStop(0, hexToRgba(sampleRamp(stops, offset + 0.5), baseAlpha * 0.14));
    fog.addColorStop(0.6, hexToRgba(sampleRamp(stops, offset + 0.8), baseAlpha * 0.05));
    fog.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = fog;
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    ctx.restore();
  }

  // Draw back-to-front so foreground 3D crystal columns cleanly overlap distant ones.
  for (let i = count - 1; i >= 0; i -= 1) {
    const u = i / Math.max(1, count - 1);
    // Steep perspective foreshortening: near columns bold & wide, far columns compressed toward vanishing point.
    const z = 1 + Math.pow(u, 1.15) * 4.2;
    const pScale = 1 / Math.pow(z, 0.84);
    const projU = 1 - Math.pow(1 - u, 1.48);

    const bx = xStart + (xEnd - xStart) * projU;
    const by = yStart + (yEnd - yStart) * projU;

    const raw = sampleAt(values, u);
    const energy = sculptEnergy(raw, u, i);

    // Editorial mountain-ridge silhouette: towering sculptural crest in mid-left foreground, calm whisper in distance.
    const ridgeMask = 0.28 + 0.92 * Math.sin(Math.pow(u, 0.65) * Math.PI);
    const maxH = rect.h * 0.94 * pScale * ridgeMask;
    const height = Math.max(3, maxH * (0.08 + 0.92 * energy));

    const bladeHalfW = Math.max(
      0.9,
      (rect.w / count) * 0.58 * s.barWidth * (1 - s.barSpacing * 0.35) * pScale * 1.55,
    );
    const tipHalfW = Math.max(0.45, bladeHalfW * (s.style === 'glass-blade' ? 0.34 : 0.88));
    // Perspective camera tilt leaning subtly backward-left as height rises.
    const leanX = -height * 0.13 * pScale;
    const tx = bx + leanX;
    const ty = by - height;

    const color = colorAt
      ? colorAt(u, raw)
      : colorMode2(config) === 'solid'
        ? solidColor(config, time)
        : sampleRamp(stops, offset + u * 0.95);
    const depthAlpha = baseAlpha * (0.2 + 0.8 * pScale);

    // 1. Diffused glossy floor light pool + silky perspective reflection.
    if (s.reflection > 0.01) {
      const refLen = height * (0.38 + 0.3 * s.reflection);
      const refAlpha = depthAlpha * s.reflection * 0.42;

      // Soft ambient color pool bleeding across the dark glossy floor
      if (typeof ctx.createRadialGradient === 'function' && pScale > 0.25) {
        const poolR = Math.max(6, bladeHalfW * 4.5 + refLen * 0.35);
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        const pool = ctx.createRadialGradient(bx, by + refLen * 0.28, 0, bx, by + refLen * 0.28, poolR);
        pool.addColorStop(0, hexToRgba(color, refAlpha * 0.42));
        pool.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = pool;
        ctx.beginPath();
        if (typeof ctx.ellipse === 'function') {
          ctx.ellipse(bx, by + refLen * 0.28, poolR * 0.7, poolR * 0.45, -0.25, 0, TAU);
        } else {
          ctx.arc(bx, by + refLen * 0.28, poolR * 0.5, 0, TAU);
        }
        ctx.fill();
        ctx.restore();
      }

      // Soft downward mirrored prism reflection
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(bx - bladeHalfW, by + 1);
      ctx.lineTo(bx - bladeHalfW * 1.25 - leanX * 0.45, by + refLen);
      ctx.lineTo(bx + bladeHalfW * 1.25 - leanX * 0.45, by + refLen);
      ctx.lineTo(bx + bladeHalfW, by + 1);
      ctx.closePath();
      if (typeof ctx.createLinearGradient === 'function') {
        const rGrad = ctx.createLinearGradient(bx, by, bx, by + refLen);
        rGrad.addColorStop(0, hexToRgba(color, refAlpha * 0.85));
        rGrad.addColorStop(0.55, hexToRgba(color, refAlpha * 0.25));
        rGrad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = rGrad;
      } else {
        ctx.fillStyle = color;
      }
      ctx.fill();
      ctx.restore();
    }

    // 2. Main 3D crystal prism column.
    if (s.style === 'glass-blade') {
      drawCrystalPrism(ctx, bx, by, tx, ty, bladeHalfW, tipHalfW, color, depthAlpha);
    } else if (s.style === 'fine-bar' || s.style === 'line') {
      ctx.save();
      ctx.strokeStyle = hexToRgba(color, depthAlpha);
      ctx.lineWidth = Math.max(0.9, bladeHalfW * 0.85);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(tx, ty);
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.save();
      ctx.fillStyle = hexToRgba(color, depthAlpha);
      if (s.style === 'rounded-bar') {
        roundedRect(ctx, bx - bladeHalfW, ty, bladeHalfW * 2, height, Math.min(bladeHalfW, s.cornerRadius * bladeHalfW));
        ctx.fill();
      } else {
        ctx.fillRect(bx - bladeHalfW, ty, bladeHalfW * 2, height);
      }
      ctx.restore();
    }

    // 3. Subtle floating luminous peak catchlight above towering peaks.
    if (s.peakCaps && energy > 0.35 && pScale > 0.32) {
      const capLift = Math.max(4, (7 + energy * 11) * pScale);
      ctx.save();
      ctx.fillStyle = hexToRgba('#ffffff', depthAlpha * Math.min(0.92, 0.4 + energy * 0.5));
      ctx.beginPath();
      ctx.arc(tx + leanX * 0.08, ty - capLift, Math.max(0.9, bladeHalfW * 0.28), 0, TAU);
      ctx.fill();
      ctx.restore();
    }
  }
  ctx.globalAlpha = baseAlpha;
}

// ── entry point ───────────────────────────────────────────────────────────

/**
 * Draws one V2 visualizer frame into `rect` (the layer box, already translated
 * and rotated by the scene renderer). Returns without drawing when the config
 * carries no geometry, so callers can hand any visualizer config over.
 */
export function drawVisualizerV2(ctx: Ctx, frame: VisualizerFrame, config: VisualizerConfig, rect: PixelRect): void {
  const geometry = clampGeometry(config.geometry);
  if (!geometry || rect.w <= 0 || rect.h <= 0) return;
  const bars = frame.bars;

  const settings = v2Settings(config);
  const profile = motionProfile(config);
  const speed = clamp(config.speed ?? 1, 0.05, 4);
  const intensity = clamp(config.intensity ?? 1, 0, 3);
  const trail = clamp01(config.trail ?? profile.trail);
  const wrap = geometry !== 'linear' && geometry !== 'mirror' && geometry !== 'arc' && geometry !== 'perspective';
  const shift = shapeShift(profile, frame, speed);
  const local: PixelRect = { x: -rect.w / 2, y: -rect.h / 2, w: rect.w, h: rect.h };
  const short = Math.min(rect.w, rect.h);
  const baseAlpha = ctx.globalAlpha;
  const time = frame.time;
  // V3 — one colour function per frame for the whole layer, or `null` when the
  // layer has no colour rendering mode and the single paint is used as before.
  const colorAt = unitColorizer(config, time);
  // A colour rendering mode paints the halo in its own field too: a white shadow
  // over a rainbow of hairlines would repaint the whole shape white (V3).
  const haloColour = colorAt ? mixHex(colorAt(0.5, 0.55), '#FFFFFF', 0.2) : haloColorFor(config, frame.time);

  // Echoes are the trail, so the trail amount alone decides how many copies
  // there are; `layerCount` is the strand/layer depth of the shape itself.
  const echoLayers = clamp(Math.round(trail * 3), 0, 3);
  const passes: Array<{ layer: number; scale: number; alpha: number }> = [];
  for (let i = echoLayers; i >= 1; i -= 1) {
    passes.push({ layer: i, scale: 1 + i * 0.015 + trail * 0.01 * i, alpha: trail * (0.36 / i) });
  }
  passes.push({ layer: 0, scale: 1, alpha: 1 });

  // ── V2.4 AE Audio Spectrum overlays ──────────────────────────────────────
  // The AE renderer reads the same pipeline as the geometric engine (V2.4 /
  // FIX-01): the analysed field is modulated by the Motion Style, laid out by
  // the Spectrum Map — `repeated` on a ring tiles the *balanced* field so the
  // low end cannot own one sector (FIX-02) — and drawn with the Dynamic Colour
  // ramp (FIX-04). An unknown shader id is ignored instead of blanking the
  // layer, so a half-loaded project still shows its geometry (FIX-05).
  if (config.shader && isSupportedShader(config.shader)) {
    const shader = config.shader;
    const ring = isAeRing(shader);
    const map = resolveAeSpectrumMap(geometry, config.spectrumMap);
    const fieldFor = (layer: number): Float32Array => {
      if (!bars || bars.length === 0) return new Float32Array(0);
      // The AE overlay applies Intensity once, in `shader.ts`, and divides the
      // motion style's static level out of the field: the styles then differ in
      // *how* the overlay moves (travel, overshoot, echo, sway) instead of only
      // in how large it is, which is what keeps a one-pixel unit from clipping
      // into a solid band on a loud passage (V2.4 / FIX-01).
      const base = modulateBars(bars, frame, profile, {
        speed,
        intensity: 1,
        layer,
        wrap: ring,
        normalize: true,
        preserveContrast: true,
      });
      return ring ? mapSpectrumRing(base, map) : mapSpectrum(base, map);
    };
    for (const pass of passes) {
      ctx.globalAlpha = baseAlpha * clamp01(pass.alpha);
      drawShaderVisualizer({
        ctx,
        frame,
        config,
        rect,
        shader,
        field: fieldFor(pass.layer),
        passScale: pass.scale,
        passRotation: (pass.layer * Math.PI) / 110,
        shiftX: shift.dx * short * (1 + pass.layer * 0.2),
        shiftY: shift.dy * short * (1 + pass.layer * 0.2),
        shiftRotation: shift.rotation,
      });
    }
    ctx.globalAlpha = baseAlpha;
    return;
  }

  if (!bars || bars.length === 0) return;
  const strands = Math.round(clamp(config.layerCount ?? profile.layers, 1, 4));

  // WO-06 — the analysed field is laid out on the shape by the layer's spectrum
  // map. The map only reorders (or tiles) the same values, so every mode stays
  // as reactive as the analysis itself, and the export reads the same table.
  const spectrumMap: VisualizerSpectrumMapId = resolveSpectrumMap(geometry, config.spectrumMap);
  const valuesFor = (layer: number) =>
    mapSpectrum(modulateBars(bars, frame, profile, { speed, intensity, layer, wrap }), spectrumMap);

  const drawClockOn = (targetCtx: Ctx, layer: number, extraRotation: number, passScale: number) => {
    const values = valuesFor(layer);
    const paint = paintForV2(targetCtx, config, local, time, geometry);
    const paintLayer = layer === 0 || colorMode2(config) !== 'solid' ? paint : solidColor(config, time);
    targetCtx.save();
    targetCtx.translate(
      rect.x + rect.w / 2 + shift.dx * short * (1 + layer * 0.2),
      rect.y + rect.h / 2 + shift.dy * short * (1 + layer * 0.2),
    );
    if (typeof targetCtx.rotate === 'function') targetCtx.rotate(shift.rotation + extraRotation);
    if (typeof targetCtx.scale === 'function') targetCtx.scale(shift.scale * passScale, shift.scale * passScale);
    targetCtx.fillStyle = paintLayer;
    targetCtx.strokeStyle = paintLayer;
    if (geometry === 'linear' || geometry === 'mirror') {
      drawRow(targetCtx, values, settings, local, paintLayer, geometry === 'mirror', colorAt);
    } else if (geometry === 'circular' || geometry === 'elliptical') {
      drawRing(targetCtx, values, settings, local, paintLayer, frame.time, speed, strands, colorAt);
    } else if (geometry === 'ribbon') {
      drawRibbon(targetCtx, values, settings, local, paintLayer, frame.time, speed, strands, colorAt);
    } else if (geometry === 'liquid') {
      drawLiquid(targetCtx, values, settings, local, paintLayer, frame.time, speed, strands, colorAt);
    } else if (geometry === 'arc') {
      drawArc(targetCtx, values, settings, local, config, frame.time, speed, strands, colorAt);
    } else if (geometry === 'perspective') {
      drawPerspective(targetCtx, values, settings, local, config, frame.time, colorAt);
    } else {
      drawTunnel(targetCtx, values, settings, local, paintLayer, frame.time, speed, colorAt);
    }
    targetCtx.restore();
  };

  // V2.2 — Multi-pass additive bloom (1/2 + 1/4 offscreen blur composited with
  // 'lighter') with seamless fallback to single-pass shadowBlur in headless tests.
  // V3 — the colour system's own Glow Intensity multiplies the geometry's glow,
  // so bloom can be tuned without touching the shape's settings.
  // A kick blooms: the halo breathes with the low end instead of sitting at one
  // brightness for the whole song (Reactive Polish 02). It is the same pure
  // function of the frame as every other value here, so the export blooms the
  // same way the preview does.
  const bloomPulse = Math.pow(clamp01(frame.bass ?? 0), 2);
  const glowAmount = clamp01((config.glow ?? 0) * glowIntensityOf(config) * (1 + 0.6 * bloomPulse));
  if (glowAmount > 0.001) {
    const usedMultiPass = drawMultiPassBloom(
      ctx,
      {
        x: rect.x,
        y: rect.y,
        w: rect.w,
        h: rect.h,
        amount: glowAmount,
        haloColor: haloColour,
      },
      (scratch) => drawClockOn(scratch, 0, 0, 1),
    );
    if (!usedMultiPass) {
      ctx.save();
      ctx.shadowColor = haloColour;
      ctx.shadowBlur = glowAmount * clamp(Math.min(rect.w, rect.h) * 0.06, 6, 42);
      ctx.globalAlpha = baseAlpha * 0.45;
      drawClockOn(ctx, 0, 0, 1);
      ctx.restore();
      ctx.globalAlpha = baseAlpha;
    }
  }

  for (const pass of passes) {
    ctx.globalAlpha = baseAlpha * clamp01(pass.alpha);
    drawClockOn(ctx, pass.layer, (pass.layer * Math.PI) / 110, pass.scale);
  }
  ctx.globalAlpha = baseAlpha;
}
