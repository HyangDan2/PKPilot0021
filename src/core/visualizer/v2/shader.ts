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
import { coreColorMode, glowColorAt, hexToRgba, isHexColor, rampColorAt } from './color';
import { unitColorizer } from '../v3/colorRender';
import { MOTION_PROFILES, motionProfile } from './motion';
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
 * Colour of one unit along the shape (V2.4 / FIX-04, shared since V2.4.1).
 *
 * `solid`       the user's own colour everywhere;
 * `gradient`    the palette (or the user's stops) laid along the shape, with
 *               `gradientAngle` tilting the axis of a row;
 * `cycle`       the same ramp sliding through itself at `cycleSpeed`.
 * The core line takes this colour only in `Follow Palette` mode; the aura always
 * does (`color.ts`), which is what keeps the two independent (FIX-03).
 */
export function aeColorAt(config: VisualizerConfig, u: number, time: number): string {
  return rampColorAt(config, u, time);
}

/**
 * Colour of one AE unit, V3-aware (Gate 1).
 *
 * With a colour rendering mode set the unit takes that mode's colour at its own
 * position and amplitude; without one it keeps the ramp it always used, so an
 * AE overlay that predates V3 draws the same picture.
 */
export function aeUnitColorAt(config: VisualizerConfig, u: number, amp: number, time: number, circular = false): string {
  const colorAt = unitColorizer(config, time, circular);
  return colorAt ? colorAt(u, amp) : glowColorAt(config, u, time);
}

/**
 * Colour of the AE overlay's centre line (FIX-04).
 *
 * One order for every AE preset, stated once:
 *   1. a Core Colour the user picked (`coreColor`) — `#FFFFFF` here *is* White
 *      Hot Core, so the classic look is always one click away;
 *   2. an active V3 colour mode — the core keeps the mode's colour, which is
 *      what makes all six AE presets show the mode and what keeps colour on
 *      screen when Glow is 0;
 *   3. `white` core mode — the pre-V3 default, a crisp white centre;
 *   4. otherwise the palette ramp the core always followed.
 */
export function aeCoreColorAt(config: VisualizerConfig, u: number, amp: number, time: number, circular = false): string {
  if (isHexColor(config.coreColor)) return config.coreColor;
  const colorAt = unitColorizer(config, time, circular);
  if (colorAt) return colorAt(u, amp);
  if (coreColorMode(config) === 'white') return '#FFFFFF';
  return rampColorAt(config, u, time);
}

// ── drawing ───────────────────────────────────────────────────────────────

/**
 * Strokes the units in colour buckets: a wide optical aura, a tight halo and a
 * centre line that is either the classic white hot core or the palette itself
 * (V2.4.1 / FIX-03). Bucketing keeps the per-unit gradient while drawing a
 * handful of batched paths instead of one shadowed stroke per unit.
 *
 * The aura always takes its colour from the ramp, whatever the core does: White
 * core + coloured halo and palette core + coloured halo are both valid looks,
 * and turning the glow off leaves the coloured core untouched.
 */
function strokeUnits(
  ctx: Ctx,
  layout: AeLayout,
  config: VisualizerConfig,
  time: number,
  glowAmount: number,
  scale: number,
  circular: boolean,
): void {
  const glow = clamp01(glowAmount);
  const colorAt = unitColorizer(config, time, circular);
  const width = layout.width;
  // FIX-04 — the aura is blurred, so it can share a colour between a handful of
  // units; the crisp centre line is what the eye reads, so with a V3 colour mode
  // it is painted unit by unit (identical colours are batched into one path, so
  // a static field still costs a few strokes). Without a mode the twelve-bucket
  // ramp of V2.4.1 is kept exactly as it was.
  const auraBuckets = colorAt ? 24 : 12;
  const auraGroups: AeUnit[][] = Array.from({ length: auraBuckets }, () => []);
  for (const unit of layout.units) auraGroups[Math.min(auraBuckets - 1, Math.floor(unit.u * auraBuckets))].push(unit);

  const path = (units: AeUnit[]) => {
    ctx.beginPath();
    for (const unit of units) {
      ctx.moveTo(unit.x1, unit.y1);
      ctx.lineTo(unit.x2, unit.y2);
    }
  };

  const meanAmp = (units: AeUnit[]) => (units.length ? units.reduce((sum, unit) => sum + unit.amp, 0) / units.length : 0.5);

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (glow > 0.02) {
    // Pass 1 — wide velvety aura.
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.lineWidth = width * (2.5 + glow * 1.1);
    ctx.shadowBlur = Math.max(3, 22 * scale * glow);
    for (let b = 0; b < auraBuckets; b += 1) {
      const units = auraGroups[b];
      if (!units.length) continue;
      const colour = colorAt
        ? colorAt((b + 0.5) / auraBuckets, meanAmp(units))
        : aeUnitColorAt(config, (b + 0.5) / auraBuckets, meanAmp(units), time, circular);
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
    for (let b = 0; b < auraBuckets; b += 1) {
      const units = auraGroups[b];
      if (!units.length) continue;
      const colour = colorAt
        ? colorAt((b + 0.5) / auraBuckets, meanAmp(units))
        : aeUnitColorAt(config, (b + 0.5) / auraBuckets, meanAmp(units), time, circular);
      ctx.strokeStyle = hexToRgba(colour, 0.62 * Math.min(1, glow + 0.25));
      ctx.shadowColor = hexToRgba(colour, 0.8 * glow);
      path(units);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Pass 3 — the centre line, always on top of its own glow and never blurred.
  ctx.lineWidth = width;
  ctx.shadowBlur = 0;
  ctx.globalCompositeOperation = 'source-over';
  if (!colorAt && coreColorMode(config) === 'white' && !isHexColor(config.coreColor)) {
    // The one place a flat white centre is still drawn: no V3 mode, no picked
    // core colour. Everything else goes through the per-unit field below.
    ctx.strokeStyle = 'rgba(255,255,255,0.97)';
    path(layout.units);
    ctx.stroke();
  } else {
    // Per-unit colour, batched by colour string so a calm field costs one stroke
    // and a full spectrum costs one stroke per distinct hue — no 12-step ladder,
    // and Energy Chromatic keeps each unit's own amplitude (FIX-04).
    const byColour = new Map<string, AeUnit[]>();
    for (const unit of layout.units) {
      const colour = colorAt
        ? colorAt(unit.u, unit.amp)
        : aeCoreColorAt(config, unit.u, unit.amp, time, circular);
      const list = byColour.get(colour);
      if (list) list.push(unit);
      else byColour.set(colour, [unit]);
    }
    for (const [colour, units] of byColour) {
      ctx.strokeStyle = hexToRgba(colour, 0.97);
      path(units);
      ctx.stroke();
    }
  }
  ctx.restore();
}

// ── AE WAVE (Analog Lines) ────────────────────────────────────────────────

/**
 * The AE WAVE design: three harmonics across the layer, 180 samples each.
 *
 * The sample count is part of the look (a smooth analog line needs far more
 * points than the spectrum has bins), so `barCount` does not drive it and the
 * Inspector hides that slider for this overlay.
 */
export const AE_WAVE_POINTS = 180;

/** Largest harmonic the wave may draw, as a multiple of its curve height. */
const WAVE_REACH = 1.55;

interface WavePoint {
  x: number;
  y: number;
  /** Position along the layer, 0…1. */
  u: number;
}

/** A row sample with no wrap: the right edge is the last bin, not the first. */
function sampleRow(field: Float32Array, u: number): number {
  const n = field.length;
  if (!n) return 0;
  const scaled = clamp01(u) * (n - 1);
  const index = Math.floor(scaled);
  const frac = scaled - index;
  const next = Math.min(n - 1, index + 1);
  return (field[index] ?? 0) * (1 - frac) + (field[next] ?? 0) * frac;
}

/**
 * After Effects Analog Lines — three flowing analog curves.
 *
 * V2.4.1 / FIX-01: the curves are drawn from the *prepared* field that `draw.ts`
 * hands in (analysed bars → Motion Style → Spectrum Map), the way every other
 * AE overlay is, instead of reading `frame.bars` behind the pipeline's back.
 * Motion, Spectrum Map, Intensity, Speed and the colour ramp therefore reach the
 * wave exactly as they reach the rings and rows, while the multi-curve design
 * (three harmonics, pastel echoes, white or palette centre line) is unchanged.
 */
function drawAnalogWave(
  ctx: Ctx,
  frame: VisualizerFrame,
  config: VisualizerConfig,
  rect: ShaderRect,
  field: Float32Array,
): void {
  const glow = clamp01(config.glow ?? 0.62);
  const intensity = clamp(config.intensity ?? 1, 0.2, 2.5);
  const speed = clamp(config.speed ?? 1, 0.05, 4);
  const scale = Math.max(0.35, Math.max(rect.w, rect.h) / 1280);
  const cy = rect.y + rect.h / 2;
  const t = frame.time * speed;
  const time = frame.time;
  const wave = frame.wave;
  const coreWidth = Math.max(1.2, 2.2 * scale);
  const buckets = 12;

  const curves: WavePoint[][] = [];
  for (let k = 0; k < 3; k += 1) {
    const points: WavePoint[] = [];
    for (let i = 0; i <= AE_WAVE_POINTS; i += 1) {
      const u = i / AE_WAVE_POINTS;
      const env = Math.pow(Math.sin(u * Math.PI), 1.35);
      // Intensity is applied here, once, on the shared field — the same place the
      // other AE overlays apply it.
      const value = Math.min(1.6, sampleRow(field, u) * intensity);
      // The oscilloscope trace stays a texture under the spectrum: it never
      // carries the amplitude on its own, so a quiet mix stays quiet.
      const sample =
        wave && wave.length > 0 ? (wave[Math.min(wave.length - 1, Math.floor(u * (wave.length - 1)))] ?? 0) : 0;
      const harmonic = clamp(
        Math.sin(u * Math.PI * (6 + k * 3) - t * (2.2 + k * 0.6)) * (0.25 + value * 0.95) +
          sample * (k === 0 ? 1.15 : 0.65) * (0.35 + 0.65 * Math.min(1, value)),
        -WAVE_REACH,
        WAVE_REACH,
      );
      const amp = rect.h * (0.32 - k * 0.07) * env;
      points.push({ x: rect.x + u * rect.w, y: cy + harmonic * amp, u });
    }
    curves.push(points);
  }

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  /** Strokes one curve in colour buckets, so the ramp runs along the line. */
  const strokeCurve = (
    points: WavePoint[],
    width: number,
    colourAt: (u: number) => string,
    alpha: number,
    withGlow: boolean,
  ) => {
    ctx.lineWidth = width;
    for (let b = 0; b < buckets; b += 1) {
      const from = b / buckets;
      const to = (b + 1) / buckets;
      const colour = colourAt((from + to) / 2);
      ctx.strokeStyle = hexToRgba(colour, alpha);
      if (withGlow) {
        ctx.globalCompositeOperation = 'screen';
        ctx.shadowColor = hexToRgba(colour, 0.9 * glow);
        ctx.shadowBlur = Math.max(4, 14 * scale * glow);
      } else {
        ctx.globalCompositeOperation = 'source-over';
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
      }
      ctx.beginPath();
      for (let i = 0; i < points.length; i += 1) {
        const point = points[i];
        // A boundary point belongs to both neighbours, so the line has no gap
        // at a bucket edge.
        if (point.u < from || point.u > to) continue;
        if (i === 0 || points[i - 1].u < from) ctx.moveTo(point.x, point.y);
        else ctx.lineTo(point.x, point.y);
      }
      ctx.stroke();
    }
  };

  // The echoes are part of the design: two quieter pastel lines behind the main.
  // FIX-04 — they read the same colour function as every other AE pass, so a V3
  // colour rendering mode reaches the Analog Lines overlay instead of stopping
  // at its own private palette call.
  const waveColourAt = unitColorizer(config, time);
  for (let k = 2; k >= 1; k -= 1) {
    strokeCurve(curves[k], Math.max(0.9, (1.5 - k * 0.25) * scale), (u) => waveColourAt ? waveColourAt(u, sampleRow(field, u)) : aeColorAt(config, u, time), 0.42 - k * 0.1, false);
  }

  if (glow > 0.02) {
    ctx.save();
    strokeCurve(curves[0], Math.max(2.4, 5.5 * scale), (u) => waveColourAt ? waveColourAt(u, sampleRow(field, u)) : glowColorAt(config, u, time), 0.55 * glow, true);
    ctx.restore();
  }

  // The centre line: crisp, never blurred. A picked Core Colour (White Hot Core
  // included) wins, then a V3 colour mode, then the white / palette default
  // (FIX-04). With Glow at 0 the coloured line still reads.
  if (!waveColourAt && coreColorMode(config) === 'white' && !isHexColor(config.coreColor)) {
    ctx.globalCompositeOperation = 'source-over';
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(255,255,255,0.96)';
    ctx.lineWidth = coreWidth;
    ctx.beginPath();
    curves[0].forEach((point, index) => (index === 0 ? ctx.moveTo(point.x, point.y) : ctx.lineTo(point.x, point.y)));
    ctx.stroke();
  } else {
    strokeCurve(curves[0], coreWidth, (u) => aeCoreColorAt(config, u, sampleRow(field, u), time), 0.97, false);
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
 *
 * Every overlay — the wave included since V2.4.1 — draws the prepared field it
 * is handed and shares the same whole-shape motion / echo transform, so Motion
 * Style, Speed, Trail, colour and the Spectrum Map reach all six identically.
 */
export function drawShaderVisualizer(input: AeDrawInput): void {
  const { ctx, frame, config, rect, shader, field } = input;
  if (rect.w <= 0 || rect.h <= 0) return;
  if (!field.length) return;

  const isWave = shader === 'ae-wave';
  const values = isWave ? null : aeUnitValues(shader, config, field, aeUnitCount(shader, config));
  // The wave keeps its own sample count (a smooth analog line needs more points
  // than the spectrum has bins); its layout only supplies the centre and width.
  const layout = aeLayout(shader, config, rect, (index) => (values ? values[index] ?? 0 : MAX_UNIT_REACH));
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
  if (isWave) drawAnalogWave(ctx, frame, config, rect, field);
  else strokeUnits(ctx, layout, config, time, config.glow ?? 0.62, scale, isAeRing(shader));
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
 * The echo passes Trail adds, in the same numbers `draw.ts` draws them with.
 * The selection box needs the outermost copy, not only the main shape.
 */
function echoMetrics(config: VisualizerConfig): { layers: number; scale: number; swayFactor: number; rotation: number } {
  const trail = clamp01(config.trail ?? motionProfile(config).trail);
  const layers = clamp(Math.round(trail * 3), 0, 3);
  return {
    layers,
    scale: 1 + layers * 0.015 + trail * 0.01 * layers,
    swayFactor: 1 + layers * 0.2,
    rotation: (layers * Math.PI) / 110,
  };
}

/** Half of the widest aura stroke plus its shadow, in px. */
function auraPad(width: number, glowAmount: number, scale: number): number {
  const glow = clamp01(glowAmount);
  const wide = glow > 0.02 ? (width * (2.5 + glow * 1.1)) / 2 + 22 * scale * glow : 0;
  return Math.max(width / 2, wide);
}

/**
 * The area the AE overlay paints at full swing, relative to the layer centre —
 * the same layout the renderer uses, with every unit at its maximum reach, the
 * echo passes of Trail, the whole-shape sway of the Motion Style and the widest
 * glow stroke, so the selection box and its handles sit on the graphic and
 * nothing it draws is left outside the box.
 */
export function aeEnvelope(shader: VisualizerShaderId, config: VisualizerConfig, rect: ShaderRect): AeEnvelope {
  const width = rect.w;
  const height = rect.h;
  const layout = aeLayout(shader, config, rect, () => MAX_UNIT_REACH);
  const profile = MOTION_PROFILES[config.motionStyle ?? 'serene'] ?? MOTION_PROFILES.serene;
  const echo = echoMetrics(config);
  const scale = Math.max(width, height) / 1280;
  const short = Math.min(width, height);
  const sway = Math.abs(profile.sway) * short * echo.swayFactor;
  const glow = config.glow ?? 0.62;

  // The wave is a full-width row of three harmonics; its tallest excursion is
  // the main harmonic at its clamped reach, plus the same sway / echo / glow the
  // other overlays carry.
  if (shader === 'ae-wave') {
    const pad = Math.max(
      Math.max(1.2, 2.2 * scale) / 2,
      glow > 0.02 ? Math.max(2.4, 5.5 * scale) / 2 + Math.max(4, 14 * scale * glow) : 0,
    );
    const rotate = Math.abs(profile.spin) + echo.rotation;
    const cos = Math.cos(rotate);
    const sin = Math.sin(rotate);
    const hx = (width / 2) * echo.scale;
    const hy = height * 0.32 * WAVE_REACH * echo.scale;
    const rx = hx * cos + hy * sin;
    const ry = hx * sin + hy * cos;
    return {
      left: -(rx + pad + sway),
      right: rx + pad + sway,
      top: -(ry + pad + sway),
      bottom: ry + pad + sway,
    };
  }

  const pad = auraPad(layout.width, glow, scale);
  const rotate = layout.tilt + Math.abs(profile.spin) + echo.rotation;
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
      left = Math.min(left, rx);
      right = Math.max(right, rx);
      top = Math.min(top, ry);
      bottom = Math.max(bottom, ry);
    }
  }
  // The echo copies grow from the same centre and the whole shape can sway with
  // its motion style; the box must follow both far edges too, or a trailing,
  // swaying ring would leave its handles behind.
  return {
    left: left * echo.scale - pad - sway,
    right: right * echo.scale + pad + sway,
    top: top * echo.scale - pad - sway,
    bottom: bottom * echo.scale + pad + sway,
  };
}
