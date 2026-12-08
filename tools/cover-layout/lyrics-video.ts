/**
 * Lyrics layouts — real playback clips.
 *
 * Four short MP4s, one per lyric presentation, rendered by the shipping
 * companion from the same project the E2E song uses. Each clip is a slice of the
 * song where the vocal starts and the lines change every few seconds, so the
 * transition (fade / scroll), the previous-next opacity, the wrapping of a long
 * line and the block's own box are all visible in motion.
 */

import { readFileSync } from 'node:fs';
import { parseProject } from '../../src/core/project/types';
import { applyCoverLyrics, applyCoverPreset, applyCoverState, readCoverState } from '../../src/core/cover/apply';
import { LYRICS_PRESENTATION_IDS, type LyricsPresentationId } from '../../src/core/cover/lyrics';

export interface LyricsClip {
  presentation: LyricsPresentationId;
  file: string;
}

export function clipProject(projectJson: string, presentation: LyricsPresentationId): string {
  const report = parseProject(projectJson);
  if (!report.project) throw new Error(`project rejected: ${report.error}`);
  const source = report.project;
  // The song's own look (blurred-cover backdrop, album-art frame, the three type
  // roles) lives in the project. Choosing a lyric layout re-flows the frame with
  // the preset's default cover, so the song's look is put back over it — the
  // lyrics keep the band the reflow gave them.
  const look = readCoverState(source);
  let project = applyCoverLyrics(source, { presentation, visible: true, followCover: true, restyle: true });
  project = applyCoverPreset(project, 'cover-left');
  project = applyCoverState(project, look, {});
  return JSON.stringify(project, null, 2);
}

export function readProject(path: string): string {
  return readFileSync(path, 'utf8');
}

export const CLIPS: LyricsClip[] = LYRICS_PRESENTATION_IDS.map((presentation) => ({
  presentation,
  file: `lyrics-${presentation}.mp4`,
}));
