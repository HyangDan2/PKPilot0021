import { clipSpan, type TrackClip } from './types';

/** A clip placed on the master timeline. */
export interface TimelineClip extends TrackClip {
  index: number;
  /** Timeline seconds. */
  start: number;
  end: number;
  span: number;
  xfadeIn: number;
  xfadeOut: number;
}

export interface TimelineMarker {
  time: number;
  label: string;
  trackId: string;
  index: number;
}

export interface Timeline {
  clips: TimelineClip[];
  total: number;
  markers: TimelineMarker[];
}

/**
 * Lays the playlist end to end. A clip's `crossfade` is the overlap with the
 * clip before it; the overlap is clamped so neither side loses more than half
 * of its trimmed length, which keeps every transition audible.
 */
export function buildTimeline(tracks: TrackClip[]): Timeline {
  const clips: TimelineClip[] = [];
  let cursor = 0;

  tracks.forEach((track, index) => {
    const span = clipSpan(track);
    const incoming = index === 0 ? 0 : Math.min(track.crossfade, span / 2);
    const start = index === 0 ? 0 : cursor - incoming;
    const end = start + span;
    clips.push({
      ...track,
      index,
      start,
      end,
      span,
      xfadeIn: index === 0 ? 0 : incoming,
      xfadeOut: 0,
    });
    cursor = end;
  });

  // The outgoing side of each overlap is the next clip's incoming crossfade.
  for (let i = 0; i < clips.length - 1; i += 1) {
    clips[i].xfadeOut = clips[i + 1].xfadeIn;
  }

  const total = clips.length ? clips[clips.length - 1].end : 0;
  const markers: TimelineMarker[] = clips.map((clip) => ({
    time: clip.start,
    label: clip.title || clip.fileName,
    trackId: clip.id,
    index: clip.index,
  }));

  return { clips, total, markers };
}

/** The clip that owns a moment (later clip wins inside a crossfade). */
export function clipAt(timeline: Timeline, time: number): TimelineClip | null {
  if (!timeline.clips.length) return null;
  let found: TimelineClip | null = null;
  for (const clip of timeline.clips) {
    if (time >= clip.start - 0.0005 && time < clip.end) {
      if (!found || clip.start >= found.start) found = clip;
    }
  }
  if (found) return found;
  if (time < 0) return timeline.clips[0];
  return timeline.clips[timeline.clips.length - 1];
}

/** Position inside the source file for a timeline moment. */
export function sourceTimeAt(clip: TimelineClip, time: number): number {
  return Math.min(clip.trimEnd, Math.max(clip.trimStart, clip.trimStart + (time - clip.start)));
}

/** `mm:ss` (or `h:mm:ss` past an hour), frame-free. */
export function formatTime(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const total = Math.floor(safe + 1e-6);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${String(s).padStart(2, '0')}` : `${mm}:${String(s).padStart(2, '0')}`;
}

/** `mm:ss.mmm` (or `h:mm:ss.mmm`), for the transport readout. */
export function formatTimecode(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const base = formatTime(safe);
  const ms = Math.floor((safe % 1) * 1000);
  return `${base}.${String(ms).padStart(3, '0')}`;
}

/** `00:00 Title` chapter line for YouTube descriptions (WO-11 shape). */
export function chapterLine(time: number, label: string): string {
  const total = Math.max(0, Math.floor(time + 1e-6));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const stamp =
    h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${stamp} ${label}`;
}

export function chapters(timeline: Timeline): string {
  return timeline.markers.map((marker) => chapterLine(marker.time, marker.label)).join('\n');
}
