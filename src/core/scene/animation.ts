/**
 * Keyframe animation (B-01).
 *
 * A layer keeps its static `transform`; `animation` adds sparse keyframes for
 * any of the six transform properties. Evaluating a layer at time `t` is a pure
 * function: preview, unit tests and the Phase C offline renderer all evaluate
 * the same curve, so a rendered frame at `t` is reproducible.
 */

import type { Keyframe, KeyframeEasing, Layer, LayerAnimation, LayerTransform, TransformKey } from './types';
import { TRANSFORM_KEYS } from './types';
import { normalizeTransform } from './geometry';

let keyframeSeq = 0;

export function newKeyframeId(prefix = 'kf'): string {
  keyframeSeq += 1;
  return `${prefix}-${Date.now().toString(36)}-${keyframeSeq}`;
}

export function sortKeyframes(frames: Keyframe[]): Keyframe[] {
  return [...frames].sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
}

export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** Smoothstep for `ease-in-out`; `linear` passes the ratio through. */
export function easeRatio(ratio: number, easing: KeyframeEasing): number {
  const r = clamp01(ratio);
  if (easing === 'linear') return r;
  return r * r * (3 - 2 * r);
}

/**
 * Value of a keyframe track at `time`.
 * Before the first frame the first value holds; after the last the last does.
 */
export function evaluateTrack(frames: Keyframe[] | undefined, time: number, fallback: number): number {
  if (!frames || frames.length === 0) return fallback;
  const sorted = frames.length > 1 && frames[0].time > frames[frames.length - 1].time ? sortKeyframes(frames) : frames;
  if (time <= sorted[0].time) return sorted[0].value;
  const last = sorted[sorted.length - 1];
  if (time >= last.time) return last.value;
  for (let index = 0; index < sorted.length - 1; index += 1) {
    const a = sorted[index];
    const b = sorted[index + 1];
    if (time >= a.time && time <= b.time) {
      const span = b.time - a.time;
      if (span <= 0) return b.value;
      // The outgoing keyframe owns the segment's interpolation.
      const ratio = easeRatio((time - a.time) / span, a.easing);
      return a.value + (b.value - a.value) * ratio;
    }
  }
  return last.value;
}

/** Inserts or replaces a keyframe for one property (2 ms resolution). */
export function upsertKeyframe(
  animation: LayerAnimation | undefined,
  key: TransformKey,
  frame: { time: number; value: number; easing?: KeyframeEasing; id?: string },
): LayerAnimation {
  const next: LayerAnimation = { ...(animation ?? {}) };
  const existing = next[key] ?? [];
  const near = existing.find((item) => Math.abs(item.time - frame.time) < 0.002);
  const entry: Keyframe = {
    id: frame.id ?? near?.id ?? newKeyframeId(key),
    time: Math.max(0, frame.time),
    value: frame.value,
    easing: frame.easing ?? 'linear',
  };
  const rest = existing.filter((item) => item.id !== entry.id && Math.abs(item.time - frame.time) >= 0.002);
  next[key] = sortKeyframes([...rest, entry]);
  return next;
}

export function removeKeyframe(animation: LayerAnimation | undefined, key: TransformKey, id: string): LayerAnimation {
  if (!animation) return {};
  const next: LayerAnimation = { ...animation };
  const rest = (next[key] ?? []).filter((frame) => frame.id !== id);
  if (rest.length) next[key] = rest;
  else delete next[key];
  return next;
}

export function moveKeyframe(
  animation: LayerAnimation | undefined,
  key: TransformKey,
  id: string,
  time: number,
): LayerAnimation {
  if (!animation) return {};
  const next: LayerAnimation = { ...animation };
  next[key] = sortKeyframes((next[key] ?? []).map((frame) => (frame.id === id ? { ...frame, time: Math.max(0, time) } : frame)));
  return next;
}

export function updateKeyframe(
  animation: LayerAnimation | undefined,
  key: TransformKey,
  id: string,
  patch: Partial<Pick<Keyframe, 'time' | 'value' | 'easing'>>,
): LayerAnimation {
  if (!animation) return {};
  const next: LayerAnimation = { ...animation };
  next[key] = sortKeyframes(
    (next[key] ?? []).map((frame) =>
      frame.id === id
        ? {
            ...frame,
            ...patch,
            time: patch.time === undefined ? frame.time : Math.max(0, patch.time),
          }
        : frame,
    ),
  );
  return next;
}

export function keyframesAt(animation: LayerAnimation | undefined, key: TransformKey, time: number, tolerance = 0.05): Keyframe | null {
  const frames = animation?.[key];
  if (!frames) return null;
  return frames.find((frame) => Math.abs(frame.time - time) <= tolerance) ?? null;
}

export function animatedKeys(animation: LayerAnimation | undefined): TransformKey[] {
  if (!animation) return [];
  return TRANSFORM_KEYS.filter((key) => (animation[key]?.length ?? 0) > 0);
}

export function keyframeTimes(animation: LayerAnimation | undefined): number[] {
  if (!animation) return [];
  const times = new Set<number>();
  for (const key of TRANSFORM_KEYS) {
    for (const frame of animation[key] ?? []) times.add(Math.round(frame.time * 1000) / 1000);
  }
  return [...times].sort((a, b) => a - b);
}

/** Transform of a layer at `time`, with keyframed properties evaluated. */
export function evaluateTransform(layer: Pick<Layer, 'transform' | 'animation'>, time: number): LayerTransform {
  const animation = layer.animation;
  if (!animation || animatedKeys(animation).length === 0) return layer.transform;
  const transform: LayerTransform = { ...layer.transform };
  for (const key of TRANSFORM_KEYS) {
    const frames = animation[key];
    if (frames && frames.length) transform[key] = evaluateTrack(frames, time, transform[key]);
  }
  return normalizeTransform(transform);
}

/** A copy of the layer with its animated transform folded in (Scene(t)). */
export function evaluateLayer<T extends Layer>(layer: T, time: number): T {
  return { ...layer, transform: evaluateTransform(layer, time) };
}

export function layerHasAnimation(layer: Pick<Layer, 'animation'>): boolean {
  return animatedKeys(layer.animation).length > 0;
}

/** Applies an animation patch to one layer of a list, leaving the rest untouched. */
export function withAnimation(layers: Layer[], id: string, animation: LayerAnimation): Layer[] {
  return layers.map((layer) => (layer.id === id ? { ...layer, animation } : layer));
}
