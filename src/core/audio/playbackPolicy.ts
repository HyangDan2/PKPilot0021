/**
 * What "the video ended" means, per consumer (FIX-05).
 *
 * The editor's transport and the file render are two different promises:
 *
 *  - Preview — the person is at the desk and wants to hear the playlist again.
 *    When the last sample ends the transport returns to 00:00 and stops, and
 *    the scene stays on screen exactly as it was at the start (no blackout).
 *  - Export — the file must contain the music, not a rewind. Frames are drawn
 *    for [0, duration); the *last* frame is held for the final frame interval
 *    and writing stops. Nothing is ever re-rendered from 00:00.
 *
 * Keeping this decision in one place keeps the two paths from borrowing each
 * other's rule by accident.
 */

export type PlaybackEndMode = 'rewind' | 'hold';

/** The preview transport always rewinds to the beginning and stops. */
export const PREVIEW_END_MODE: PlaybackEndMode = 'rewind';

/** A render never rewinds; it ends after the last frame. */
export const EXPORT_END_MODE: PlaybackEndMode = 'hold';

export interface EndOutcome {
  /** Where the playhead sits after the last sample. */
  playhead: number;
  /** 'ended' keeps the playhead at the end; 'rewind' puts it back at 0. */
  state: 'ended' | 'rewound';
}

export function afterPlaybackEnd(mode: PlaybackEndMode, duration: number): EndOutcome {
  if (mode === 'rewind') return { playhead: 0, state: 'rewound' };
  return { playhead: Math.max(0, duration), state: 'ended' };
}

/**
 * Frame times an offline render walks through: frame `k` is drawn at
 * `k / fps`, and the sequence stops before `duration` so the final visible
 * frame is the last real one (`duration - 1/fps`) instead of a rewind or an
 * empty frame past the end.
 */
export function exportFrameTimes(duration: number, fps: number): number[] {
  const rate = Number.isFinite(fps) && fps > 0 ? fps : 30;
  const total = Number.isFinite(duration) && duration > 0 ? duration : 0;
  if (total <= 0) return [0];
  const frames = Math.max(1, Math.ceil(total * rate - 1e-6));
  const times: number[] = [];
  for (let index = 0; index < frames; index += 1) times.push(index / rate);
  return times;
}
