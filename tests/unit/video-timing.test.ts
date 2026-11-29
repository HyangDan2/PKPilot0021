import { describe, expect, it } from 'vitest';
import { videoSampleAt, videoTrimRange, sourceFrameIndex, playbackRateOf, videoLayerVisibleSpan } from '../../src/core/render/videoTiming';
import type { BackgroundVideoData } from '../../src/core/scene/types';

const clip = (patch: Partial<BackgroundVideoData> = {}): BackgroundVideoData => ({
  videoUrl: 'clip.mp4',
  fileName: 'clip.mp4',
  fit: 'cover',
  blur: 0,
  dim: 0,
  muted: true,
  loop: true,
  syncOffset: 0,
  trimStart: 0,
  trimEnd: 0,
  playbackRate: 1,
  ...patch,
});

describe('background video timing', () => {
  it('maps master time to the file one-to-one at real speed', () => {
    const data = clip();
    expect(videoSampleAt(data, 0, 0, 8).sourceTime).toBe(0);
    expect(videoSampleAt(data, 3.5, 0, 8).sourceTime).toBe(3.5);
    // A layer that starts later samples the clip from its first frame.
    expect(videoSampleAt(data, 4, 4, 8).sourceTime).toBe(0);
    expect(videoSampleAt(data, 6, 4, 8).sourceTime).toBe(2);
  });

  it('applies a trim window and loops inside it', () => {
    const data = clip({ trimStart: 2, trimEnd: 6 });
    expect(videoTrimRange(data, 10)).toEqual({ start: 2, end: 6, length: 4 });
    expect(videoSampleAt(data, 0, 0, 10).sourceTime).toBe(2);
    expect(videoSampleAt(data, 1.5, 0, 10).sourceTime).toBe(3.5);
    expect(videoSampleAt(data, 4, 0, 10).sourceTime).toBe(2);
    expect(videoSampleAt(data, 9, 0, 10).sourceTime).toBe(3);
    expect(videoSampleAt(data, 9, 0, 10).lap).toBe(2);
  });

  it('clamps to the file duration when trimEnd is past the end', () => {
    expect(videoTrimRange(clip({ trimStart: 1, trimEnd: 99 }), 5)).toEqual({ start: 1, end: 5, length: 4 });
  });

  it('has zero cumulative drift at loop boundaries, even for a non-frame-aligned loop', () => {
    // 1.517 s is not a whole number of 1/30 s frames, so the wrap never lands on
    // a frame boundary; the phase must still come back to the same value.
    const data = clip({ trimStart: 0, trimEnd: 1.517 });
    const fps = 30;
    const length = 1.517;
    const phaseOf = (time: number) => {
      const raw = videoSampleAt(data, time, 0, 8).sourceTime - 0;
      const wrapped = ((raw % length) + length) % length;
      return wrapped;
    };
    const phases = [0, 0.4, 0.9, 1.2, 1.5];
    for (const phase of phases) {
      const expected = phaseOf(phase);
      for (let lap = 0; lap < 400; lap += 1) {
        const later = phaseOf(phase + lap * length);
        const delta = Math.abs(((later - expected + length / 2) % length) - length / 2);
        expect(delta).toBeLessThan(1e-6);
      }
    }
    // Frame indices stay put across laps: 30 fps over 400 loops is 6,068 s of
    // master time, and the picture at the same phase is the same frame.
    const a = sourceFrameIndex(videoSampleAt(data, 0.4, 0, 8).sourceTime, fps);
    for (let lap = 1; lap < 50; lap += 1) {
      const b = sourceFrameIndex(videoSampleAt(data, lap * length + 0.4, 0, 8).sourceTime, fps);
      expect(Math.abs(b - a)).toBeLessThanOrEqual(1);
    }
  });

  it('holds the last frame when looping is off', () => {
    const data = clip({ trimStart: 1, trimEnd: 3, loop: false });
    expect(videoSampleAt(data, 1, 0, 10).sourceTime).toBe(2);
    const held = videoSampleAt(data, 12, 0, 10);
    expect(held.sourceTime).toBeCloseTo(3, 6);
    expect(held.overrun).toBeCloseTo(10, 6);
    expect(videoLayerVisibleSpan(data, 10)).toBeCloseTo(2, 6);
  });

  it('scales the source clock by the playback rate', () => {
    const half = clip({ playbackRate: 0.5 });
    expect(videoSampleAt(half, 4, 0, 8).sourceTime).toBe(2);
    const double = clip({ playbackRate: 2 });
    expect(videoSampleAt(double, 1, 0, 8).sourceTime).toBe(2);
    // Looping still wraps at the file duration.
    expect(videoSampleAt(double, 4.5, 0, 8).sourceTime).toBe(1);
  });

  it('wraps a negative sync offset instead of asking for a negative timestamp', () => {
    const data = clip({ syncOffset: -1 });
    const sample = videoSampleAt(data, 0, 0, 8);
    expect(sample.sourceTime).toBeCloseTo(7, 6);
    expect(sample.lap).toBe(-1);
  });

  it('clamps a sample to the last representable frame of the file', () => {
    const sample = videoSampleAt(clip({ loop: false }), 100, 0, 8);
    expect(sample.sourceTime).toBeLessThan(8);
    expect(sample.sourceTime).toBeGreaterThan(7.99);
  });

  it('reports inactive for a clip without a duration yet', () => {
    expect(videoSampleAt(clip(), 1, 0, 0).active).toBe(false);
  });

  it('keeps playback rate inside the supported range', () => {
    expect(playbackRateOf(clip({ playbackRate: 0 }))).toBe(1);
    expect(playbackRateOf(clip({ playbackRate: 99 }))).toBe(8);
    expect(playbackRateOf(clip({ playbackRate: 0.1 }))).toBe(0.1);
  });

  it('rounds a source time to the decoder frame index', () => {
    expect(sourceFrameIndex(0, 30)).toBe(0);
    expect(sourceFrameIndex(1 / 30, 30)).toBe(1);
    expect(sourceFrameIndex(1.9999, 30)).toBe(60);
    // A missing rate falls back to 30 fps rather than dividing by zero.
    expect(sourceFrameIndex(0.5, 0)).toBe(15);
  });
});
