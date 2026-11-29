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
import { colorMode2, glowColorFor, paintForV2, solidColor, type Paint } from './color';
import { modulateBars, motionProfile, shapeShift } from './motion';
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

/** Square-ish glow around the main shape only; echoes stay cheap. */
function glowWrap(
  ctx: Ctx,
  config: VisualizerConfig,
  rect: PixelRect,
  time: number,
  draw: () => void,
): void {
  const amount = clamp01(config.glow ?? 0);
  if (amount <= 0.001) {
    draw();
    return;
  }
  ctx.save();
  ctx.shadowColor = glowColorFor(config, time);
  ctx.shadowBlur = amount * Math.max(10, Math.min(90, Math.min(rect.w, rect.h) * 0.07));
  draw();
  ctx.restore();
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
 * wide layer gives a wide ring (Elliptical) and a square one a circle; the layer
 * rotation is already applied by the caller.
 */
function ringUnits(count: number, rect: PixelRect, radiusFrac: number): RingUnit[] {
  const a = Math.max(1, rect.w / 2);
  const b = Math.max(1, rect.h / 2);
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
  const unitW = Math.max(1, slot * s.barWidth * (1 - s.barSpacing * 0.45));
  const span = rect.h;
  const center = rect.y + rect.h / 2;
  const bottom = rect.y + rect.h;
  const baseFromTop = s.direction === 'inward';
  const centered = s.direction === 'both' || s.direction === 'outward';
  const xAt = (index: number) => rect.x + index * slot + (slot - unitW) / 2;
  ctx.fillStyle = paint;
  ctx.strokeStyle = paint;

  if (s.style === 'filled-wave') {
    const step = count > 1 ? rect.w / (count - 1) : rect.w;
    const top: Array<[number, number]> = [];
    const bottomEdge: Array<[number, number]> = [];
    for (let i = 0; i < count; i += 1) {
      const value = Math.min(1, clamp(values[i], 0, 1.3));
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
      const value = Math.min(1, clamp(values[i], 0, 1.3));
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
      const value = Math.min(1, clamp(values[i], 0, 1.3));
      const x = xAt(i) + unitW / 2;
      const length = value * (mirrored ? span / 2 : span);
      const radius = Math.max(1, unitW * (0.34 + value * 0.55));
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
      const value = Math.min(1, clamp(values[i], 0, 1.3));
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

  // bar / rounded-bar
  for (let i = 0; i < count; i += 1) {
    // The box is the limit: an overshoot may look springier, never spill out.
    const value = Math.min(1, clamp(values[i], 0, 1.3));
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
): void {
  const count = values.length;
  if (!count) return;
  const units = ringUnits(count, rect, s.radius);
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
      const value = clamp(values[i], 0, 1.3);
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
      const value = Math.min(1, clamp(values[i], 0, 1.3));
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
      const value = Math.min(1, clamp(values[i], 0, 1.3));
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
      const value = clamp(values[i], 0, 1.3);
      const length = value * (direction === 'inward' ? unit.inLen : unit.outLen);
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
      const value = clamp(values[i], 0, 1.3);
      const rotation = Math.atan2(unit.ny, unit.nx);
      radialFrame(ctx, unit.x, unit.y, rotation, () => {
        if (direction === 'outward') {
          const length = Math.max(1, value * unit.outLen);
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

  // bar: a quad that follows the radial direction of its unit
  for (let i = 0; i < count; i += 1) {
    const unit = units[i];
    const value = clamp(values[i], 0, 1.3);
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
  const layers = Math.round(clamp(config.layerCount ?? profile.layers, 1, 4));
  const wrap = geometry !== 'linear' && geometry !== 'mirror';
  const shift = shapeShift(profile, frame, speed);
  const local: PixelRect = { x: -rect.w / 2, y: -rect.h / 2, w: rect.w, h: rect.h };
  const short = Math.min(rect.w, rect.h);
  const baseAlpha = ctx.globalAlpha;
  const time = frame.time;
  const paint = paintForV2(ctx, config, local, time, geometry);

  const echoLayers = Math.max(0, Math.min(3, Math.max(layers - 1, Math.round(trail * 3))));
  const passes: Array<{ layer: number; scale: number; alpha: number }> = [];
  for (let i = echoLayers; i >= 1; i -= 1) {
    passes.push({ layer: i, scale: 1 + i * 0.03 + trail * 0.02 * i, alpha: trail * (0.5 / i) });
  }
  passes.push({ layer: 0, scale: 1, alpha: 1 });

  const valuesFor = (layer: number) =>
    modulateBars(bars, frame, profile, { speed, intensity, layer, wrap });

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
      drawRing(ctx, values, settings, local, paintLayer);
    } else if (geometry === 'ribbon') {
      drawRibbon(ctx, values, settings, local, paintLayer, time, speed);
    } else if (geometry === 'liquid') {
      drawLiquid(ctx, values, settings, local, paintLayer, time, speed);
    } else {
      drawTunnel(ctx, values, settings, local, paintLayer, time, speed);
    }
    ctx.restore();
  };

  glowWrap(ctx, config, rect, time, () => {
    for (const pass of passes) {
      ctx.globalAlpha = baseAlpha * clamp01(pass.alpha);
      drawClock(pass.layer, (pass.layer * Math.PI) / 90, pass.scale);
    }
    ctx.globalAlpha = baseAlpha;
  });
}
