import { describe, expect, it } from 'vitest';
import {
  blockPeak,
  convertChannels,
  interleave,
  mixFrames,
  normalizationFor,
  renderMix,
  resampleChannel,
} from '../../src/core/audio/mixdown';
import { buildTimeline } from '../../src/core/audio/timeline';
import type { TrackClip } from '../../src/core/audio/types';
import type { MixPlan } from '../../src/core/audio/mixdown';

function clip(patch: Partial<TrackClip> = {}): TrackClip {
  return {
    id: 'c1',
    fileName: 'a.wav',
    title: 'A',
    artist: '',
    album: '',
    trackNo: 1,
    year: null,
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

function constant(value: number, seconds = 12, rate = 48000): Float32Array[] {
  const length = Math.round(seconds * rate);
  return [new Float32Array(length).fill(value), new Float32Array(length).fill(value)];
}

describe('mixdown helpers', () => {
  it('peak normalisation lands on the -1 dBFS target and is bounded', () => {
    expect(normalizationFor(0.5)).toBeCloseTo(10 ** (-1 / 20) / 0.5, 3);
    expect(normalizationFor(0)).toBe(1);
    expect(normalizationFor(1e-9)).toBe(1);
    expect(normalizationFor(0.0001)).toBe(4);
  });

  it('resampling keeps the length ratio and the waveform shape', () => {
    const input = new Float32Array(1000);
    for (let i = 0; i < input.length; i += 1) input[i] = Math.sin((2 * Math.PI * i) / 100);
    const up = resampleChannel(input, 1000, 2000);
    expect(up.length).toBe(2000);
    // Peak positions survive the interpolation.
    expect(Math.max(...Array.from(up))).toBeCloseTo(Math.max(...Array.from(input)), 2);
    expect(resampleChannel(input, 1000, 1000)).toBe(input);
  });

  it('mono folds stereo by averaging and stereo duplicates mono', () => {
    const left = Float32Array.from([1, 0, -1]);
    const right = Float32Array.from([0, 0, -1]);
    const [mono] = convertChannels([left, right], 1);
    expect(Array.from(mono)).toEqual([0.5, 0, -1]);
    const [l, r] = convertChannels([left], 2);
    expect(l).toBe(left);
    expect(r).toBe(left);
  });

  it('mixes a single clip with its volume applied', () => {
    const plans: MixPlan[] = [{ clip: { ...buildTimeline([clip({ volume: 0.5 })]).clips[0] }, channels: constant(0.4), sampleRate: 48000, normalization: 1 }];
    const block = mixFrames(plans, { sampleRate: 48000, channels: 2 }, 0, 480);
    expect(block[0][100]).toBeCloseTo(0.2, 4);
    expect(blockPeak(block, 480)).toBeCloseTo(0.2, 4);
  });

  it('a crossfade sums both clips with equal-power ramps', () => {
    const tracks = [clip({ id: 'a', trimEnd: 5, crossfade: 0 }), clip({ id: 'b', trimStart: 0, trimEnd: 5, crossfade: 1 })];
    const timeline = buildTimeline(tracks);
    const plans: MixPlan[] = timeline.clips.map((item) => ({
      clip: item,
      channels: constant(0.5, 12),
      sampleRate: 48000,
      normalization: 1,
    }));
    // Inside the overlap: 4.0s..5.0s on the timeline.
    const block = mixFrames(plans, { sampleRate: 48000, channels: 2 }, Math.round(4.5 * 48000), 480);
    // At the middle of the overlap both ramps are ~0.707, so the sum is ~0.707.
    expect(block[0][240]).toBeGreaterThan(0.65);
    expect(block[0][240]).toBeLessThan(0.75);
    // Outside the overlap only the first clip plays.
    const before = mixFrames(plans, { sampleRate: 48000, channels: 2 }, Math.round(1 * 48000), 48);
    expect(before[0][0]).toBeCloseTo(0.5, 4);
  });

  it('trim offsets the source position', () => {
    const source = new Float32Array(48000 * 10);
    source.fill(0);
    source[48000 * 3] = 1; // a click exactly 3s into the file
    const track = clip({ trimStart: 2, trimEnd: 8 });
    const timelineClip = buildTimeline([track]).clips[0];
    const block = mixFrames(
      [{ clip: timelineClip, channels: [source, source], sampleRate: 48000, normalization: 1 }],
      { sampleRate: 48000, channels: 2 },
      Math.round(1 * 48000),
      480,
    );
    // The click sits 3s into the source, which is 1s into the trimmed clip.
    expect(block[0][0]).toBeCloseTo(1, 4);
  });

  it('interleaves planar blocks in stereo order', () => {
    const block = [Float32Array.from([1, 2]), Float32Array.from([3, 4])];
    expect(Array.from(interleave(block, 2))).toEqual([1, 3, 2, 4]);
  });
});

describe('renderMix', () => {
  it('streams the whole timeline through a sink and reuses one block buffer', async () => {
    const timeline = buildTimeline([clip({ id: 'a', trimEnd: 4 }), clip({ id: 'b', trimEnd: 4, crossfade: 1 })]);
    const blocks: number[] = [];
    let loaded = 0;
    const result = await renderMix(
      timeline.clips,
      { sampleRate: 48000, channels: 2 },
      {
        write: (block, frames) => {
          blocks.push(frames);
          expect(block[0].length).toBe(frames);
        },
      },
      async () => {
        loaded += 1;
        return { channels: constant(0.25, 10), sampleRate: 48000, normalization: 1 };
      },
      { blockFrames: 48000 },
    );
    expect(result.frames).toBe(Math.round(timeline.total * 48000));
    expect(blocks.every((frames) => frames > 0)).toBe(true);
    expect(loaded).toBe(2);
  });

  it('mixes only the requested range', async () => {
    const timeline = buildTimeline([clip({ id: 'a', trimEnd: 20 })]);
    let frames = 0;
    const result = await renderMix(
      timeline.clips,
      { sampleRate: 48000, channels: 2 },
      { write: (_block, count) => { frames += count; } },
      async () => ({ channels: constant(0.1, 25), sampleRate: 48000, normalization: 1 }),
      { fromSeconds: 10, toSeconds: 12 },
    );
    expect(result.fromSeconds).toBe(10);
    expect(result.duration).toBe(2);
    expect(frames).toBe(96000);
  });
});
