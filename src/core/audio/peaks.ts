/** Waveform peaks and loudness normalisation for decoded audio. */

export function peakLevel(buffer: AudioBuffer): number {
  let peak = 0;
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < data.length; i += 1) {
      const value = Math.abs(data[i]);
      if (value > peak) peak = value;
    }
  }
  return peak;
}

/**
 * Max-abs peaks for drawing. Each bucket covers an equal slice of the source;
 * both channels are folded in, so the shelf shows the loudest channel.
 */
export function computePeaks(buffer: AudioBuffer, buckets = 1200, from = 0, to = buffer.duration): Float32Array {
  const out = new Float32Array(Math.max(1, buckets));
  const rate = buffer.sampleRate;
  const startSample = Math.max(0, Math.floor(from * rate));
  const endSample = Math.min(buffer.length, Math.floor(to * rate));
  const total = Math.max(1, endSample - startSample);
  const per = total / out.length;
  const channels: Float32Array[] = [];
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) channels.push(buffer.getChannelData(channel));

  for (let i = 0; i < out.length; i += 1) {
    const begin = startSample + Math.floor(i * per);
    const finish = Math.min(endSample, startSample + Math.floor((i + 1) * per));
    let peak = 0;
    for (const data of channels) {
      for (let s = begin; s < finish; s += 1) {
        const value = Math.abs(data[s]);
        if (value > peak) peak = value;
      }
    }
    out[i] = Math.min(1, peak);
  }
  return out;
}

export function dbToGain(db: number): number {
  return 10 ** (db / 20);
}

export interface NormalizeEntry {
  id: string;
  buffer: AudioBuffer;
}

export const NORMALIZE_TARGET_DB = -1;

/**
 * Open-loop peak normalisation: every clip gets a factor that lifts its loudest
 * sample to the target. The factor is bounded so a very quiet sketch is not
 * blown up into noise.
 */
export function normalizationFactors(
  entries: NormalizeEntry[],
  targetDb = NORMALIZE_TARGET_DB,
): Record<string, number> {
  const target = dbToGain(targetDb);
  const factors: Record<string, number> = {};
  for (const entry of entries) {
    const peak = peakLevel(entry.buffer);
    factors[entry.id] = peak > 1e-5 ? Math.min(4, Math.max(0.25, target / peak)) : 1;
  }
  return factors;
}
