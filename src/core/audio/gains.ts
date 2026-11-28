/**
 * Per-clip gain: volume, user fades and the crossfade with the neighbouring
 * clip, as one continuous curve. The same function feeds the Web Audio preview
 * and (Phase C) the offline mix, so both render identically.
 */

export interface GainSpec {
  gain: number;
  span: number;
  fadeIn: number;
  fadeOut: number;
  xfadeIn: number;
  xfadeOut: number;
  /** Loudness normalisation factor, 1 when normalisation is off. */
  normalization?: number;
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** Raised-cosine fade, 0 → 1. */
export function cosineRamp(x: number): number {
  return 0.5 - 0.5 * Math.cos(Math.PI * clamp01(x));
}

/** Equal-power crossfade ramp: the pair's combined power stays constant. */
export function equalPowerRamp(x: number): number {
  return Math.sqrt(cosineRamp(x));
}

export function gainAt(spec: GainSpec, local: number): number {
  const span = Math.max(1e-6, spec.span);
  const t = Math.min(span, Math.max(0, local));
  let env = 1;

  if (spec.xfadeIn > 0 && t < spec.xfadeIn) env *= equalPowerRamp(t / spec.xfadeIn);
  if (spec.fadeIn > 0 && t < spec.fadeIn) env *= t / spec.fadeIn;

  const fromEnd = span - t;
  if (spec.xfadeOut > 0 && fromEnd < spec.xfadeOut) env *= equalPowerRamp(fromEnd / spec.xfadeOut);
  if (spec.fadeOut > 0 && fromEnd < spec.fadeOut) env *= fromEnd / spec.fadeOut;

  return spec.gain * (spec.normalization ?? 1) * env;
}

/**
 * Samples the gain curve for a segment of the clip. `localStart` is where the
 * segment begins inside the clip, `duration` how long it lasts.
 */
export function gainCurve(spec: GainSpec, localStart: number, duration: number, steps = 48): Float32Array {
  const points = Math.max(2, steps);
  const curve = new Float32Array(points);
  for (let i = 0; i < points; i += 1) {
    const t = localStart + (duration * i) / (points - 1);
    curve[i] = gainAt(spec, t);
  }
  return curve;
}

/** Peak inside a segment, for meters and for tests. */
export function peakGain(spec: GainSpec, from = 0, to = spec.span): number {
  let peak = 0;
  const steps = 64;
  for (let i = 0; i <= steps; i += 1) {
    peak = Math.max(peak, gainAt(spec, from + ((to - from) * i) / steps));
  }
  return peak;
}
