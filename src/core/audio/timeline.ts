import { MIN_TRIM_SPAN, clipSpan, type TrackClip } from './types';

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

// ── snapping & clip edits (B-02) ──────────────────────────────────────────

export interface SnapResult {
  value: number;
  snapped: boolean;
  target: number | null;
}

/**
 * Snap candidates: the start, every clip boundary, every chapter marker and
 * whole seconds. Extra candidates (layer keyframes, playhead) are appended.
 */
export function snapTargets(timeline: Timeline, extras: number[] = [], step = 1): number[] {
  const targets = new Set<number>([0, timeline.total]);
  for (const clip of timeline.clips) {
    targets.add(round3(clip.start));
    targets.add(round3(clip.end));
  }
  for (const marker of timeline.markers) targets.add(round3(marker.time));
  if (step > 0) {
    const limit = Math.min(timeline.total + step, 3600);
    for (let t = 0; t <= limit; t += step) targets.add(round3(t));
  }
  for (const extra of extras) if (Number.isFinite(extra)) targets.add(round3(extra));
  return [...targets].sort((a, b) => a - b);
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Nearest snap target within `threshold` seconds, else the raw value. */
export function snapTime(value: number, targets: number[], threshold: number): SnapResult {
  let best: number | null = null;
  let bestDistance = Math.max(0, threshold);
  for (const target of targets) {
    const distance = Math.abs(target - value);
    if (distance <= bestDistance) {
      best = target;
      bestDistance = distance;
    }
  }
  if (best === null) return { value, snapped: false, target: null };
  return { value: best, snapped: true, target: best };
}

/**
 * Trim one edge of a clip by a pointer delta in seconds, clamped so the clip
 * keeps at least MIN_TRIM_SPAN and never leaves its source file.
 */
export function trimClip(track: TrackClip, edge: 'start' | 'end', deltaSeconds: number): { trimStart: number; trimEnd: number } {
  if (edge === 'start') {
    const next = Math.max(0, Math.min(track.trimStart + deltaSeconds, track.trimEnd - MIN_TRIM_SPAN));
    return { trimStart: next, trimEnd: track.trimEnd };
  }
  const next = Math.max(track.trimStart + MIN_TRIM_SPAN, Math.min(track.trimEnd + deltaSeconds, track.duration));
  return { trimStart: track.trimStart, trimEnd: next };
}

/** Index a clip should move to when dropped at a timeline second. */
export function dropIndexAt(timeline: Timeline, id: string, dropTime: number): number {
  const others = timeline.clips.filter((clip) => clip.id !== id);
  let index = 0;
  for (const clip of others) {
    if (dropTime >= clip.start + clip.span / 2) index += 1;
  }
  return Math.max(0, Math.min(others.length, index));
}
