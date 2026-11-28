import { describe, expect, it } from 'vitest';
import { buildTimeline, chapterLine, chapters, clipAt, formatTime, formatTimecode, sourceTimeAt } from '../../src/core/audio/timeline';
import type { TrackClip } from '../../src/core/audio/types';

function track(id: string, duration: number, extra: Partial<TrackClip> = {}): TrackClip {
  return {
    id,
    fileName: `${id}.mp3`,
    title: `Song ${id}`,
    artist: 'Artist',
    album: 'Album',
    trackNo: null,
    year: null,
    codec: 'mp3',
    container: 'MPEG',
    duration,
    sampleRate: 44100,
    channels: 2,
    bitrate: 320,
    trimStart: 0,
    trimEnd: duration,
    volume: 1,
    fadeIn: 0.5,
    fadeOut: 1,
    crossfade: 2,
    lyrics: null,
    missing: false,
    ...extra,
  };
}

describe('timeline placement', () => {
  it('lays clips end to end with the crossfade overlapping', () => {
    const timeline = buildTimeline([track('a', 30), track('b', 20), track('c', 10)]);
    expect(timeline.clips[0].start).toBe(0);
    expect(timeline.clips[0].end).toBe(30);
    // b starts 2s before a ends.
    expect(timeline.clips[1].start).toBe(28);
    expect(timeline.clips[1].end).toBe(48);
    expect(timeline.clips[2].start).toBe(46);
    expect(timeline.total).toBe(56);
    expect(timeline.clips[0].xfadeIn).toBe(0);
    expect(timeline.clips[0].xfadeOut).toBe(2);
    expect(timeline.clips[1].xfadeIn).toBe(2);
  });

  it('never takes more than half of either clip for one crossfade', () => {
    const timeline = buildTimeline([track('a', 10), track('b', 10, { crossfade: 8 }), track('c', 10, { crossfade: 10 })]);
    expect(timeline.clips[1].xfadeIn).toBe(5);
    expect(timeline.clips[2].xfadeIn).toBe(5);
    expect(timeline.clips[1].start).toBe(5);
    expect(timeline.clips[2].start).toBe(10);
  });

  it('uses the trimmed span, not the source duration', () => {
    const timeline = buildTimeline([track('a', 200, { trimStart: 10, trimEnd: 40 })]);
    expect(timeline.clips[0].span).toBe(30);
    expect(timeline.total).toBe(30);
    expect(sourceTimeAt(timeline.clips[0], 5)).toBe(15);
    expect(sourceTimeAt(timeline.clips[0], 999)).toBe(40);
  });

  it('creates one chapter marker per clip at its start', () => {
    const timeline = buildTimeline([track('a', 30), track('b', 20, { crossfade: 0 })]);
    expect(timeline.markers.map((marker) => marker.time)).toEqual([0, 30]);
    expect(chapters(timeline)).toBe('00:00 Song a\n00:30 Song b');
  });

  it('handles an empty playlist', () => {
    const timeline = buildTimeline([]);
    expect(timeline.total).toBe(0);
    expect(timeline.markers).toEqual([]);
    expect(clipAt(timeline, 10)).toBeNull();
  });

  it('prefers the later clip inside a crossfade', () => {
    const timeline = buildTimeline([track('a', 30), track('b', 20)]);
    expect(clipAt(timeline, 28.5)?.id).toBe('b');
    expect(clipAt(timeline, 27.5)?.id).toBe('a');
  });
});

describe('time formatting', () => {
  it('formats minutes, hours and timecode', () => {
    expect(formatTime(0)).toBe('00:00');
    expect(formatTime(65)).toBe('01:05');
    expect(formatTime(3660)).toBe('1:01:00');
    expect(formatTimecode(65.5)).toBe('01:05.500');
    expect(chapterLine(3725, 'Track')).toBe('1:02:05 Track');
    expect(chapterLine(65, 'Track')).toBe('01:05 Track');
  });
});
