/**
 * Text tokens (`{{title}}`, `{{artist}}` …) resolved per moment (Phase B moved
 * this out of the Studio controller so the offline renderer resolves exactly
 * the same strings as the preview).
 */

import { clipAt, type Timeline } from '../audio/timeline';
import type { ProjectState } from '../project/types';
import { formatClock } from '../../upstream/sona/LrcParser';

/**
 * A file name as a person would read it: no extension, no separators, no
 * shouting (D-03). `lee-rosevere-the-devil-is-a-captcha.ogg` becomes
 * `Lee Rosevere The Devil Is A Captcha` only when nothing better exists; tags
 * always win.
 */
export function readableTitle(title: string | null | undefined, fileName: string | null | undefined, fallback: string): string {
  const name = (fileName ?? '').replace(/\.[a-z0-9]{1,5}$/i, '');
  const tagged = (title ?? '').trim();
  // Readers that have no title tag fall back to the file's own base name, so a
  // title equal to it is not a real title — humanise it instead.
  const isFileName = tagged.toLowerCase() === name.toLowerCase();
  if (tagged && !isFileName) return tagged;
  const cleaned = name.replace(/[_]+/g, ' ').replace(/\s*-\s*|(?<=\w)-(?=\w)/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned || fallback;
}

export function tokensAt(
  project: Pick<ProjectState, 'name'>,
  timeline: Timeline,
  time: number,
): Record<string, string> {
  const clip = clipAt(timeline, time);
  const index = clip ? clip.index : 0;
  return {
    title: clip ? readableTitle(clip.title, clip.fileName, project.name) : project.name,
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
