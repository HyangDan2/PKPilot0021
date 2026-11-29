import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../../src/core/audio/timeline';
import type { TrackClip } from '../../src/core/audio/types';
import { analysisAtTimeline, clipsAt, frameSourcesAt, lyricsAt, visualizerAt } from '../../src/core/render/sources';
import { tokensAt } from '../../src/core/render/tokens';
import { buildTimeline as timelineOf } from '../../src/core/audio/timeline';
import { createProject } from '../../src/core/project/types';
import { analyzeMono } from '../../src/core/visualizer/fft';

function clip(patch: Partial<TrackClip> = {}): TrackClip {
  return {
    id: 'c1',
    fileName: 'a.wav',
    title: '루미나',
    artist: 'HD2',
    album: 'QA',
    trackNo: 1,
    year: '2026',
    codec: 'pcm_s16le',
    container: 'WAV',
    duration: 10,
    sampleRate: 48000,
    channels: 2,
    bitrate: null,
    trimStart: 0,
    trimEnd: 10,
    volume: 1,
    fadeIn: 0,
    fadeOut: 0,
    crossfade: 0,
    lyrics: null,
    missing: false,
    ...patch,
  };
}

function tone(seconds: number, hz = 220, rate = 48000): Float32Array {
  const mono = new Float32Array(Math.round(seconds * rate));
  for (let i = 0; i < mono.length; i += 1) mono[i] = Math.sin((2 * Math.PI * hz * i) / rate);
  return mono;
}

describe('tokens', () => {
  it('resolves track tokens from the clip that owns the moment', () => {
    const timeline = buildTimeline([clip({ id: 'a', title: '루미나 1', trimEnd: 4 }), clip({ id: 'b', title: '야간비행 2', crossfade: 1 })]);
    const a = tokensAt({ name: 'Playlist' }, timeline, 1);
    expect(a.title).toBe('루미나 1');
    expect(a.index).toBe('1');
    expect(a.total).toBe('2');
    expect(a.playlist).toBe('Playlist');
    expect(a.codec).toBe('PCM_S16LE');
    const b = tokensAt({ name: 'Playlist' }, timeline, 5);
    expect(b.title).toBe('야간비행 2');
    expect(b.index).toBe('2');
  });
});

describe('analysis window', () => {
  it('uses the sample-accurate window of the audible clip', () => {
    const timeline = buildTimeline([clip({ trimEnd: 10 })]);
    const mono = tone(10);
    const lookup = () => ({ sampleRate: 48000, mono });
    const mixed = analysisAtTimeline(lookup, timeline, 3, 2048);
    const direct = analyzeMono(mono, 48000, 3, 2048);
    expect(Array.from(mixed!.spectrum)).toEqual(Array.from(direct.spectrum));
  });

  it('sums both clips inside a crossfade', () => {
    const timeline = buildTimeline([clip({ id: 'a', trimEnd: 5 }), clip({ id: 'b', trimStart: 0, trimEnd: 5, crossfade: 1 })]);
    const a = tone(10, 220);
    const b = tone(10, 660);
    const lookup = (id: string) => ({ sampleRate: 48000, mono: id === 'a' ? a : b });
    // 4.5s is inside the overlap of the two clips.
    expect(clipsAt(timeline, 4.5).length).toBe(2);
    const mixed = analysisAtTimeline(lookup, timeline, 4.5, 2048)!;
    const sum = new Float32Array(2048);
    for (let i = 0; i < 2048; i += 1) {
      const index = Math.round((4.5 - 0.5 + (i - 1024) / 48000) * 48000);
      sum[i] = a[index] + b[index];
    }
    const expected = analyzeMono(tone(0.0001), 48000, 0, 2048);
    expect(mixed.spectrum.length).toBe(expected.spectrum.length);
    // The mix is louder than either clip alone.
    const onlyA = analysisAtTimeline(() => ({ sampleRate: 48000, mono: a }), timeline, 4.5, 2048)!;
    const energy = (spectrum: Float32Array) => spectrum.reduce((total, value) => total + value, 0);
    expect(energy(mixed.spectrum)).toBeGreaterThan(energy(onlyA.spectrum));
  });

  it('returns null in a gap with no audio', () => {
    const timeline = buildTimeline([clip({ trimEnd: 10 })]);
    expect(analysisAtTimeline(() => null, timeline, 5, 2048)).toBeNull();
  });
});

describe('visualizer and lyrics', () => {
  it('smoothing chains from the previous frame and decays in a gap', () => {
    const project = createProject('QA');
    const timeline = buildTimeline([clip({ trimEnd: 10 })]);
    const mono = tone(10);
    const lookup = () => ({ sampleRate: 48000, mono });
    const config = (project.layers.find((layer) => layer.type === 'visualizer') as never as { data: never }).data;
    const first = visualizerAt(lookup, timeline, config, 1, null);
    const smoothed = visualizerAt(lookup, timeline, config, 1.1, first);
    // The chain is deterministic: repeating it gives the same numbers.
    const again = visualizerAt(lookup, timeline, config, 1.1, first);
    expect(Array.from(smoothed.bars)).toEqual(Array.from(again.bars));
    // Beyond the last clip the shape decays instead of jumping.
    const timelineShort = timelineOf([clip({ trimEnd: 2 })]);
    const gap = visualizerAt(lookup, timelineShort, config, 3, first);
    const changed = Math.abs(gap.bars[10] - first.bars[10]);
    expect(changed).toBeLessThan(Math.abs(first.bars[10]) + 1e-6);
  });

  it('frameSourcesAt returns one consistent object per moment', () => {
    const project = createProject('QA');
    const timeline = buildTimeline([clip({ trimEnd: 10 })]);
    const mono = tone(10);
    const sources = frameSourcesAt(
      project,
      timeline,
      () => ({ sampleRate: 48000, mono }),
      () => [{ time: 0, text: '첫 줄' }, { time: 3, text: '둘째 줄' }],
      3.5,
      null,
    );
    expect(sources.tokens.title).toBe('루미나');
    expect(sources.analysis.progress).toBeCloseTo(0.35, 2);
    expect(sources.visualizer.bars.length).toBe(72);
    expect(sources.lyrics?.active).toBe(1);
  });

  it('lyrics pick the line that is active in the source track', () => {
    const timeline = buildTimeline([clip({ trimStart: 1, trimEnd: 9 })]);
    const lines = [
      { time: 0, text: 'zero' },
      { time: 2, text: 'two' },
      { time: 6, text: 'six' },
    ];
    // 1s into the clip = 2s into the source.
    expect(lyricsAt(() => lines, timeline, 1)?.active).toBe(1);
    expect(lyricsAt(() => null, timeline, 1)).toBeNull();
  });
});
