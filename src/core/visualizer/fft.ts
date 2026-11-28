/**
 * Deterministic spectrum analysis.
 *
 * The preview can read a live `AnalyserNode`, but every still frame, every
 * offline render and every test uses this code instead: the same samples always
 * produce the same bins. Nothing here is random.
 */

/** In-place iterative radix-2 FFT; both arrays must be a power-of-two length. */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  if (n <= 1) return;
  if ((n & (n - 1)) !== 0) throw new Error(`FFT size must be a power of two, got ${n}`);

  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len;
    const wRe = Math.cos(angle);
    const wIm = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let curRe = 1;
      let curIm = 0;
      for (let k = 0; k < len / 2; k += 1) {
        const aRe = re[i + k];
        const aIm = im[i + k];
        const bRe = re[i + k + len / 2] * curRe - im[i + k + len / 2] * curIm;
        const bIm = re[i + k + len / 2] * curIm + im[i + k + len / 2] * curRe;
        re[i + k] = aRe + bRe;
        im[i + k] = aIm + bIm;
        re[i + k + len / 2] = aRe - bRe;
        im[i + k + len / 2] = aIm - bIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
      }
    }
  }
}

const windowCache = new Map<number, Float64Array>();

export function hann(size: number): Float64Array {
  const cached = windowCache.get(size);
  if (cached) return cached;
  const window = new Float64Array(size);
  for (let i = 0; i < size; i += 1) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size);
  windowCache.set(size, window);
  return window;
}

/** Sum of the Hamming/Hann window, used to normalise magnitudes to amplitude. */
export function windowSum(size: number): number {
  return hann(size).reduce((sum, value) => sum + value, 0);
}

export const DB_FLOOR = -90;

/** Magnitude → 0…1 on a -90…0 dB scale. */
export function magnitudeToUnit(magnitude: number): number {
  if (magnitude <= 0) return 0;
  const db = 20 * Math.log10(magnitude);
  return Math.max(0, Math.min(1, (db - DB_FLOOR) / -DB_FLOOR));
}

/**
 * Magnitudes for bins 0…N/2 of a window, normalised so a full-scale sine reads
 * as 1.0 at its bin. Values are already dB-mapped to 0…1.
 */
export function windowSpectrum(samples: Float32Array, fftSize: number, offset = 0): Float32Array {
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const window = hann(fftSize);
  for (let i = 0; i < fftSize; i += 1) {
    const index = offset + i;
    re[i] = (index >= 0 && index < samples.length ? samples[index] : 0) * window[i];
  }
  fft(re, im);
  const scale = windowSum(fftSize) / 2;
  const out = new Float32Array(fftSize / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = magnitudeToUnit(Math.hypot(re[i], im[i]) / scale);
  }
  return out;
}

/** Time-domain window, normalised to -1…1. */
export function windowWave(samples: Float32Array, fftSize: number, offset = 0): Float32Array {
  const out = new Float32Array(fftSize);
  for (let i = 0; i < fftSize; i += 1) {
    const index = offset + i;
    out[i] = index >= 0 && index < samples.length ? samples[index] : 0;
  }
  return out;
}

export function rms(samples: ArrayLike<number>): number {
  if (!samples.length) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) sum += samples[i] * samples[i];
  return Math.sqrt(sum / samples.length);
}

/** Mono fold of an AudioBuffer (equal-weight average of the channels). */
export function monoMix(buffer: AudioBuffer): Float32Array {
  const length = buffer.length;
  if (buffer.numberOfChannels === 1) return new Float32Array(buffer.getChannelData(0));
  const out = new Float32Array(length);
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < length; i += 1) out[i] += data[i];
  }
  const scale = 1 / buffer.numberOfChannels;
  for (let i = 0; i < length; i += 1) out[i] *= scale;
  return out;
}

export interface AnalysisSource {
  spectrum: Float32Array;
  wave: Float32Array;
  sampleRate: number;
  fftSize: number;
}

/**
 * Analyses an AudioBuffer at a time (seconds) — the still-frame path used by
 * the paused preview and by rendering. `time` is the centre of the window.
 */
export function analyzeBuffer(buffer: AudioBuffer, time: number, fftSize = 2048): AnalysisSource {
  return analyzeMono(monoMix(buffer), buffer.sampleRate, time, fftSize);
}

/** Same analysis over an already-mono array (cached by callers for frame loops). */
export function analyzeMono(mono: Float32Array, sampleRate: number, time: number, fftSize = 2048): AnalysisSource {
  const size = fftNearest(fftSize);
  const offset = Math.round(time * sampleRate - size / 2);
  return {
    spectrum: windowSpectrum(mono, size, offset),
    wave: windowWave(mono, size, offset),
    sampleRate,
    fftSize: size,
  };
}

export function fftNearest(size: number): number {
  const clamped = Math.min(32768, Math.max(32, Math.floor(size)));
  return 2 ** Math.round(Math.log2(clamped));
}

/** Reads a live AnalyserNode into the same shape the offline path produces. */
export function analyzeAnalyser(
  analyser: AnalyserNode,
  freq: Uint8Array<ArrayBuffer>,
  time: Uint8Array<ArrayBuffer>,
): AnalysisSource {
  analyser.getByteFrequencyData(freq);
  analyser.getByteTimeDomainData(time);
  const fftSize = analyser.fftSize;
  const spectrum = new Float32Array(fftSize / 2);
  for (let i = 0; i < spectrum.length; i += 1) spectrum[i] = (freq[i] ?? 0) / 255;
  const wave = new Float32Array(fftSize);
  for (let i = 0; i < wave.length; i += 1) wave[i] = ((time[i] ?? 128) - 128) / 128;
  return { spectrum, wave, sampleRate: analyser.context.sampleRate, fftSize };
}
