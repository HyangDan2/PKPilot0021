/**
 * Visualizer Engine V2.4 — After Effects Audio Spectrum Overlay Renderer.
 *
 * 100% transparent overlay — NEVER paints or dims the background image/video.
 * Renders crisp pure-white hot-core pills/dots/waves wrapped in a multi-pass
 * coloured optical glow aura (inspired by After Effects Audio Spectrum):
 *   - `ae-horizon` : Full-width horizontal mirrored pill-dot spectrum (L->R musical curve)
 *   - `ae-center`  : Center-symmetrical horizontal mirrored pill-dot spectrum
 *   - `ae-ring`    : Clean circular mirrored pill-dot ring (transparent centre)
 *   - `ae-eclipse` : Tilted -18° asymmetric elliptical mirrored pill-dot ring
 *   - `ae-wave`    : After Effects Analog Lines (crisp white wave + pastel echoes)
 *   - `ae-needle`  : Ultra-fine hairline mirrored needle spectrum
 *
 * V2.4 / FIX-01 — the AE renderer is a consumer of the shared V2 pipeline, not a
 * bypass around it:
 *   - the analysed bar field (`frame.bars`, unchanged FFT) is modulated by the
 *     layer's Motion Style and laid out by its Spectrum Map (`draw.ts` hands the
 *     prepared field in), so Intensity, Speed, Trail, Smoothness and the six
 *     motion styles move the same numbers the geometric engine moves;
 *   - colour comes from `color.ts` (`rampStops` / `sampleRamp` / `rampOffset`),
 *     so Single Colour, Spatial Gradient, Dynamic Colour Cycle, custom stops and
 *     the cycle speed all reach the AE overlay;
 *   - layout geometry (ring radius, protrusion direction, spacing, reach) is a
 *     pure function of the config and the layer box, shared with `extent.ts` so
 *     the selection box and its handles sit on the graphic that is drawn.
 *
 * Pure & deterministic: preview and offline export render identical frames,
 * with zero WebGL dependency and clean headless unit-test support.
 */

import type { VisualizerConfig, VisualizerShaderId } from '../../scene/types';
import type { VisualizerFrame } from '../frame';
import { colorMode2, coreStops, hexToRgba, isHexColor, rampOffset, sampleRamp, sampleRampSpan } from './color';
import { MOTION_PROFILES } from './motion';
import { MAX_UNIT_REACH, unitReach } from './reach';

export interface ShaderRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

type Ctx = CanvasRenderingContext2D;

/** Shaders that wrap around a ring instead of running across the frame. */
export const AE_RING_SHADERS: VisualizerShaderId[] = ['ae-ring', 'ae-eclipse'];

export function isAeRing(shader: VisualizerShaderId): boolean {
  return AE_RING_SHADERS.includes(shader);
}

/** The six V2.4 AE Audio Spectrum overlays this build renders. */
export const SUPPORTED_SHADER_IDS: VisualizerShaderId[] = [
  'ae-horizon',
  'ae-center',
  'ae-ring',
  'ae-eclipse',
  'ae-wave',
  'ae-needle',
];

export function isSupportedShader(value: unknown): value is VisualizerShaderId {
  return typeof value === 'string' && (SUPPORTED_SHADER_IDS as string[]).includes(value);
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

const clamp01 = (v: number) => clamp(v, 0, 1);
const TAU = Math.PI * 2;

/** How much of the free half-extent a peak may fill before its overflow. */
const ROW_FILL = 0.92;
const RING_FILL = 0.94;

/** ECLIPSE tilt, in radians (-18°). */
const ECLIPSE_TILT = (-18 * Math.PI) / 180;

/** Direction of the ECLIPSE flare, measured from the ring's own x axis. */
const ECLIPSE_BIAS = -Math.PI * 0.22;

// ── unit layout (shared by drawing and by the selection bounds) ────────────

export interface AeUnit {
  /** Segment end points in the layer's local pixel space. */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** Position along the shape, 0…1 (colour / ramp position). */
  u: number;
  /** Amplitude the segment was drawn with (0…~1.3). */
  amp: number;
}

export interface AeLayout {
  /** Ring centre (rect centre for rows). */
  cx: number;
  cy: number;
  /** Ring radii, or the row half extents. */
  rx: number;
  ry: number;
  /** Canvas rotation of the ring (ECLIPSE = -18°, else 0). */
  tilt: number;
  /** Unit thickness used by the segment stroke. */
  width: number;
  units: AeUnit[];
}

/** Unit count of a shader for this config. */
export function aeUnitCount(shader: VisualizerShaderId, config: VisualizerConfig): number {
  const fallback = shader === 'ae-needle' ? 148 : isAeRing(shader) ? 120 : 116;
  const requested = Math.round(config.barCount ?? fallback);
  if (shader === 'ae-needle') return clamp(requested, 32, 220);
  if (isAeRing(shader)) return clamp(requested, 40, 240);
  if (shader === 'ae-wave') return 180;
  return clamp(requested, 32, 220);
}

/** Value of a field at a fractional position (wrapping). */
export function sampleField(field: Float32Array, u: number): number {
  const n = field.length;
  if (!n) return 0;
  const wrapped = ((u % 1) + 1) % 1;
  const scaled = wrapped * n;
  const index = Math.floor(scaled) % n;
  const next = (index + 1) % n;
  const frac = scaled - Math.floor(scaled);
  return (field[index] ?? 0) * (1 - frac) + (field[next] ?? 0) * frac;
}

/** Ramanujan's ellipse perimeter. */
function ellipsePerimeter(a: number, b: number): number {
  const h = ((a - b) * (a - b)) / ((a + b) * (a + b));
  return Math.PI * (a + b) * (1 + (3 * h) / (10 + Math.sqrt(4 - 3 * h)));
}

/**
 * Even arc-length positions around an ellipse.
 *
 * A ring spaced by the ellipse parameter bunches its units where the curve is
 * flat and thins them at the ends of the major axis — the "uneven gaps" the
 * elliptical look had. This walks the perimeter instead, so every unit owns the
 * same arc (`fixes FIX-02 / 타원형 막대 간격`).
 */
function arcLengthParameters(rx: number, ry: number, count: number): number[] {
  const steps = Math.max(256, count * 4);
  const xs = new Float64Array(steps + 1);
  const cum = new Float64Array(steps + 1);
  let total = 0;
  let px = rx;
  let py = 0;
  for (let i = 0; i <= steps; i += 1) {
    const t = (i / steps) * TAU;
    const x = rx * Math.cos(t);
    const y = ry * Math.sin(t);
    if (i > 0) {
      total += Math.hypot(x - px, y - py);
      cum[i] = total;
    }
    px = x;
    py = y;
    xs[i] = t;
  }
  const out: number[] = [];
  let cursor = 0;
  for (let i = 0; i < count; i += 1) {
    const target = (i / count) * total;
    while (cursor < steps && cum[cursor + 1] < target) cursor += 1;
    const span = cum[cursor + 1] - cum[cursor];
    const frac = span > 1e-6 ? (target - cum[cursor]) / span : 0;
    out.push(xs[cursor] + (xs[cursor + 1] - xs[cursor]) * frac);
  }
  return out;
}

/** Distance from a point to the box's inscribed ellipse along `n`, in px. */
function edgeReach(px: number, py: number, nx: number, ny: number, a: number, b: number): number {
  const A = (nx / a) * (nx / a) + (ny / b) * (ny / b);
  const B = 2 * ((px * nx) / (a * a) + (py * ny) / (b * b));
  const C = (px / a) * (px / a) + (py / b) * (py / b) - 1;
  const disc = Math.max(0, B * B - 4 * A * C);
  const root = Math.sqrt(disc);
  return Math.max(1.5, (-B + root) / (2 * A));
}

/** ECLIPSE directional flare: a quiet near arc, long rays on the opposite side. */
function asymmetryGain(asym: number, angle: number): number {
  if (asym <= 0.01) return 1;
  return 1 - asym + asym * (0.15 + 1.5 * Math.pow(0.5 + 0.5 * Math.cos(angle - ECLIPSE_BIAS), 2.2));
}

/** The largest asymmetry gain (used by the bounds). */
export const MAX_ASYMMETRY_GAIN = 1.65;

/**
 * Lays the AE overlay out on the layer box.
 *
 * `amplitude(i, u)` supplies the 0…1.3 value each unit draws; the bounds pass
 * hands in a constant `MAX_UNIT_REACH` so the selection covers the loudest peak
 * the music can draw without the box ever moving with the beat.
 */
export function aeLayout(
  shader: VisualizerShaderId,
  config: VisualizerConfig,
  rect: ShaderRect,
  amplitude: (index: number, u: number) => number,
): AeLayout {
  const count = aeUnitCount(shader, config);
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const short = Math.min(rect.w, rect.h);
  const radius = clamp(config.radius ?? 0.45, 0.05, 0.95);
  const direction = config.direction ?? 'outward';
  const units: AeUnit[] = [];

  if (!isAeRing(shader)) {
    const step = rect.w / Math.max(1, count - 1);
    const scale = rect.w / 1280;
    const width =
      shader === 'ae-needle'
        ? clamp(step * 0.22, 1.1, 2.6)
        : clamp(Math.min(step * 0.46, 5 * scale), 1.8, 6);
    const maxHalf = (rect.h / 2) * ROW_FILL;
    for (let i = 0; i < count; i += 1) {
      const u = count > 1 ? i / (count - 1) : 0;
      // CENTER keeps the low end in the middle of the frame; every other row
      // runs low→high from left to right, like the After Effects effect.
      const fieldU = shader === 'ae-center' ? Math.abs(u * 2 - 1) : u;
      const amp = unitReach(clamp(amplitude(i, fieldU), 0, 1.3));
      const x = rect.x + u * rect.w;
      const half = Math.max(0.08, amp * maxHalf);
      units.push({ x1: x, y1: cy - half, x2: x, y2: cy + half, u, amp });
    }
    return { cx, cy, rx: rect.w / 2, ry: rect.h / 2, tilt: 0, width, units };
  }

  // ── ring ────────────────────────────────────────────────────────────────
  const geometry = config.geometry;
  const circular = geometry === 'circular';
  const rx = (circular ? short / 2 : rect.w / 2) * radius;
  const ry = (circular ? short / 2 : rect.h / 2) * radius;
  const tilt = shader === 'ae-eclipse' ? ECLIPSE_TILT : 0;
  const params = arcLengthParameters(rx, ry, count);
  const arc = ellipsePerimeter(rx, ry) / count;
  const width = clamp(arc * 0.42, 1.4, 5.5);
  const asym = shader === 'ae-eclipse' ? clamp01(config.asymmetry ?? 0.85) : 0;
  // The ring grows towards a *concentric* copy of itself at the layer edge. A
  // circle therefore grows by the same amount all the way round instead of
  // stretching into a blob towards the wide sides of a wide box, and an ellipse
  // keeps its own proportions (FIX-02 — 돌출 방향·간격).
  const boxA = Math.max(1, rx / Math.max(0.05, radius));
  const boxB = Math.max(1, ry / Math.max(0.05, radius));

  for (let i = 0; i < count; i += 1) {
    const t = params[i];
    const cos = Math.cos(t);
    const sin = Math.sin(t);
    const px = rx * cos;
    const py = ry * sin;
    // Normal of the ellipse at parameter t is (cos/rx, sin/ry).
    const nxRaw = cos / Math.max(1e-3, rx);
    const nyRaw = sin / Math.max(1e-3, ry);
    const len = Math.hypot(nxRaw, nyRaw) || 1;
    const nx = nxRaw / len;
    const ny = nyRaw / len;
    const u = i / count;
    const amp = unitReach(clamp(amplitude(i, u), 0, 1.3));
    const boost = asymmetryGain(asym, t - Math.PI / 2);
    const outer = amp * edgeReach(px, py, nx, ny, boxA, boxB) * RING_FILL * boost;
    const inner = amp * Math.max(1.5, Math.abs(px * nx + py * ny)) * RING_FILL;
    let from = 0;
    let to = 0;
    if (direction === 'inward') {
      from = -Math.max(0.08, inner);
      to = 0;
    } else if (direction === 'both') {
      from = -Math.max(0.04, inner * 0.5);
      to = Math.max(0.04, outer * 0.5);
    } else {
      from = 0;
      to = Math.max(0.08, outer);
    }
    units.push({
      x1: cx + px + nx * from,
      y1: cy + py + ny * from,
      x2: cx + px + nx * to,
      y2: cy + py + ny * to,
      u,
      amp,
    });
  }
  return { cx, cy, rx, ry, tilt, width, units };
}

/**
 * The amplitudes one overlay draws for a prepared bar field.
 *
 * The field arrives already modulated by the Motion Style and laid out by the
 * Spectrum Map, so this only does what an After Effects spectrum does on top of
 * an analysis: the horizon keeps its musical curve (low end left, tapering to
 * the treble), Intensity is applied once, and a local-contrast pass keeps tall
 * spikes standing next to quiet pearl dots instead of blurring the whole row
 * into one plateau on a loud passage.
 *
 * Nothing here invents energy: every value is a monotone function of a value the
 * analysis produced, so a quiet bar stays quiet and the export reads the same
 * numbers as the preview.
 */
export function aeUnitValues(
  shader: VisualizerShaderId,
  config: VisualizerConfig,
  field: Float32Array,
  count: number,
): Float32Array {
  const out = new Float32Array(count);
  if (!field.length || count <= 0) return out;
  const ring = isAeRing(shader);
  const intensity = clamp(config.intensity ?? 1, 0.2, 2.5);
  const raw = new Float32Array(count);

  for (let i = 0; i < count; i += 1) {
    const u = count > 1 ? i / (count - 1) : 0;
    const fieldU = shader === 'ae-center' ? Math.abs(u * 2 - 1) : u;
    let value = sampleField(field, fieldU);
    // A row keeps the AE frequency curve: the low end on the left carries the
    // body of the mix and the treble settles towards the right. A ring has no
    // left or right — its Spectrum Map balances the circumference instead.
    if (!ring) value *= 1 - Math.pow(u, 1.55) * 0.55;
    raw[i] = clamp(value * intensity, 0, 1.6);
  }

  // Local contrast: a unit that stands above its neighbours is a spike, one that
  // sits in a loud plateau stays a plateau — the same shape the analysis has,
  // only separated enough to read as a spectrum instead of a wall.
  const strength = ring ? 0.5 : 0.72;
  for (let i = 0; i < count; i += 1) {
    // A ring wraps: the neighbours of the first unit are the last one and the
    // second, so the top of the circle is filtered like every other point and
    // no seam appears there (FIX-02 — 원형 연결부 불연속 제거).
    const prev = ring ? raw[(i - 1 + count) % count] : raw[Math.max(0, i - 1)];
    const curr = raw[i];
    const next = ring ? raw[(i + 1) % count] : raw[Math.min(count - 1, i + 1)];
    const localAvg = (prev + curr + next) / 3;
    const sharpened = curr + (curr - localAvg) * strength;
    const shaped = Math.pow(clamp(sharpened, 0, 1.5), 1.26);
    out[i] = shaped < 0.045 ? 0 : displayAmplitude(shaped);
  }
  return out;
}

/**
 * Height curve of one AE unit.
 *
 * Below the knee the height is the value 1:1 (a quiet passage keeps the
 * proportions it always had). Above it the top of the range is compressed into
 * the remaining headroom instead of being clipped flat, so the loudest bins stay
 * distinguishable from the merely loud ones even on a dense, loud passage.
 */
export function displayAmplitude(value: number): number {
  const knee = 0.7;
  const x = clamp(value, 0, 1.35);
  if (x <= knee) return x;
  return knee + (1 - knee) * ((x - knee) / (1.35 - knee));
}

// ── colour ────────────────────────────────────────────────────────────────

/**
 * Colour of one unit along the shape (V2.4 / FIX-04).
 *
 * `solid`       the user's own colour everywhere;
 * `gradient`    the palette (or the user's stops) laid along the shape, with
 *               `gradientAngle` tilting the axis of a row;
 * `cycle`       the same ramp sliding through itself at `cycleSpeed`.
 * The white hot core is added by the renderer on top, so a custom single colour
 * never has to carry the peak brightness itself.
 */
export function aeColorAt(config: VisualizerConfig, u: number, time: number): string {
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

// ── drawing ───────────────────────────────────────────────────────────────

/**
 * Strokes the units in colour buckets: a wide optical aura, a tight halo and a
 * pure-white hot core. Bucketing keeps the per-unit gradient while drawing a
 * handful of batched paths instead of one shadowed stroke per unit.
 */
function strokeUnits(
  ctx: Ctx,
  layout: AeLayout,
  config: VisualizerConfig,
  time: number,
  glowAmount: number,
  scale: number,
): void {
  const glow = clamp01(glowAmount);
  const width = layout.width;
  const buckets = 12;
  const groups: AeUnit[][] = Array.from({ length: buckets }, () => []);
  for (const unit of layout.units) groups[Math.min(buckets - 1, Math.floor(unit.u * buckets))].push(unit);

  const path = (units: AeUnit[]) => {
    ctx.beginPath();
    for (const unit of units) {
      ctx.moveTo(unit.x1, unit.y1);
      ctx.lineTo(unit.x2, unit.y2);
    }
  };

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (glow > 0.02) {
    // Pass 1 — wide velvety aura.
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.lineWidth = width * (2.5 + glow * 1.1);
    ctx.shadowBlur = Math.max(3, 22 * scale * glow);
    for (let b = 0; b < buckets; b += 1) {
      const units = groups[b];
      if (!units.length) continue;
      const colour = aeColorAt(config, (b + 0.5) / buckets, time);
      ctx.strokeStyle = hexToRgba(colour, 0.4 * glow);
      ctx.shadowColor = hexToRgba(colour, 0.85 * glow);
      path(units);
      ctx.stroke();
    }
    ctx.restore();

    // Pass 2 — tight inner halo around the core.
    ctx.save();
    ctx.lineWidth = width * 1.46;
    ctx.shadowBlur = Math.max(2, 8 * scale * glow);
    for (let b = 0; b < buckets; b += 1) {
      const units = groups[b];
      if (!units.length) continue;
      const colour = aeColorAt(config, (b + 0.5) / buckets, time);
      ctx.strokeStyle = hexToRgba(colour, 0.62 * Math.min(1, glow + 0.25));
      ctx.shadowColor = hexToRgba(colour, 0.8 * glow);
      path(units);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Pass 3 — razor-sharp pure white hot core, always on top of its own glow.
  ctx.strokeStyle = 'rgba(255,255,255,0.97)';
  ctx.lineWidth = width;
  ctx.shadowBlur = 0;
  path(layout.units);
  ctx.stroke();
  ctx.restore();
}

function drawAnalogWave(ctx: Ctx, frame: VisualizerFrame, config: VisualizerConfig, rect: ShaderRect): void {
  const glow = clamp01(config.glow ?? 0.65);
  const intensity = clamp(config.intensity ?? 1, 0.2, 2.5);
  const speed = clamp(config.speed ?? 1, 0.05, 4);
  const t = frame.time * speed;
  const wave = frame.wave;
  const bars = frame.bars;
  const scale = rect.w / 1280;
  const cy = rect.y + rect.h / 2;
  const pts = 180;
  const time = frame.time;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (let k = 2; k >= 0; k -= 1) {
    ctx.beginPath();
    for (let i = 0; i <= pts; i += 1) {
      const u = i / pts;
      const env = Math.pow(Math.sin(u * Math.PI), 1.35);
      const x = rect.x + u * rect.w;
      const wSample = wave && wave.length > 0 ? (wave[Math.floor(u * (wave.length - 1))] ?? 0) : 0;
      const bSample = bars && bars.length > 0 ? (bars[Math.floor(Math.pow(u, 0.8) * (bars.length - 1))] ?? 0) : 0;
      const harmonic =
        Math.sin(u * Math.PI * (6 + k * 3) - t * (2.2 + k * 0.6)) * (0.25 + bSample * 0.95) +
        wSample * (k === 0 ? 1.15 : 0.65);
      const amp = rect.h * (0.32 - k * 0.07) * env * intensity;
      const y = cy + harmonic * amp;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }

    if (k === 0) {
      if (glow > 0.02) {
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        const colour = aeColorAt(config, 0.5, time);
        ctx.strokeStyle = hexToRgba(colour, 0.55 * glow);
        ctx.lineWidth = Math.max(2.4, 5.5 * scale);
        ctx.shadowColor = hexToRgba(colour, 0.9 * glow);
        ctx.shadowBlur = Math.max(4, 14 * scale * glow);
        ctx.stroke();
        ctx.restore();
      }
      ctx.strokeStyle = 'rgba(255,255,255,0.96)';
      ctx.lineWidth = Math.max(1.2, 2.2 * scale);
      ctx.shadowBlur = 0;
      ctx.stroke();
    } else {
      ctx.strokeStyle = hexToRgba(aeColorAt(config, k === 1 ? 0.3 : 0.75, time), 0.42 - k * 0.1);
      ctx.lineWidth = Math.max(0.9, (1.5 - k * 0.25) * scale);
      ctx.shadowBlur = 0;
      ctx.stroke();
    }
  }
  ctx.restore();
}

export interface AeDrawInput {
  ctx: Ctx;
  frame: VisualizerFrame;
  config: VisualizerConfig;
  rect: ShaderRect;
  shader: VisualizerShaderId;
  /** The modulated, mapped bar field this pass draws (length = analysis bins). */
  field: Float32Array;
  /** Echo/afterimage pass scale and extra rotation (set by `draw.ts`). */
  passScale?: number;
  passRotation?: number;
  /** Whole-shape motion of the layer's Motion Style, in px and radians. */
  shiftX?: number;
  shiftY?: number;
  shiftRotation?: number;
}

/**
 * Main entry point for V2.4 After Effects Audio Spectrum transparent overlays.
 */
export function drawShaderVisualizer(input: AeDrawInput): void {
  const { ctx, frame, config, rect, shader, field } = input;
  if (rect.w <= 0 || rect.h <= 0) return;
  if (shader === 'ae-wave') {
    drawAnalogWave(ctx, frame, config, rect);
    return;
  }
  if (!field.length) return;

  const values = aeUnitValues(shader, config, field, aeUnitCount(shader, config));
  const layout = aeLayout(shader, config, rect, (index) => values[index] ?? 0);
  // The aura is measured off the frame like the original effect: a 1080p layer
  // gets the wide AE glow, a small one a proportionally smaller halo.
  const scale = Math.max(rect.w, rect.h) / 1280;
  const time = frame.time;

  ctx.save();
  ctx.translate(layout.cx + (input.shiftX ?? 0), layout.cy + (input.shiftY ?? 0));
  if (typeof ctx.rotate === 'function') ctx.rotate(layout.tilt + (input.shiftRotation ?? 0) + (input.passRotation ?? 0));
  if (typeof ctx.scale === 'function') {
    const passScale = input.passScale ?? 1;
    if (passScale !== 1) ctx.scale(passScale, passScale);
  }
  ctx.translate(-layout.cx, -layout.cy);
  strokeUnits(ctx, layout, config, time, config.glow ?? 0.62, scale);
  ctx.restore();
}

// ── selection envelope ────────────────────────────────────────────────────

export interface AeEnvelope {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * The area the AE overlay paints at full swing, relative to the layer centre —
 * the same layout the renderer uses, with every unit at its maximum reach, so
 * the selection box and its handles sit on the graphic and nothing it draws is
 * left outside the box.
 */
export function aeEnvelope(shader: VisualizerShaderId, config: VisualizerConfig, rect: ShaderRect): AeEnvelope {
  const width = rect.w;
  const height = rect.h;
  const layout = aeLayout(shader, config, rect, () => MAX_UNIT_REACH);
  const halfStroke = Math.max(1, layout.width / 2);
  const profile = MOTION_PROFILES[config.motionStyle ?? 'serene'] ?? MOTION_PROFILES.serene;
  const rotate = layout.tilt + Math.abs(profile.spin);
  const cos = Math.cos(rotate);
  const sin = Math.sin(rotate);
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  let left = 0;
  let right = 0;
  let top = 0;
  let bottom = 0;
  for (const unit of layout.units) {
    for (const [x, y] of [
      [unit.x1, unit.y1],
      [unit.x2, unit.y2],
    ]) {
      const lx = x - cx;
      const ly = y - cy;
      const rx = lx * cos - ly * sin;
      const ry = lx * sin + ly * cos;
      left = Math.min(left, rx - halfStroke);
      right = Math.max(right, rx + halfStroke);
      top = Math.min(top, ry - halfStroke);
      bottom = Math.max(bottom, ry + halfStroke);
    }
  }
  // The whole shape can sway with its motion style; the box must follow that
  // far edge too, or a swaying ring would leave its handles behind.
  const sway = Math.abs(profile.sway) * Math.min(width, height);
  left -= sway;
  right += sway;
  top -= sway;
  bottom += sway;
  return { left, right, top, bottom };
}
