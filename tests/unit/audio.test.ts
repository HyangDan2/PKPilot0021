import { describe, expect, it } from 'vitest';
import { cosineRamp, equalPowerRamp, gainAt, gainCurve, peakGain, type GainSpec } from '../../src/core/audio/gains';
import { computePeaks, dbToGain, normalizationFactors, peakLevel } from '../../src/core/audio/peaks';

function spec(patch: Partial<GainSpec> = {}): GainSpec {
  return { gain: 1, span: 10, fadeIn: 0, fadeOut: 0, xfadeIn: 0, xfadeOut: 0, ...patch };
}

describe('gain envelope', () => {
  it('is flat without fades', () => {
    expect(gainAt(spec(), 0)).toBe(1);
    expect(gainAt(spec({ gain: 0.5 }), 9.9)).toBeCloseTo(0.5, 5);
  });

  it('ramps a linear fade in and out', () => {
    const shape = spec({ fadeIn: 2, fadeOut: 2 });
    expect(gainAt(shape, 0)).toBe(0);
    expect(gainAt(shape, 1)).toBeCloseTo(0.5, 5);
    expect(gainAt(shape, 5)).toBeCloseTo(1, 5);
    expect(gainAt(shape, 9)).toBeCloseTo(0.5, 5);
    expect(gainAt(shape, 10)).toBeCloseTo(0, 5);
  });

  it('uses raised-cosine ramps for crossfades so the pair sums to a constant power', () => {
    const outgoing = spec({ xfadeOut: 2, gain: 1 });
    const incoming = spec({ xfadeIn: 2, gain: 1 });
    for (let t = 0; t <= 2; t += 0.25) {
      const a = gainAt(outgoing, 10 - 2 + t);
      const b = gainAt(incoming, t);
      const power = a * a + b * b;
      expect(power).toBeCloseTo(1, 1);
    }
    expect(cosineRamp(0)).toBe(0);
    expect(cosineRamp(1)).toBe(1);
    expect(cosineRamp(0.5)).toBeCloseTo(0.5, 5);
    expect(equalPowerRamp(0.5)).toBeCloseTo(Math.SQRT1_2, 5);
  });

  it('multiplies normalisation into the curve and clamps the segment', () => {
    const shape = spec({ gain: 0.8, normalization: 1.25 });
    expect(gainAt(shape, 5)).toBeCloseTo(1, 5);
    const curve = gainCurve(shape, 0, 10, 5);
    expect(curve.length).toBe(5);
    expect(curve[0]).toBeCloseTo(1, 5);
    expect(peakGain(shape)).toBeCloseTo(1, 5);
  });
});

function fakeBuffer(samples: number[][], sampleRate = 8000): AudioBuffer {
  const length = samples[0].length;
  const channels = samples.map((data) => Float32Array.from(data));
  return {
    numberOfChannels: channels.length,
    length,
    sampleRate,
    duration: length / sampleRate,
    getChannelData: (channel: number) => channels[channel],
  } as unknown as AudioBuffer;
}

describe('peaks and normalisation', () => {
  const buffer = fakeBuffer([
    [0, 0.5, -0.5, 0.25, 0, 0, 0, 0],
    [0, 0.1, -0.1, 0.2, 0, 0, 0, 0],
  ]);

  it('reads the loudest channel', () => {
    expect(peakLevel(buffer)).toBeCloseTo(0.5, 6);
  });

  it('buckets max-abs peaks', () => {
    const peaks = computePeaks(buffer, 4);
    expect(peaks.length).toBe(4);
    expect(peaks[0]).toBeCloseTo(0.5, 6);
    expect(peaks[3]).toBe(0);
  });

  it('lifts each clip to the target peak without wild boosts', () => {
    const quiet = fakeBuffer([[0, 0.1, -0.05, 0, 0, 0, 0, 0]]);
    const silent = fakeBuffer([[0, 0, 0, 0, 0, 0, 0, 0]]);
    const factors = normalizationFactors([
      { id: 'loud', buffer },
      { id: 'quiet', buffer: quiet },
      { id: 'silent', buffer: silent },
    ]);
    expect(factors.loud).toBeCloseTo(dbToGain(-1) / 0.5, 4);
    expect(factors.quiet).toBeLessThanOrEqual(4);
    expect(factors.silent).toBe(1);
  });
});
