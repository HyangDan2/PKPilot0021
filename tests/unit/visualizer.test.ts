import { describe, expect, it } from 'vitest';
import {
  analyzeBuffer,
  analyzeMono,
  fft,
  fftNearest,
  hann,
  magnitudeToUnit,
  monoMix,
  windowSpectrum,
} from '../../src/core/visualizer/fft';
import { buildFrame, barRanges, silentFrame, smoothFrame, VISUALIZER_BARS } from '../../src/core/visualizer/frame';
import { DEFAULT_VISUALIZER } from '../../src/core/scene/defaults';
import type { VisualizerConfig } from '../../src/core/scene/types';

const RATE = 48000;

function sine(hz: number, seconds = 0.5, amplitude = 0.9, rate = RATE): Float32Array {
  const out = new Float32Array(Math.floor(seconds * rate));
  for (let i = 0; i < out.length; i += 1) out[i] = amplitude * Math.sin((2 * Math.PI * hz * i) / rate);
  return out;
}

describe('fft', () => {
  it('rounds the FFT size to a power of two', () => {
    expect(fftNearest(2048)).toBe(2048);
    expect(fftNearest(3000)).toBe(4096);
    expect(fftNearest(100)).toBe(128);
  });

  it('has a symmetric Hann window', () => {
    const window = hann(64);
    expect(window[0]).toBe(0);
    expect(window[32]).toBeCloseTo(1, 5);
    expect(window[1]).toBeCloseTo(window[63], 6);
  });

  it('finds the bin of a pure sine', () => {
    const size = 4096;
    const samples = sine(440, 0.2);
    const spectrum = windowSpectrum(samples, size, 0);
    let peakBin = 0;
    for (let bin = 1; bin < spectrum.length; bin += 1) {
      if (spectrum[bin] > spectrum[peakBin]) peakBin = bin;
    }
    const expected = (440 * size) / RATE;
    expect(Math.abs(peakBin - expected)).toBeLessThanOrEqual(1);
    expect(spectrum[peakBin]).toBeGreaterThan(0.7);
    // Nothing at the far end of the spectrum.
    expect(spectrum[spectrum.length - 10]).toBeLessThan(0.1);
  });

  it('is deterministic — the same samples give the same bins', () => {
    const samples = sine(880, 0.1);
    const a = windowSpectrum(samples, 2048, 0);
    const b = windowSpectrum(samples, 2048, 0);
    expect(Array.from(a)).toEqual(Array.from(b));
  });

  it('transforms an impulse into a flat magnitude response', () => {
    const re = new Float64Array(8);
    const im = new Float64Array(8);
    re[0] = 1;
    fft(re, im);
    for (let i = 0; i < 8; i += 1) expect(re[i]).toBeCloseTo(1, 6);
  });

  it('maps dB to unit values', () => {
    expect(magnitudeToUnit(0)).toBe(0);
    expect(magnitudeToUnit(1)).toBe(1);
    expect(magnitudeToUnit(0.5)).toBeGreaterThan(0.9);
  });
});

describe('visualizer frames', () => {
  it('builds 72 log-spaced bars inside the configured range', () => {
    const ranges = barRanges({ frequencyMin: 40, frequencyMax: 16000, fftSize: 2048 }, RATE);
    expect(ranges.length).toBe(VISUALIZER_BARS);
    expect(ranges[0][0]).toBeLessThan(3);
    expect(ranges[ranges.length - 1][1]).toBeGreaterThan(300);
    for (let i = 1; i < ranges.length; i += 1) expect(ranges[i][0]).toBeGreaterThanOrEqual(ranges[i - 1][0]);
  });

  it('puts a 60 Hz sine in the bass and a 9 kHz sine in the treble', () => {
    const config: VisualizerConfig = { ...DEFAULT_VISUALIZER, fftSize: 4096, sensitivity: 1.2, bass: 1, mid: 1, treble: 1 };
    const bassFrame = buildFrame(analyzeMono(sine(60, 0.5), RATE, 0.25, 4096), config, 0.1, 0.25);
    const trebleFrame = buildFrame(analyzeMono(sine(9000, 0.5), RATE, 0.25, 4096), config, 0.1, 0.25);
    expect(bassFrame.bass).toBeGreaterThan(0.4);
    expect(bassFrame.treble).toBeLessThan(0.15);
    expect(trebleFrame.treble).toBeGreaterThan(0.3);
    expect(trebleFrame.bass).toBeLessThan(0.15);
    expect(bassFrame.bars.length).toBe(VISUALIZER_BARS);
    expect(bassFrame.peak).toBeGreaterThan(0.4);
    expect(bassFrame.progress).toBeCloseTo(0.1, 5);
  });

  it('analyses an AudioBuffer and folds stereo to mono', () => {
    const left = sine(440, 0.2);
    const right = sine(440, 0.2);
    const buffer = {
      numberOfChannels: 2,
      length: left.length,
      sampleRate: RATE,
      duration: left.length / RATE,
      getChannelData: (channel: number) => (channel === 0 ? left : right),
    } as unknown as AudioBuffer;
    const mono = monoMix(buffer);
    expect(mono.length).toBe(left.length);
    expect(mono[100]).toBeCloseTo(left[100], 5);
    const source = analyzeBuffer(buffer, 0.1, 2048);
    expect(source.spectrum.length).toBe(1024);
  });

  it('stays silent for silence instead of inventing motion', () => {
    const quiet = buildFrame(analyzeMono(new Float32Array(RATE), RATE, 0.25, 2048), DEFAULT_VISUALIZER, 0, 0.25);
    expect(quiet.peak).toBe(0);
    expect(quiet.bass).toBe(0);
    expect(quiet.level).toBe(0);
    expect(Array.from(quiet.bars).every((value) => value === 0)).toBe(true);
  });

  it('smooths frame sequences without changing length', () => {
    const base = silentFrame(0, 0);
    const loud = { ...base, bars: new Float32Array(VISUALIZER_BARS).fill(1), peak: 1, level: 1 };
    const smoothed = smoothFrame(base, loud, 0.8);
    expect(smoothed.bars[0]).toBeLessThan(1);
    expect(smoothed.bars[0]).toBeGreaterThan(0);
    expect(smoothed.bars.length).toBe(VISUALIZER_BARS);
  });

  it('attacks near-instantly and releases slowly (Reactive Polish 02)', () => {
    const base = silentFrame(0, 0);
    const loud = { ...base, bars: new Float32Array(VISUALIZER_BARS).fill(1), peak: 1, level: 1 };
    for (const amount of [0.3, 0.72]) {
      const rising = smoothFrame(base, loud, amount);
      const falling = smoothFrame(loud, base, amount);
      // The transient is on screen on the first frame…
      expect(rising.bars[0]).toBeGreaterThan(0.75);
      expect(rising.bars[0]).toBeGreaterThan(falling.bars[0]);
    }
    // A very high smoothing still softens the attack on purpose (silky styles).
    expect(smoothFrame(base, loud, 0.9).bars[0]).toBeGreaterThan(0.6);
    // …and with no smoothing the frame passes through unchanged.
    expect(smoothFrame(base, loud, 0).bars[0]).toBe(1);
  });
});
