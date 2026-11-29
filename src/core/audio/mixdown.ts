/**
 * Offline audio pipeline (Phase C, C-02).
 *
 * The preview plays the timeline through Web Audio; the export needs the same
 * result as samples it can hand to FFmpeg, without a Web Audio graph, without
 * loading a long playlist twice, and deterministic to the last LSB.
 *
 * This module owns every step of that pipeline as pure functions:
 *   decode (caller) → channel conversion → trim/gain/fades/crossfade (gainAt)
 *   → mixing → normalisation → block sink (WAV / FFmpeg stdin)
 *
 * The gain curve is the *same* `gainAt` the preview schedules, so an exported
 * crossfade is the crossfade the editor auditioned. Blocks are mixed into a
 * fixed buffer and handed to a sink, so a 60-minute playlist never sits in RAM.
 */

import type { TimelineClip } from './timeline';
import { gainAt, type GainSpec } from './gains';
import { clipSpan } from './types';

export interface MixFormat {
  sampleRate: number;
  /** 1 = mono, 2 = stereo. */
  channels: 1 | 2;
}

export interface MixPlan {
  clip: TimelineClip;
  /** Decoded source channels (planar), at `sampleRate`. */
  channels: Float32Array[];
  /** Source sample rate; must match the mix format (callers decode at it). */
  sampleRate: number;
  /** Loudness normalisation factor; 1 when normalisation is off. */
  normalization: number;
}

export interface MixSink {
  /** Planar block of `frames` samples per channel. */
  write(block: Float32Array[], frames: number): void | Promise<void>;
  close?(): void | Promise<void>;
}

export const MIX_BLOCK_FRAMES = 48000;

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** Peak-normalisation factor for a measured peak (~-1 dBFS target). */
export function normalizationFor(peak: number, targetDb = -1): number {
  const target = 10 ** (targetDb / 20);
  if (!Number.isFinite(peak) || peak <= 1e-5) return 1;
  return Math.min(4, Math.max(0.25, target / peak));
}

/**
 * Linear-interpolation resampler. Deterministic, phase-locked to the source
 * origin (no drift): a caller that decodes at the target rate skips this.
 */
export function resampleChannel(input: Float32Array, from: number, to: number): Float32Array {
  if (from === to || !input.length) return input;
  const length = Math.max(1, Math.round((input.length * to) / from));
  const out = new Float32Array(length);
  const step = from / to;
  for (let i = 0; i < length; i += 1) {
    const position = i * step;
    const base = Math.floor(position);
    const frac = position - base;
    const a = input[base] ?? 0;
    const b = input[base + 1] ?? a;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

/** Channel layout conversion: mono→stereo duplicates, stereo→mono averages. */
export function convertChannels(channels: Float32Array[], target: 1 | 2): Float32Array[] {
  if (target === 2) {
    if (channels.length >= 2) return [channels[0], channels[1]];
    const mono = channels[0] ?? new Float32Array(0);
    return [mono, mono];
  }
  if (channels.length === 0) return [new Float32Array(0)];
  if (channels.length === 1) return [channels[0]];
  const length = channels[0].length;
  const out = new Float32Array(length);
  for (const channel of channels) {
    for (let i = 0; i < length; i += 1) out[i] += channel[i] ?? 0;
  }
  const scale = 1 / channels.length;
  for (let i = 0; i < length; i += 1) out[i] *= scale;
  return [out];
}

export function gainSpecOf(plan: MixPlan): GainSpec {
  const { clip } = plan;
  return {
    gain: clip.volume,
    span: clipSpan(clip),
    fadeIn: clip.fadeIn,
    fadeOut: clip.fadeOut,
    xfadeIn: clip.xfadeIn,
    xfadeOut: clip.xfadeOut,
    normalization: plan.normalization,
  };
}

/** True while the clip's envelope is exactly 1 (no fade or crossfade region). */
function envelopeFlat(spec: GainSpec): boolean {
  return (
    spec.xfadeIn <= 0 &&
    spec.xfadeOut <= 0 &&
    spec.fadeIn <= 0 &&
    spec.fadeOut <= 0
  );
}

/**
 * Renders `[fromFrame, toFrame)` of the mix into planar channel buffers.
 * Frames are counted on the master timeline from 0.
 */
export function mixFrames(
  plans: MixPlan[],
  format: MixFormat,
  fromFrame: number,
  frames: number,
): Float32Array[] {
  const block: Float32Array[] = [];
  for (let channel = 0; channel < format.channels; channel += 1) block.push(new Float32Array(frames));
  const rate = format.sampleRate;

  for (const plan of plans) {
    const { clip } = plan;
    const spec = gainSpecOf(plan);
    const flat = envelopeFlat(spec);
    const base = spec.gain;
    const clipStartFrame = Math.round(clip.start * rate);
    const clipEndFrame = Math.round(clip.end * rate);
    const overlappedFrom = Math.max(fromFrame, clipStartFrame);
    const overlappedTo = Math.min(fromFrame + frames, clipEndFrame);
    if (overlappedTo <= overlappedFrom) continue;

    const sources = convertChannels(plan.channels, format.channels);
    const sourceRate = plan.sampleRate;
    const span = spec.span;
    const fadeInEnd = Math.max(spec.fadeIn, spec.xfadeIn);
    const fadeOutStart = span - Math.max(spec.fadeOut, spec.xfadeOut);
    const left = sources[0];
    const right = sources[1] ?? sources[0];

    for (let frame = overlappedFrom; frame < overlappedTo; frame += 1) {
      const local = (frame - clipStartFrame) / rate;
      if (local < 0 || local >= span) continue;
      // Outside a fade or crossfade the envelope is exactly `base`; inside one it
      // is evaluated per sample with the preview's own `gainAt`.
      const inFade = !flat && (local < fadeInEnd || local >= fadeOutStart);
      const gain = inFade ? gainAt(spec, local) : base;
      if (gain === 0) continue;
      const target = frame - fromFrame;
      const sourcePosition = (clip.trimStart + (frame - clipStartFrame) / rate) * sourceRate;
      const index = Math.round(sourcePosition);
      const next = index + 1;
      const frac = sourcePosition - index;
      if (format.channels === 1) {
        const a = index >= 0 && index < left.length ? left[index] : 0;
        const aNext = next < left.length ? left[next] : a;
        block[0][target] += (a + (aNext - a) * frac) * gain;
      } else {
        const l0 = index >= 0 && index < left.length ? left[index] : 0;
        const l1 = next < left.length ? left[next] : l0;
        const r0 = index >= 0 && index < right.length ? right[index] : 0;
        const r1 = next < right.length ? right[next] : r0;
        block[0][target] += (l0 + (l1 - l0) * frac) * gain;
        block[1][target] += (r0 + (r1 - r0) * frac) * gain;
      }
    }
  }
  return block;
}

/**
 * Streams the whole mix through a sink, block by block. `loadClip` is called
 * once per clip, in timeline order, so a long playlist decodes one track at a
 * time instead of all of them up front.
 */
export async function renderMix(
  timelineClips: TimelineClip[],
  format: MixFormat,
  sink: MixSink,
  loadClip: (clip: TimelineClip) => Promise<{ channels: Float32Array[]; sampleRate: number; normalization: number }>,
  options: {
    blockFrames?: number;
    onProgress?: (done: number, total: number) => void;
    /** Mix only this range (a long timeline stays split into small files). */
    fromSeconds?: number;
    toSeconds?: number;
  } = {},
): Promise<{ frames: number; duration: number; fromSeconds: number }> {
  const total = timelineClips.length ? timelineClips[timelineClips.length - 1].end : 0;
  const fromSeconds = Math.max(0, Math.min(options.fromSeconds ?? 0, total));
  const toSeconds = Math.max(fromSeconds, Math.min(options.toSeconds ?? total, total));
  const startFrame = Math.round(fromSeconds * format.sampleRate);
  const endFrame = Math.round(toSeconds * format.sampleRate);
  const frames = Math.max(0, endFrame - startFrame);
  const blockFrames = Math.max(1024, options.blockFrames ?? MIX_BLOCK_FRAMES);
  const plans = new Map<string, MixPlan>();

  for (let from = startFrame; from < endFrame; from += blockFrames) {
    const count = Math.min(blockFrames, endFrame - from);
    const blockStart = from / format.sampleRate;
    const blockEnd = (from + count) / format.sampleRate;

    // Load exactly the clips that overlap this block, and drop the rest.
    for (const clip of timelineClips) {
      if (clip.end <= blockStart - 1e-6 || clip.start >= blockEnd + 1e-6) {
        plans.delete(clip.id);
        continue;
      }
      if (!plans.has(clip.id)) {
        const loaded = await loadClip(clip);
        plans.set(clip.id, { clip, ...loaded });
      }
    }

    const block = mixFrames([...plans.values()], format, from, count);
    await sink.write(block, count);
    options.onProgress?.(Math.min(frames, from - startFrame + count), frames);
  }
  await sink.close?.();
  return { frames, duration: toSeconds - fromSeconds, fromSeconds };
}

/**
 * Interleaves a planar block into the shape FFmpeg's `f32le` reader expects.
 * The destination buffer is reused by the caller to avoid per-block garbage.
 */
export function interleave(block: Float32Array[], frames: number, out?: Float32Array): Float32Array {
  const channels = block.length;
  const target = out && out.length >= frames * channels ? out : new Float32Array(frames * channels);
  if (channels === 1) {
    target.set(block[0].subarray(0, frames), 0);
    return target;
  }
  const left = block[0];
  const right = block[1] ?? block[0];
  for (let i = 0; i < frames; i += 1) {
    target[i * 2] = left[i];
    target[i * 2 + 1] = right[i];
  }
  return target;
}

/** Peak of a planar block, used for mix metering and the QA report. */
export function blockPeak(block: Float32Array[], frames: number): number {
  let peak = 0;
  for (const channel of block) {
    for (let i = 0; i < frames; i += 1) {
      const value = Math.abs(channel[i]);
      if (value > peak) peak = value;
    }
  }
  return peak;
}

export { clamp01 };
