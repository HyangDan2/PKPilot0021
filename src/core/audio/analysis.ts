/**
 * AudioAnalysis(t) — the second Phase C contract.
 *
 * A deterministic description of the sound at a moment: RMS, energy, the three
 * band meters, an onset pulse and eight log-spaced bands. The same samples and
 * the same `t` always produce the same object, which is what lets the preview
 * and the offline renderer agree.
 */

import type { VisualizerConfig } from '../scene/types';
import { buildFrame, type VisualizerFrame } from '../visualizer/frame';
import { analyzeMono, monoMix, rms, type AnalysisSource } from '../visualizer/fft';

export const AUDIO_BANDS = 8;

export interface AudioAnalysis {
  time: number;
  /** 0…1 linear RMS of the analysed window. */
  rms: number;
  /** Perceptual energy (visualizer level). */
  energy: number;
  /** 0…1 band meters. */
  bass: number;
  mid: number;
  treble: number;
  /** 0…1 low-end pulse, used by the reactive zoom. */
  bassPulse: number;
  /** 0…1 transient detector (peaks above the running loudness). */
  beat: number;
  /** Eight log-spaced band averages, 0…1. */
  bands: number[];
  /** Position in the video, 0…1. */
  progress: number;
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

function bandsOf(bars: Float32Array, count = AUDIO_BANDS): number[] {
  const bands: number[] = [];
  if (!bars.length) return new Array(count).fill(0);
  for (let band = 0; band < count; band += 1) {
    const from = Math.floor((band * bars.length) / count);
    const to = Math.max(from + 1, Math.floor(((band + 1) * bars.length) / count));
    let sum = 0;
    let max = 0;
    for (let i = from; i < to && i < bars.length; i += 1) {
      sum += bars[i];
      max = Math.max(max, bars[i]);
    }
    bands.push(clamp01(max * 0.6 + (sum / Math.max(1, to - from)) * 0.4));
  }
  return bands;
}

export function analysisFromFrame(frame: VisualizerFrame, time: number, progress: number): AudioAnalysis {
  const energy = clamp01(rms(frame.wave) * 2.4);
  const peak = clamp01(frame.peak);
  return {
    time,
    rms: rms(frame.wave),
    energy,
    bass: clamp01(frame.bass),
    mid: clamp01(frame.mid),
    treble: clamp01(frame.treble),
    bassPulse: clamp01(frame.bass * 0.72 + peak * 0.28),
    beat: clamp01((peak - 0.68) / 0.32),
    bands: bandsOf(frame.bars),
    progress: clamp01(progress),
  };
}

export function silentAnalysis(time = 0, progress = 0): AudioAnalysis {
  return {
    time,
    rms: 0,
    energy: 0,
    bass: 0,
    mid: 0,
    treble: 0,
    bassPulse: 0,
    beat: 0,
    bands: new Array(AUDIO_BANDS).fill(0),
    progress: clamp01(progress),
  };
}

export function analysisAt(
  source: AnalysisSource,
  config: VisualizerConfig,
  time: number,
  progress: number,
): AudioAnalysis {
  return analysisFromFrame(buildFrame(source, config, progress, time), time, progress);
}

/** Offline analysis of a decoded buffer at a moment (the offline render path). */
export function analysisAtBuffer(
  buffer: AudioBuffer,
  config: VisualizerConfig,
  time: number,
  progress: number,
  fftSize = config.fftSize,
): AudioAnalysis {
  const local = Math.max(0, Math.min(buffer.duration, time));
  const source = analyzeMono(monoMix(buffer), buffer.sampleRate, local, fftSize);
  return analysisAt(source, config, time, progress);
}
