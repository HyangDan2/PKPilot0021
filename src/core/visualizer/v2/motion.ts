/**
 * Visualizer engine V2 — motion styles (WO-03).
 *
 * A motion style is a set of numbers that shape the same analysis data. Nothing
 * in here keeps state and nothing is random: every value is a function of
 * `(frame.bars, frame.time, style, speed)` — the same second of the same song
 * gives the same picture in the preview and in the exported file, at any frame
 * rate, whether the renderer walks the timeline forwards from zero or draws a
 * single still at that moment.
 *
 * The seven properties the work order names map onto the profile fields:
 *
 *   amplitude envelope     amplitude, breathe, swell
 *   response speed         contrast (the transfer curve on each bar)
 *   elasticity / overshoot overshoot
 *   recovery speed         trail (a style that recovers slowly keeps more echo)
 *   waveform smoothing     smoothness (a spatial filter over the bar field)
 *   trail / afterimage     trail, drawn as offset echo passes by the renderer
 *   multi-layer motion     layers, drawn as scaled copies behind the shape
 */

import type { VisualizerConfig } from '../../scene/types';
import type { VisualizerMotionStyleId } from './types';
import type { VisualizerFrame } from '../frame';

export interface MotionProfile {
  /** Overall gain on the bar field. */
  amplitude: number;
  /** Transfer-curve exponent: >1 lifts the mids, <1 softens them. */
  contrast: number;
  /** Spatial smoothing of the bar field, 0…1. */
  smoothness: number;
  /** Echo amount 0…1 (also the recovery-speed proxy). */
  trail: number;
  /** Copies of the shape drawn behind the main one. */
  layers: number;
  /** Travelling ripple: cycles per second along the shape. */
  travel: number;
  /** Amplitude of the travelling ripple. */
  travelAmount: number;
  /** Elastic overshoot on peaks (values may exceed 1 before the clamp). */
  overshoot: number;
  /** Slow global breathing. */
  breathe: number;
  breatheRate: number;
  /** Whole-shape sway as a fraction of the short extent. */
  sway: number;
  swayRate: number;
  /** Low-end punch: bass drives a gain. */
  punch: number;
  /** Slow swell of the whole shape. */
  swell: number;
  swellRate: number;
  /** Slow rocking rotation, in radians of amplitude. */
  spin: number;
}

export const MOTION_PROFILES: Record<VisualizerMotionStyleId, MotionProfile> = {
  // V2.1 (WO-03) — every profile is tuned for the reference designs: SERENE
  // breathes and keeps almost no echo, DREAMY flows with a wide travelling
  // ripple, BOUNCY snaps with a visible overshoot, DRAMATIC hits hard and
  // recovers at once so the spikes stay sharp instead of smearing.
  serene: {
    amplitude: 0.74,
    contrast: 0.9,
    smoothness: 0.55,
    trail: 0.16,
    layers: 1,
    travel: 0.03,
    travelAmount: 0.05,
    overshoot: 0.01,
    breathe: 0.05,
    breatheRate: 0.07,
    sway: 0.003,
    swayRate: 0.09,
    punch: 0.08,
    swell: 0.02,
    swellRate: 0.06,
    spin: 0.03,
  },
  dreamy: {
    amplitude: 0.88,
    contrast: 0.9,
    smoothness: 0.8,
    trail: 0.35,
    layers: 2,
    travel: 0.18,
    travelAmount: 0.22,
    overshoot: 0.04,
    breathe: 0.09,
    breatheRate: 0.09,
    sway: 0.01,
    swayRate: 0.11,
    punch: 0.1,
    swell: 0.05,
    swellRate: 0.08,
    spin: 0.08,
  },
  bouncy: {
    amplitude: 1.02,
    contrast: 1.18,
    smoothness: 0.16,
    trail: 0.1,
    layers: 1,
    travel: 0.34,
    travelAmount: 0.12,
    overshoot: 0.55,
    breathe: 0.05,
    breatheRate: 0.26,
    sway: 0.005,
    swayRate: 0.5,
    punch: 0.32,
    swell: 0.02,
    swellRate: 0.3,
    spin: 0,
  },
  groovy: {
    amplitude: 1,
    contrast: 1.05,
    smoothness: 0.32,
    trail: 0.24,
    layers: 2,
    travel: 0.5,
    travelAmount: 0.28,
    overshoot: 0.2,
    breathe: 0.06,
    breatheRate: 0.2,
    sway: 0.018,
    swayRate: 0.55,
    punch: 0.2,
    swell: 0.04,
    swellRate: 0.2,
    spin: 0.14,
  },
  powerful: {
    amplitude: 1.12,
    contrast: 1.3,
    smoothness: 0.12,
    trail: 0.18,
    layers: 1,
    travel: 0.05,
    travelAmount: 0.06,
    overshoot: 0.16,
    breathe: 0.04,
    breatheRate: 0.3,
    sway: 0,
    swayRate: 0,
    punch: 0.55,
    swell: 0.06,
    swellRate: 0.5,
    spin: 0,
  },
  dramatic: {
    amplitude: 1.18,
    contrast: 1.5,
    smoothness: 0.34,
    trail: 0.2,
    layers: 2,
    travel: 0.26,
    travelAmount: 0.2,
    overshoot: 0.6,
    breathe: 0.1,
    breatheRate: 0.06,
    sway: 0.014,
    swayRate: 0.15,
    punch: 0.4,
    swell: 0.08,
    swellRate: 0.06,
    spin: 0.1,
  },
};

/** Layer scaling for the echo copies of a motion style. */
export const LAYER_ECHO = [
  { scale: 1, alpha: 1 },
  { scale: 1.07, alpha: 0.42 },
  { scale: 1.15, alpha: 0.22 },
  { scale: 1.24, alpha: 0.13 },
];

const TAU = Math.PI * 2;
const clamp01 = (value: number) => (value < 0 ? 0 : value > 1 ? 1 : value);

export function motionProfile(config: Pick<VisualizerConfig, 'motionStyle'>): MotionProfile {
  const id = (config.motionStyle ?? 'serene') as VisualizerMotionStyleId;
  return MOTION_PROFILES[id] ?? MOTION_PROFILES.serene;
}

/**
 * The bar field a motion style shows at `frame.time`.
 *
 * `layer` > 0 returns the field for an echo copy: same shape, slightly delayed
 * travelling ripple and a little less contrast, so the copies read as motion
 * rather than as a blurred shadow of the main shape.
 */
export function modulateBars(
  bars: Float32Array,
  frame: Pick<VisualizerFrame, 'time' | 'bass'>,
  profile: MotionProfile,
  options: {
    speed?: number;
    intensity?: number;
    layer?: number;
    wrap?: boolean;
    gain?: number;
    /**
     * Divide out the style's static level (its amplitude and bass punch) so a
     * style changes *how* the shape moves rather than only how large it is.
     * The AE overlay asks for it: a 1-pixel pill that clips at full height reads
     * as a flat wall, where the same value on a fat bar reads as a loud hit.
     */
    normalize?: boolean;
    /**
     * Never lift the mids: the AE overlay keeps the analysis' own contrast
     * (`contrast < 1` would raise every quiet bin towards the loud ones, which
     * on a one-pixel unit turns a loud passage into a solid rectangle).)
     */
    preserveContrast?: boolean;
  } = {},
): Float32Array {
  const count = bars.length;
  const out = new Float32Array(count);
  if (!count) return out;
  const speed = Math.max(0.05, options.speed ?? 1);
  const intensity = Math.max(0, options.intensity ?? 1);
  // Headroom: a fat bar that reaches full height reads as "loud", but a 1-pixel
  // AE pill that reaches it reads as a flat wall. The AE overlay asks for a
  // little headroom so the peaks stay separated instead of clipping together.
  const headroom = Math.max(0.05, options.gain ?? 1);
  const layer = options.layer ?? 0;
  const t = frame.time * speed;

  // Deterministic envelopes. Each layer lags a little so echoes trail the beat.
  const lag = layer * 0.045 * speed;
  const breathe = 1 + profile.breathe * Math.sin(TAU * profile.breatheRate * t - lag * TAU);
  const swell = 1 + profile.swell * Math.sin(TAU * profile.swellRate * t - lag * TAU * 0.5);
  const bass = clamp01(frame.bass ?? 0);
  const punch = 1 + profile.punch * Math.pow(bass, 1.7) * (layer ? 0.6 : 1);
  const staticGain = profile.amplitude * punch;
  const level = options.normalize ? headroom / Math.max(0.05, staticGain) : 1;
  const gain = profile.amplitude * intensity * breathe * swell * punch * level;
  const exponent = options.preserveContrast
    ? Math.max(1, 1 / Math.max(0.2, profile.contrast))
    : 1 / Math.max(0.2, profile.contrast);
  const echoSoften = 1 - Math.min(0.5, layer * 0.16);

  for (let i = 0; i < count; i += 1) {
    let value = clamp01((bars[i] ?? 0) * intensity);
    value = Math.pow(value, exponent);
    // Elastic overshoot: only peaks push past their slot, which is what reads
    // as a spring rather than as a louder bar.
    if (profile.overshoot > 0) value += profile.overshoot * Math.pow(value, 4) * 0.9 * echoSoften;
    if (profile.travelAmount > 0) {
      const phase = TAU * ((i / count) * 2 - profile.travel * t + layer * 0.13);
      value *= 1 + profile.travelAmount * Math.sin(phase) * echoSoften;
    }
    out[i] = value * gain;
  }

  const radius = Math.round(profile.smoothness * count * 0.16);
  if (radius > 0) smoothField(out, radius, options.wrap !== false);
  for (let i = 0; i < count; i += 1) out[i] = Math.min(1.3, Math.max(0, out[i] * (options.normalize ? 1 : headroom)));
  return out;
}

/** In-place box blur over the bar field; `wrap` keeps ring geometries seamless. */
function smoothField(values: Float32Array, radius: number, wrap: boolean): void {
  const count = values.length;
  const span = radius * 2 + 1;
  const source = Float32Array.from(values);
  for (let i = 0; i < count; i += 1) {
    let sum = 0;
    for (let k = -radius; k <= radius; k += 1) {
      let index = i + k;
      if (wrap) index = ((index % count) + count) % count;
      else index = index < 0 ? 0 : index >= count ? count - 1 : index;
      sum += source[index];
    }
    values[i] = sum / span;
  }
}

export interface ShapeShift {
  /** Horizontal sway in fractions of the layer's short extent. */
  dx: number;
  /** Vertical sway in fractions of the layer's short extent. */
  dy: number;
  /** Extra rotation in radians. */
  rotation: number;
  /** Extra scale on the whole shape. */
  scale: number;
}

/** Whole-shape movement of a motion style at a moment (deterministic). */
export function shapeShift(
  profile: MotionProfile,
  frame: Pick<VisualizerFrame, 'time' | 'level'>,
  speed = 1,
): ShapeShift {
  const t = frame.time * Math.max(0.05, speed);
  const level = clamp01(frame.level ?? 0);
  return {
    dx: profile.sway * Math.sin(TAU * profile.swayRate * t),
    dy: profile.sway * 0.6 * Math.cos(TAU * profile.swayRate * t * 0.8),
    rotation: profile.spin * Math.sin(TAU * 0.07 * t + 0.6),
    scale: 1 + 0.02 * profile.punch * level,
  };
}
