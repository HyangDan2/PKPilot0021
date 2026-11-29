/**
 * LRC synchronisation (B-04).
 *
 * `LyricsView` is what the renderer needs at one moment: the visible lines, the
 * active index, how far through the active line we are, and the timing of the
 * line changes used for crossfade/scroll. Pure over (lines, position).
 */

import type { LrcLine } from '../../upstream/sona/LrcParser';

export interface LyricsView {
  lines: string[];
  /** Start time of each line, seconds in the source track. */
  times: number[];
  /** Highlighted line; -1 before the first line. */
  active: number;
  /** 0…1 through the active line (0 when time is before the first line). */
  progress: number;
  /** Seconds until the next line, null after the last. */
  remaining: number | null;
}

export function lyricsView(lines: LrcLine[], position: number): LyricsView {
  if (!lines.length) return { lines: [], times: [], active: -1, progress: 0, remaining: null };
  let active = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].time <= position + 0.001) active = i;
    else break;
  }
  const start = active >= 0 ? lines[active].time : 0;
  const next = active + 1 < lines.length ? lines[active + 1].time : null;
  const span = next === null ? 0 : Math.max(0, next - start);
  const progress = active < 0 ? 0 : span > 0 ? Math.min(1, Math.max(0, (position - start) / span)) : 1;
  return {
    lines: lines.map((line) => line.text),
    times: lines.map((line) => line.time),
    active,
    progress,
    remaining: next === null || active < 0 ? null : Math.max(0, next - position),
  };
}

/**
 * Opacity of a lyric line at a moment. The active line is 1; neighbours fade
 * from `contextOpacity`. During a line change `progress` crossfades the two.
 */
export function lineOpacity(
  index: number,
  view: LyricsView,
  contextOpacity = 0.72,
  crossfade = 0.35,
): number {
  if (view.active < 0) return index === 0 ? 1 : contextOpacity;
  if (index === view.active) return 1;
  const distance = Math.abs(index - view.active);
  if (distance > 1) return 0;
  // Near the end of a line, the next line brightens as the current one dims.
  const remaining = view.remaining;
  if (remaining !== null && remaining <= crossfade && index === view.active + 1) {
    const ratio = 1 - Math.min(1, remaining / Math.max(0.001, crossfade));
    return contextOpacity + (1 - contextOpacity) * ratio;
  }
  return contextOpacity;
}
