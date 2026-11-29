import { describe, expect, it } from 'vitest';
import {
  animatedKeys,
  easeRatio,
  evaluateTrack,
  evaluateTransform,
  keyframeTimes,
  moveKeyframe,
  removeKeyframe,
  upsertKeyframe,
} from '../../src/core/scene/animation';
import { createDefaultLayers } from '../../src/core/scene/defaults';
import type { Keyframe } from '../../src/core/scene/types';

const frame = (time: number, value: number, id: string): Keyframe => ({ id, time, value, easing: 'linear' });

describe('keyframe evaluation', () => {
  it('interpolates linearly between frames and holds outside them', () => {
    const frames = [frame(0, 0, 'a'), frame(2, 10, 'b')];
    expect(evaluateTrack(frames, -1, 99)).toBe(0);
    expect(evaluateTrack(frames, 1, 99)).toBeCloseTo(5, 6);
    expect(evaluateTrack(frames, 3, 99)).toBe(10);
    expect(evaluateTrack([], 1, 42)).toBe(42);
    expect(evaluateTrack(undefined, 1, 7)).toBe(7);
  });

  it('eases in and out without overshooting', () => {
    expect(easeRatio(0.5, 'linear')).toBeCloseTo(0.5, 6);
    expect(easeRatio(0.25, 'ease-in-out')).toBeLessThan(0.25);
    expect(easeRatio(0.75, 'ease-in-out')).toBeGreaterThan(0.75);
    const frames = [{ ...frame(0, 0, 'a'), easing: 'ease-in-out' as const }, frame(1, 1, 'b')];
    const mid = evaluateTrack(frames, 0.5, 0);
    expect(mid).toBeCloseTo(0.5, 5);
    expect(evaluateTrack(frames, 0.25, 0)).toBeLessThan(0.25);
  });

  it('sorts frames it receives out of order', () => {
    const frames = [frame(4, 40, 'b'), frame(0, 0, 'a')];
    expect(evaluateTrack(frames, 2, 0)).toBeCloseTo(20, 6);
  });
});

describe('keyframe editing', () => {
  it('replaces a frame within 2 ms instead of stacking duplicates', () => {
    let animation = upsertKeyframe(undefined, 'x', { time: 1, value: 0.2 });
    animation = upsertKeyframe(animation, 'x', { time: 1.001, value: 0.3 });
    expect(animation.x).toHaveLength(1);
    expect(animation.x?.[0].value).toBe(0.3);
  });

  it('removes, moves and lists frames', () => {
    let animation = upsertKeyframe(undefined, 'x', { time: 1, value: 0.1 });
    animation = upsertKeyframe(animation, 'y', { time: 2, value: 0.4 });
    const id = animation.x![0].id;
    animation = moveKeyframe(animation, 'x', id, 3);
    expect(animation.x?.[0].time).toBe(3);
    expect(animatedKeys(animation)).toEqual(['x', 'y']);
    expect(keyframeTimes(animation)).toEqual([2, 3]);
    animation = removeKeyframe(animation, 'x', id);
    expect(animation.x).toBeUndefined();
    expect(animatedKeys(animation)).toEqual(['y']);
  });
});

describe('layer transform evaluation', () => {
  const layer = createDefaultLayers('16:9')[1];

  it('keeps the static transform when nothing is animated', () => {
    expect(evaluateTransform(layer, 5)).toEqual(layer.transform);
  });

  it('folds animated properties into the transform and normalizes rotation', () => {
    const animated = {
      ...layer,
      animation: {
        x: [frame(0, 0.2, 'a'), frame(10, 0.8, 'b')],
        rotation: [frame(0, 0, 'c'), frame(10, 900, 'd')],
        opacity: [frame(0, 0, 'e'), frame(10, 1, 'f')],
      },
    };
    const at5 = evaluateTransform(animated, 5);
    expect(at5.x).toBeCloseTo(0.5, 6);
    expect(at5.y).toBeCloseTo(layer.transform.y, 6);
    expect(at5.opacity).toBeCloseTo(0.5, 6);
    // 900° normalizes into (-180, 180].
    expect(Math.abs(at5.rotation)).toBeLessThanOrEqual(180);
    expect(at5.rotation).toBeCloseTo(90, 6);
  });

  it('produces the same scene snapshot for the same time (Scene(t) contract)', () => {
    const animated = {
      ...layer,
      animation: { y: [frame(0, 0.2, 'a'), frame(8, 0.6, 'b')], w: [frame(0, 0.3, 'c'), frame(8, 0.4, 'd')] },
    };
    const first = evaluateTransform(animated, 4);
    const second = evaluateTransform(animated, 4);
    expect(second).toEqual(first);
    expect(evaluateTransform(animated, 6)).not.toEqual(first);
  });
});
