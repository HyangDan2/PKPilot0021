import { describe, expect, it } from 'vitest';
import { buildTimeline, dropIndexAt, snapTargets, snapTime, trimClip } from '../../src/core/audio/timeline';
import type { TrackClip } from '../../src/core/audio/types';

function track(id: string, duration = 24, trimStart = 0, trimEnd = duration): TrackClip {
  return {
    id,
    fileName: `${id}.wav`,
    title: id,
    artist: 'HD2',
    album: 'QA',
    trackNo: null,
    year: null,
    codec: 'wav',
    container: 'wav',
    duration,
    sampleRate: 48000,
    channels: 2,
    bitrate: null,
    trimStart,
    trimEnd,
    volume: 1,
    fadeIn: 0,
    fadeOut: 0,
    crossfade: 1.5,
    lyrics: null,
    missing: false,
  };
}

describe('timeline snapping', () => {
  const timeline = buildTimeline([track('a'), track('b', 20), track('c', 10, 2, 8)]);

  it('snaps to the nearest target inside the threshold only', () => {
    const targets = [0, 3, 10];
    expect(snapTime(3.1, targets, 0.2)).toEqual({ value: 3, snapped: true, target: 3 });
    expect(snapTime(5, targets, 0.2)).toEqual({ value: 5, snapped: false, target: null });
    expect(snapTime(9.95, targets, 0.1).value).toBe(10);
  });

  it('collects boundaries, chapter markers, whole seconds and extras', () => {
    const targets = snapTargets(timeline, [7.25], 1);
    expect(targets).toContain(0);
    expect(targets).toContain(1);
    expect(targets).toContain(7.25);
    for (const marker of timeline.markers) expect(targets).toContain(Math.round(marker.time * 1000) / 1000);
    for (const clip of timeline.clips) {
      expect(targets).toContain(Math.round(clip.start * 1000) / 1000);
      expect(targets).toContain(Math.round(clip.end * 1000) / 1000);
    }
  });

  it('does not snap when disabled (caller passes threshold 0)', () => {
    expect(snapTime(3.1, [3], 0)).toEqual({ value: 3.1, snapped: false, target: null });
  });
});

describe('clip trims', () => {
  it('trims from both edges within the source', () => {
    const clip = track('a');
    expect(trimClip(clip, 'start', 3)).toEqual({ trimStart: 3, trimEnd: 24 });
    expect(trimClip(clip, 'end', -4)).toEqual({ trimStart: 0, trimEnd: 20 });
  });

  it('clamps so a clip never collapses or leaves its file', () => {
    const clip = track('a');
    expect(trimClip(clip, 'start', 100).trimStart).toBeCloseTo(23.8, 5);
    expect(trimClip(clip, 'start', -5).trimStart).toBe(0);
    expect(trimClip(clip, 'end', 100).trimEnd).toBe(24);
    expect(trimClip(clip, 'end', -100).trimEnd).toBeCloseTo(0.2, 5);
  });
});

describe('clip reordering', () => {
  const timeline = buildTimeline([track('a'), track('b'), track('c')]);

  it('maps a drop position to a playlist index', () => {
    expect(dropIndexAt(timeline, 'a', 100)).toBe(2);
    expect(dropIndexAt(timeline, 'c', 0)).toBe(0);
    expect(dropIndexAt(timeline, 'b', 1)).toBe(0);
  });
});
