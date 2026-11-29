import { describe, expect, it } from 'vitest';
import { AUDIO_BANDS, analysisFromFrame, analysisAt, silentAnalysis } from '../../src/core/audio/analysis';
import { silentFrame, type VisualizerFrame } from '../../src/core/visualizer/frame';
import { analyzeMono } from '../../src/core/visualizer/fft';
import { DEFAULT_VISUALIZER } from '../../src/core/scene/defaults';

function loudFrame(): VisualizerFrame {
  const bars = new Float32Array(72);
  for (let i = 0; i < bars.length; i += 1) bars[i] = i < 24 ? 0.9 : i < 48 ? 0.5 : 0.2;
  const wave = new Float32Array(160);
  for (let i = 0; i < wave.length; i += 1) wave[i] = Math.sin((i / wave.length) * Math.PI * 8) * 0.5;
  return {
    ...silentFrame(0.25, 3),
    bars,
    wave,
    level: 0.8,
    bass: 0.9,
    mid: 0.5,
    treble: 0.2,
    peak: 0.95,
  };
}

describe('AudioAnalysis(t)', () => {
  it('builds eight bands and clamps every metric', () => {
    const analysis = analysisFromFrame(loudFrame(), 3, 0.25);
    expect(analysis.bands).toHaveLength(AUDIO_BANDS);
    expect(analysis.bands.every((value) => value >= 0 && value <= 1)).toBe(true);
    expect(analysis.bass).toBeCloseTo(0.9, 6);
    expect(analysis.treble).toBeCloseTo(0.2, 6);
    expect(analysis.bassPulse).toBeGreaterThan(0.6);
    expect(analysis.beat).toBeGreaterThan(0);
    expect(analysis.progress).toBeCloseTo(0.25, 6);
    expect(analysis.rms).toBeGreaterThan(0);
    expect(analysis.energy).toBeGreaterThan(0);
  });

  it('is deterministic for the same frame and moment', () => {
    const first = analysisFromFrame(loudFrame(), 4.2, 0.4);
    const second = analysisFromFrame(loudFrame(), 4.2, 0.4);
    expect(second).toEqual(first);
    expect(first.bands[0]).toBeGreaterThan(first.bands[7]);
  });

  it('reports silence for a silent frame', () => {
    const analysis = analysisFromFrame(silentFrame(0, 0), 0, 0);
    expect(analysis.energy).toBe(0);
    expect(analysis.beat).toBe(0);
    expect(analysis.bands.every((value) => value === 0)).toBe(true);
    expect(silentAnalysis(2, 0.5).bands).toHaveLength(AUDIO_BANDS);
  });

  it('analyses real samples deterministically (offline path)', () => {
    const sampleRate = 48000;
    const mono = new Float32Array(sampleRate);
    for (let i = 0; i < mono.length; i += 1) {
      mono[i] = 0.6 * Math.sin((2 * Math.PI * 110 * i) / sampleRate);
    }
    const source = analyzeMono(mono, sampleRate, 0.5, 2048);
    const a = analysisAt(source, DEFAULT_VISUALIZER, 0.5, 0.1);
    const b = analysisAt(source, DEFAULT_VISUALIZER, 0.5, 0.1);
    expect(b).toEqual(a);
    // 110 Hz is a bass tone: the low bands carry more energy than the top.
    expect(a.bands[0]).toBeGreaterThan(a.bands[7]);
    const later = analysisAt(analyzeMono(mono, sampleRate, 0.9, 2048), DEFAULT_VISUALIZER, 0.9, 0.18);
    expect(later.time).toBe(0.9);
  });
});
