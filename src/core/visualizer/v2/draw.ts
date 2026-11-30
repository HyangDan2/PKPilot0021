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
import { colorMode2, haloColorFor, paintForV2, solidColor, type Paint } from './color';
import { modulateBars, motionProfile, shapeShift } from './motion';
import { mapSpectrum, resolveSpectrumMap, type VisualizerSpectrumMapId } from './mapping';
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
      outLen: Math.max(2, s1),
      inLen: Math.max(2, -s2),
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

// ── horizontal geometries: linear & mirror ─────────────────────────────────

function drawRow(
  ctx: Ctx,
  values: Float32Array,
  s: V2Settings,
  rect: PixelRect,
  paint: Paint,
  mirrored: boolean,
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
      // A small always-on base keeps the row legible in quiet passages, which
      // is the restrained look the reference asks for (PURE).
      const length = Math.max(hair, (0.16 + 0.84 * value) * (mirrored ? span / 2 : span));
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
      const rotation = Math.atan2(unit.ny, unit.nx);
      radialFrame(ctx, unit.x, unit.y, rotation, () => {
        if (direction === 'outward') {
          // A small always-on base keeps a dense rounded ring readable in the
          // quiet bars instead of breaking into a dotted outline.
          const length = Math.max(2, (0.18 + 0.82 * value) * unit.outLen);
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
    ctx.lineCap = 'butt';
    ctx.lineWidth = hair;
    for (let i = 0; i < count; i += 1) {
      const unit = units[i];
      const value = unitReach(clamp(values[i], 0, 1.3));
      const inward = direction === 'inward';
      const reach = inward ? unit.inLen : unit.outLen;
      const nx = inward ? -unit.nx : unit.nx;
      const ny = inward ? -unit.ny : unit.ny;
      // A small always-on base keeps the ring legible between hits; the music
      // then only has to extend a hairline that is already there.
      const base = 0.18 + 0.82 * value;
      const length = reach * base * (direction === 'both' ? 0.55 : 1);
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
        const half = Math.max(0.5, hair * 1.35);
        ctx.beginPath();
        ctx.moveTo(x0 - unit.tx * half, y0 - unit.ty * half);
        ctx.lineTo(x1, y1);
        ctx.lineTo(x0 + unit.tx * half, y0 + unit.ty * half);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x0 + nx * length * 0.12, y0 + ny * length * 0.12);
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
      smoothClosedPath(ctx, points);
      ctx.stroke();
    }
    ctx.globalAlpha = alpha;
    return;
  }

  // bar: a quad that follows the radial direction of its unit
  for (let i = 0; i < count; i += 1) {
    const unit = units[i];
    const value = unitReach(clamp(values[i], 0, 1.3));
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
      smoothPath(ctx, points);
      ctx.stroke();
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
      smoothClosedPath(ctx, contour);
      ctx.stroke();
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
        ctx.beginPath();
        ctx.arc(cx + Math.cos(angle) * r, cy + Math.sin(angle) * r, size, 0, TAU);
        ctx.fill();
      }
    } else if (s.style === 'line') {
      ctx.lineWidth = Math.max(1, extent * 0.012 * (0.5 + s.lineThickness * 2) * (0.6 + depth));
      smoothClosedPath(ctx, points);
      ctx.stroke();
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
  if (!bars || bars.length === 0) return;

  const settings = v2Settings(config);
  const profile = motionProfile(config);
  const speed = clamp(config.speed ?? 1, 0.05, 4);
  const intensity = clamp(config.intensity ?? 1, 0, 3);
  const trail = clamp01(config.trail ?? profile.trail);
  const wrap = geometry !== 'linear' && geometry !== 'mirror';
  const shift = shapeShift(profile, frame, speed);
  const local: PixelRect = { x: -rect.w / 2, y: -rect.h / 2, w: rect.w, h: rect.h };
  const short = Math.min(rect.w, rect.h);
  const baseAlpha = ctx.globalAlpha;
  const time = frame.time;
  const paint = paintForV2(ctx, config, local, time, geometry);

  // Echoes are the trail, so the trail amount alone decides how many copies
  // there are; `layerCount` is the strand/layer depth of the shape itself.
  const echoLayers = clamp(Math.round(trail * 3), 0, 3);
  const passes: Array<{ layer: number; scale: number; alpha: number }> = [];
  for (let i = echoLayers; i >= 1; i -= 1) {
    passes.push({ layer: i, scale: 1 + i * 0.02 + trail * 0.015 * i, alpha: trail * (0.42 / i) });
  }
  passes.push({ layer: 0, scale: 1, alpha: 1 });
  const strands = Math.round(clamp(config.layerCount ?? profile.layers, 1, 4));

  // WO-06 — the analysed field is laid out on the shape by the layer's spectrum
  // map. The map only reorders (or tiles) the same values, so every mode stays
  // as reactive as the analysis itself, and the export reads the same table.
  const spectrumMap: VisualizerSpectrumMapId = resolveSpectrumMap(geometry, config.spectrumMap);
  const valuesFor = (layer: number) =>
    mapSpectrum(modulateBars(bars, frame, profile, { speed, intensity, layer, wrap }), spectrumMap);

  const drawClock = (layer: number, extraRotation: number, passScale: number) => {
    const values = valuesFor(layer);
    const paintLayer = layer === 0 || colorMode2(config) !== 'solid' ? paint : solidColor(config, time);
    ctx.save();
    ctx.translate(
      rect.x + rect.w / 2 + shift.dx * short * (1 + layer * 0.2),
      rect.y + rect.h / 2 + shift.dy * short * (1 + layer * 0.2),
    );
    ctx.rotate(shift.rotation + extraRotation);
    ctx.scale(shift.scale * passScale, shift.scale * passScale);
    ctx.fillStyle = paintLayer;
    ctx.strokeStyle = paintLayer;
    if (geometry === 'linear' || geometry === 'mirror') {
      drawRow(ctx, values, settings, local, paintLayer, geometry === 'mirror');
    } else if (geometry === 'circular' || geometry === 'elliptical') {
      drawRing(ctx, values, settings, local, paintLayer, frame.time, speed, strands);
    } else if (geometry === 'ribbon') {
      drawRibbon(ctx, values, settings, local, paintLayer, frame.time, speed, strands);
    } else if (geometry === 'liquid') {
      drawLiquid(ctx, values, settings, local, paintLayer, frame.time, speed, strands);
    } else {
      drawTunnel(ctx, values, settings, local, paintLayer, frame.time, speed);
    }
    ctx.restore();
  };

  // WO-02 — a soft halo and a crisp core are two different pictures. The halo
  // is the shape drawn once more, faintly, inside a wide shadow; the core is
  // then drawn clean on top, so the outline stays sharp instead of being eaten
  // by its own glow. Echo copies stay inside the halo and never get a core.
  const glowAmount = clamp01(config.glow ?? 0);
  if (glowAmount > 0.001) {
    ctx.save();
    ctx.shadowColor = haloColorFor(config, frame.time);
    ctx.shadowBlur = glowAmount * clamp(Math.min(rect.w, rect.h) * 0.06, 6, 42);
    ctx.globalAlpha = baseAlpha * 0.45;
    drawClock(0, 0, 1);
    ctx.restore();
    ctx.globalAlpha = baseAlpha;
  }

  for (const pass of passes) {
    ctx.globalAlpha = baseAlpha * clamp01(pass.alpha);
    drawClock(pass.layer, (pass.layer * Math.PI) / 90, pass.scale);
  }
  ctx.globalAlpha = baseAlpha;
}
