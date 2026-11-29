/**
 * Background-video timing (RC2, WO-RC2-01).
 *
 * One formula maps a moment on the master timeline to a timestamp inside the
 * video file. The Studio preview (HTMLVideoElement) and the offline renderer
 * (streaming FFmpeg decoder) both call `videoSampleAt`, so "preview equals
 * render" is a property of one function instead of two look-alikes — the same
 * rule the audio analyser follows in `sources.ts`.
 *
 * Determinism: the source time is computed from the frame's own master time
 * (`frameIndex / fps`), never from how many frames were played before it. A
 * loop that is not an exact multiple of the frame period therefore cannot
 * accumulate drift: lap *n* samples exactly where lap 0 did.
 *
 * Trim, playback rate and looping:
 *
 *   raw   = trimStart + syncOffset + (t − layerStart) × playbackRate
 *   loop  → trimStart + ((raw − trimStart) mod (trimEnd − trimStart))
 *   no loop → min(raw, trimEnd)            (the last frame holds)
 */

import type { BackgroundVideoData } from '../scene/types';

export const MIN_PLAYBACK_RATE = 0.1;
export const MAX_PLAYBACK_RATE = 8;

/** The part of the file the layer plays, in seconds. */
export interface VideoTrim {
  start: number;
  end: number;
  length: number;
}

export interface VideoSample {
  /** The layer has a usable clip and a moment to show. */
  active: boolean;
  /** Timestamp into the source file, seconds. */
  sourceTime: number;
  /** Loop pass index (0 = first pass). */
  lap: number;
  /** Position inside the trim range, 0..1 (diagnostics and QA). */
  phase: number;
  /** Seconds past the trim end with looping off (0 while inside the clip). */
  overrun: number;
}

export function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function playbackRateOf(data: Pick<BackgroundVideoData, 'playbackRate'> | null | undefined): number {
  const raw = typeof data?.playbackRate === 'number' ? data.playbackRate : Number(data?.playbackRate);
  if (!Number.isFinite(raw) || raw <= 0) return 1;
  return clampNumber(raw, MIN_PLAYBACK_RATE, MAX_PLAYBACK_RATE, 1);
}

/**
 * Resolves the trim window against the file's real duration. A file with no
 * duration yet (still loading in the preview) keeps the requested window so the
 * mapping stays stable once metadata arrives.
 */
export function videoTrimRange(
  data: Pick<BackgroundVideoData, 'trimStart' | 'trimEnd'> | null | undefined,
  videoDuration: number,
): VideoTrim {
  const duration = Number.isFinite(videoDuration) && videoDuration > 0 ? videoDuration : 0;
  const maxStart = duration > 0 ? Math.max(0, duration - 1 / 1000) : Math.max(0, Number(data?.trimStart ?? 0));
  const start = clampNumber(data?.trimStart ?? 0, 0, maxStart, 0);
  const requestedEnd = data?.trimEnd ?? 0;
  const end = Number.isFinite(requestedEnd) && requestedEnd > start
    ? (duration > 0 ? Math.min(requestedEnd, duration) : requestedEnd)
    : (duration > 0 ? duration : start);
  const length = Math.max(1 / 1000, end - start);
  return { start, end: start + length, length };
}

const EPSILON = 1 / 1000;

/**
 * Where in the file the frame at `time` comes from.
 *
 * `time` is a master-timeline second (`frameIndex / fps` during a render), so
 * the same call in the preview and in the renderer names the same source frame.
 */
export function videoSampleAt(
  data: Pick<BackgroundVideoData, 'trimStart' | 'trimEnd' | 'playbackRate' | 'loop' | 'syncOffset'> | null | undefined,
  time: number,
  layerStart: number,
  videoDuration: number,
): VideoSample {
  const duration = Number.isFinite(videoDuration) && videoDuration > 0 ? videoDuration : 0;
  const trim = videoTrimRange(data, duration);
  if (!duration) {
    return { active: false, sourceTime: trim.start, lap: 0, phase: 0, overrun: 0 };
  }
  const rate = playbackRateOf(data);
  const offset = clampNumber(data?.syncOffset ?? 0, -86400, 86400, 0);
  const local = Math.max(0, time - layerStart) * rate + offset;
  const raw = trim.start + local;
  const loop = data?.loop !== false;

  let sourceTime: number;
  let lap = 0;
  let overrun = 0;
  if (loop) {
    const travelled = raw - trim.start;
    lap = Math.floor(travelled / trim.length);
    const wrapped = travelled - lap * trim.length;
    sourceTime = trim.start + (wrapped < 0 ? wrapped + trim.length : wrapped);
    if (wrapped < 0) lap -= 1;
  } else if (raw >= trim.end) {
    sourceTime = trim.end;
    overrun = raw - trim.end;
  } else {
    sourceTime = Math.max(trim.start, raw);
  }

  // Never ask FFmpeg or a video element for a timestamp outside the file.
  const lastFrame = Math.max(0, duration - EPSILON);
  sourceTime = Math.min(lastFrame, Math.max(0, sourceTime));
  const phase = trim.length > 0 ? (sourceTime - trim.start) / trim.length : 0;
  return { active: true, sourceTime, lap, phase: Math.min(1, Math.max(0, phase)), overrun };
}

/**
 * The frame index a decoder running at `fps` must hand out for a source time.
 * Rounding to the nearest frame keeps a seek and a sequential read naming the
 * same picture (verified by `tools/qa-rc2-video.mjs`).
 */
export function sourceFrameIndex(sourceTime: number, fps: number): number {
  const rate = Number.isFinite(fps) && fps > 0 ? fps : 30;
  return Math.max(0, Math.round(sourceTime * rate));
}

/** True when the layer would show a picture that is not the frozen last frame. */
export function videoLayerVisibleSpan(data: Pick<BackgroundVideoData, 'trimStart' | 'trimEnd' | 'playbackRate' | 'loop'>, videoDuration: number): number {
  const trim = videoTrimRange(data, videoDuration);
  if (data.loop !== false) return Infinity;
  return trim.length / playbackRateOf(data);
}
