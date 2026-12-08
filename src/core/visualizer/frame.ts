import type { VisualizerConfig, VisualizerPresetId } from '../scene/types';
import { rms, type AnalysisSource } from './fft';

export const VISUALIZER_BARS = 72;
export const WAVE_POINTS = 160;

/** Everything a draw call needs; already weighted, smoothed and clamped. */
export interface VisualizerFrame {
  bars: Float32Array;
  wave: Float32Array;
  level: number;
  bass: number;
  mid: number;
  treble: number;
  peak: number;
  progress: number;
  time: number;
}

export function silentFrame(progress = 0, time = 0): VisualizerFrame {
  return {
    bars: new Float32Array(VISUALIZER_BARS),
    wave: new Float32Array(WAVE_POINTS),
    level: 0,
    bass: 0,
    mid: 0,
    treble: 0,
    peak: 0,
    progress,
    time,
  };
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

function binForHz(hz: number, sampleRate: number, fftSize: number): number {
  return Math.max(0, Math.min(fftSize / 2 - 1, Math.round((hz * fftSize) / sampleRate)));
}

/** Log-spaced bar edges between two frequencies — the way ears hear a mix. */
export function barRanges(config: Pick<VisualizerConfig, 'frequencyMin' | 'frequencyMax' | 'fftSize'>, sampleRate: number, bars = VISUALIZER_BARS): Array<[number, number]> {
  const fftSize = config.fftSize;
  const min = Math.max(20, Math.min(config.frequencyMin, sampleRate / 2 - 1));
  const max = Math.max(min + 20, Math.min(config.frequencyMax, sampleRate / 2));
  const lo = Math.log(min);
  const hi = Math.log(max);
  const ranges: Array<[number, number]> = [];
  for (let i = 0; i < bars; i += 1) {
    const f0 = Math.exp(lo + ((hi - lo) * i) / bars);
    const f1 = Math.exp(lo + ((hi - lo) * (i + 1)) / bars);
    const b0 = binForHz(f0, sampleRate, fftSize);
    const b1 = Math.max(b0 + 1, binForHz(f1, sampleRate, fftSize));
    ranges.push([b0, b1]);
  }
  return ranges;
}

/** Average magnitude (0…1) over a bar's bins, weighted towards the loudest bin. */
function barValue(spectrum: Float32Array, [from, to]: [number, number]): number {
  let max = 0;
  let sum = 0;
  let count = 0;
  for (let bin = from; bin < to && bin < spectrum.length; bin += 1) {
    const value = spectrum[bin];
    if (value > max) max = value;
    sum += value;
    count += 1;
  }
  const average = count ? sum / count : 0;
  return average * 0.4 + max * 0.6;
}

/** Band meter: mostly the loudest bar, a little of the band average. */
function bandLevel(sum: number, count: number, max: number): number {
  if (!count) return 0;
  return Math.min(1, max * 0.75 + (sum / count) * 0.25);
}

const BASS_TOP = 250;
const TREBLE_FROM = 4000;

/**
 * Response curve constants (Reactive Polish 02).
 *
 * The dB map is honest but flat: on a mastered track most bins sit between
 * −45 and −25 dB, which is 0.5…0.72 of the scale, so a kick and the tail of a
 * hi-hat drew almost the same bar. The lift below treats the bottom of that
 * band as a floor, expands what is above it and then applies a soft gamma, so
 * a quiet bin falls back to a stub and a hit climbs to the top of its slot.
 * `RESPONSE_FLOOR` is the value the meter treats as silence in a mix.
 */
const RESPONSE_FLOOR = 0.1;
const RESPONSE_GAMMA = 1.22;

export function buildFrame(source: AnalysisSource, config: VisualizerConfig, progress: number, time: number): VisualizerFrame {
  const barCount = Math.max(8, Math.min(256, Math.round(config.barCount || VISUALIZER_BARS)));
  const ranges = barRanges(config, source.sampleRate, barCount);
  const bars = new Float32Array(ranges.length);
  const sensitivity = Math.max(0, config.sensitivity);
  let bassSum = 0;
  let bassCount = 0;
  let midSum = 0;
  let midCount = 0;
  let trebleSum = 0;
  let trebleCount = 0;
  let bassMax = 0;
  let midMax = 0;
  let trebleMax = 0;
  let peak = 0;

  const lo = Math.log(Math.max(20, config.frequencyMin));
  const hi = Math.log(Math.max(config.frequencyMin + 20, config.frequencyMax));

  ranges.forEach((range, index) => {
    const centerHz = Math.exp(lo + ((hi - lo) * (index + 0.5)) / ranges.length);
    const raw = clamp01(barValue(source.spectrum, range));
    const weight = centerHz < BASS_TOP ? config.bass : centerHz < TREBLE_FROM ? config.mid : config.treble;
    // Music falls off towards the top of the spectrum, so an untilted analyser
    // leaves the right half of a linear bar row dead (D-03). This lift follows
    // the way ears weight a mix (~+1 dB per octave above 200 Hz) without
    // touching the bass bars.
    const tilt = Math.min(2.6, Math.pow(Math.max(1, centerHz / 200), 0.3));
    // Floor + expand (see RESPONSE_FLOOR): quiet bins lose their head start, so
    // the difference between a quiet passage and a kick survives into the bar.
    const shaped = Math.pow(clamp01((raw - RESPONSE_FLOOR) / (1 - RESPONSE_FLOOR)), RESPONSE_GAMMA);
    const value = clamp01(shaped * sensitivity * Math.max(0, weight) * tilt);
    bars[index] = value;
    if (value > peak) peak = value;
    if (centerHz < BASS_TOP) {
      bassSum += raw;
      bassMax = Math.max(bassMax, raw);
      bassCount += 1;
    } else if (centerHz < TREBLE_FROM) {
      midSum += raw;
      midMax = Math.max(midMax, raw);
      midCount += 1;
    } else {
      trebleSum += raw;
      trebleMax = Math.max(trebleMax, raw);
      trebleCount += 1;
    }
  });

  const wave = new Float32Array(WAVE_POINTS);
  const step = source.wave.length / WAVE_POINTS;
  // The time-domain window arrives at the file's own level, so a quiet passage
  // (a soft piano, an ambient bed) drew a flat line where the waveform preset
  // should show a shape. Display gain lifts the window towards full scale with
  // a hard cap, so silence stays silence and a loud master is not clipped.
  const rawPeak = (() => {
    let max = 0;
    for (let i = 0; i < source.wave.length; i += 1) max = Math.max(max, Math.abs(source.wave[i]));
    return max;
  })();
  const displayGain = rawPeak > 1e-4 ? Math.min(6, 0.85 / rawPeak) : 0;
  for (let i = 0; i < WAVE_POINTS; i += 1) {
    const start = Math.floor(i * step);
    const end = Math.max(start + 1, Math.floor((i + 1) * step));
    let best = 0;
    for (let s = start; s < end && s < source.wave.length; s += 1) {
      if (Math.abs(source.wave[s]) > Math.abs(best)) best = source.wave[s];
    }
    wave[i] = Math.max(-1, Math.min(1, best * displayGain));
  }

  return {
    bars,
    wave,
    level: Math.min(1, rms(source.wave) * 2.4),
    bass: bandLevel(bassSum, bassCount, bassMax),
    mid: bandLevel(midSum, midCount, midMax),
    treble: bandLevel(trebleSum, trebleCount, trebleMax),
    peak,
    progress: clamp01(progress),
    time,
  };
}

/**
 * Time-based smoothing; `amount` 0 = instant, 0.95 = long tail.
 *
 * Attack and release are not symmetric. A symmetric filter (the first pass) is
 * what made the bars look tame: with the default smoothing 0.72 a kick needed
 * about four frames to reach its height — an eighth of a second — so the very
 * transient that should punch through arrived as a gentle rise. The attack is
 * now nearly instant while the release keeps the amount, so the shape snaps to
 * a hit and still decays with the tail the style asks for. At 0 the frame is
 * passed through untouched; only a very high amount (0.9+) slows the attack.
 */
export function smoothFrame(previous: VisualizerFrame | null, next: VisualizerFrame, amount: number): VisualizerFrame {
  if (!previous || previous.bars.length !== next.bars.length) return next;
  const alpha = Math.min(0.99, Math.max(0, amount));
  const attack = alpha === 0 ? 1 : 1 - 0.35 * alpha * alpha;
  const bars = new Float32Array(next.bars.length);
  for (let i = 0; i < bars.length; i += 1) {
    const old = previous.bars[i] ?? 0;
    bars[i] = next.bars[i] > old ? next.bars[i] * attack + old * (1 - attack) : old * alpha + next.bars[i] * (1 - alpha);
  }
  const wave = new Float32Array(next.wave.length);
  for (let i = 0; i < wave.length; i += 1) {
    wave[i] = (next.wave[i] ?? 0) * 0.65 + (previous.wave[i] ?? 0) * (1 - 0.65);
  }
  return {
    ...next,
    bars,
    wave,
    level: next.level * 0.7 + previous.level * 0.3,
    peak: bars.reduce((max, value) => Math.max(max, value), 0),
  };
}

/** Every preset the Phase B renderer draws (six Phase A + three new). */
export const DRAWABLE_PRESETS: VisualizerPresetId[] = [
  'linear',
  'mirrored',
  'blocks',
  'dots',
  'circular',
  'orbit',
  'waveform',
  'progress',
  'off',
];
