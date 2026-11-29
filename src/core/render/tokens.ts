/**
 * Text tokens (`{{title}}`, `{{artist}}` …) resolved per moment (Phase B moved
 * this out of the Studio controller so the offline renderer resolves exactly
 * the same strings as the preview).
 */

import { clipAt, type Timeline } from '../audio/timeline';
import type { ProjectState } from '../project/types';
import { formatClock } from '../../upstream/sona/LrcParser';

export function tokensAt(
  project: Pick<ProjectState, 'name'>,
  timeline: Timeline,
  time: number,
): Record<string, string> {
  const clip = clipAt(timeline, time);
  const index = clip ? clip.index : 0;
  return {
    title: clip?.title ?? project.name,
    artist: clip?.artist ?? '',
    album: clip?.album ?? '',
    index: String(index + 1),
    total: String(timeline.clips.length),
    count: String(timeline.clips.length),
    playlist: project.name,
    time: formatClock(time),
    duration: formatClock(timeline.total),
    codec: clip?.codec?.toUpperCase() ?? '',
    year: clip?.year ?? '',
  };
}

/** Token names the renderer understands; used by the docs and the tests. */
export const TOKEN_KEYS = [
  'title',
  'artist',
  'album',
  'index',
  'total',
  'count',
  'playlist',
  'time',
  'duration',
  'codec',
  'year',
] as const;
