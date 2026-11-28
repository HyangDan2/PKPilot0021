/** One song in the video's playlist, with the edits that belong to the project. */

export interface TrackClip {
  id: string;
  fileName: string;
  title: string;
  artist: string;
  album: string;
  trackNo: number | null;
  year: string | null;
  codec: string;
  container: string;
  /** Source duration in seconds. */
  duration: number;
  sampleRate: number | null;
  channels: number | null;
  bitrate: number | null;
  /** Trim inside the source, in seconds. The source file itself is never touched. */
  trimStart: number;
  trimEnd: number;
  /** Linear gain, 0…2. */
  volume: number;
  fadeIn: number;
  fadeOut: number;
  /** Seconds overlapped with the previous clip. */
  crossfade: number;
  /** Raw LRC text when a matching .lrc was imported. */
  lyrics: string | null;
  /** True after a reload when the audio file has not been relinked yet. */
  missing: boolean;
}

export interface TrackPeaks {
  peaks: Float32Array;
}

export const MIN_TRIM_SPAN = 0.2;

export function cleanTrim(patch: Partial<TrackClip>, clip: TrackClip): Pick<TrackClip, 'trimStart' | 'trimEnd'> {
  const start = Math.max(0, Math.min(patch.trimStart ?? clip.trimStart, clip.duration - MIN_TRIM_SPAN));
  const end = Math.max(start + MIN_TRIM_SPAN, Math.min(patch.trimEnd ?? clip.trimEnd, clip.duration));
  return { trimStart: start, trimEnd: end };
}

export function clipSpan(clip: Pick<TrackClip, 'trimStart' | 'trimEnd'>): number {
  return Math.max(MIN_TRIM_SPAN, clip.trimEnd - clip.trimStart);
}

export function clampClipNumbers(clip: TrackClip): TrackClip {
  return {
    ...clip,
    volume: Math.min(2, Math.max(0, clip.volume)),
    fadeIn: Math.max(0, Math.min(clip.fadeIn, clipSpan(clip))),
    fadeOut: Math.max(0, Math.min(clip.fadeOut, clipSpan(clip))),
    crossfade: Math.max(0, clip.crossfade),
  };
}
