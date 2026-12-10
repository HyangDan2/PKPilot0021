/**
 * YouTube export package (C-07).
 *
 * `playlist.mp4` + `thumbnail.jpg` + `description.txt` + `chapters.txt` +
 * `project.json`, in the folder the user picked. No upload, no account, no
 * network: the package is what a person hands to YouTube themselves.
 */

import { copyFile, link, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Timeline } from '../../src/core/audio/timeline';
import { chapterLine } from '../../src/core/audio/timeline';
import { serializeProject, type ProjectState } from '../../src/core/project/types';
import { clipSpan, type TrackClip } from '../../src/core/audio/types';
import type { ExportSettings } from './render';

export interface ChapterEntry {
  time: number;
  label: string;
  clipId: string;
}

export interface ChapterReport {
  entries: ChapterEntry[];
  lines: string[];
  warnings: string[];
}

/**
 * Chapter list from the timeline.
 *
 * Policy (documented because it is a decision, not an accident):
 *  - a chapter starts when the incoming clip starts, i.e. at the beginning of
 *    the crossfade overlap, because that is the first moment the new song is
 *    audible in the mix;
 *  - trim is already folded into that start, and the track's trim offset is
 *    reported in the description instead of being added to the stamp;
 *  - the first chapter is forced to 00:00, timestamps are strictly increasing,
 *    and entries that would repeat a second are merged (YouTube rejects a list
 *    whose stamps are not ascending).
 */
export function buildChapters(timeline: Timeline): ChapterReport {
  const entries: ChapterEntry[] = [];
  const warnings: string[] = [];
  const seen = new Set<number>();
  for (const marker of timeline.markers) {
    const seconds = Math.max(0, Math.floor(marker.time + 1e-6));
    if (entries.length === 0) {
      entries.push({ time: 0, label: cleanLabel(marker.label, marker.index), clipId: marker.trackId });
      seen.add(0);
      continue;
    }
    if (seen.has(seconds)) {
      warnings.push(`chapter at ${seconds}s merged: two tracks start in the same second`);
      continue;
    }
    entries.push({ time: seconds, label: cleanLabel(marker.label, marker.index), clipId: marker.trackId });
    seen.add(seconds);
  }
  for (let i = 1; i < entries.length; i += 1) {
    if (entries[i].time <= entries[i - 1].time) {
      entries[i].time = entries[i - 1].time + 1;
      warnings.push('a chapter stamp was moved forward to stay ascending');
    }
  }
  return { entries, lines: entries.map((entry) => chapterLine(entry.time, entry.label)), warnings };
}

function cleanLabel(label: string, index: number): string {
  const text = (label || '').replace(/\s+/g, ' ').trim();
  return text || `Track ${index + 1}`;
}

export interface PackageInput {
  outputDirectory: string;
  fileName: string;
  videoPath: string;
  project: ProjectState;
  timeline: Timeline;
  settings: ExportSettings;
  thumbnail: Buffer | null;
  duration: number;
}

export interface PackageResult {
  directory: string;
  files: string[];
  chapters: string[];
  descriptionPreview: string;
  warnings: string[];
}

export async function writePackage(input: PackageInput): Promise<PackageResult> {
  const dir = input.outputDirectory;
  const files: string[] = [];
  const warnings: string[] = [];
  await mkdir(dir, { recursive: true });

  // playlist.mp4 — the same bytes as the export, linked when the filesystem
  // allows it so a 4K render is not stored twice.
  const playlistPath = join(dir, 'playlist.mp4');
  if (input.videoPath !== playlistPath) {
    try {
      if (existsSync(playlistPath)) await copyFile(input.videoPath, playlistPath);
      else await link(input.videoPath, playlistPath);
    } catch {
      await copyFile(input.videoPath, playlistPath);
    }
    files.push(playlistPath);
  }

  if (input.thumbnail) {
    const thumbPath = join(dir, 'thumbnail.jpg');
    await writeFile(thumbPath, input.thumbnail);
    files.push(thumbPath);
  } else {
    warnings.push('thumbnail could not be rendered');
  }

  const chapters = buildChapters(input.timeline);
  warnings.push(...chapters.warnings);
  const chaptersPath = join(dir, 'chapters.txt');
  await writeFile(chaptersPath, `${chapters.lines.join('\n')}\n`, 'utf8');
  files.push(chaptersPath);

  const description = buildDescription(input, chapters);
  const descriptionPath = join(dir, 'description.txt');
  await writeFile(descriptionPath, description, 'utf8');
  files.push(descriptionPath);

  const projectPath = join(dir, 'project.json');
  await writeFile(projectPath, serializeProject(input.project), 'utf8');
  files.push(projectPath);

  return {
    directory: dir,
    files,
    chapters: chapters.lines,
    descriptionPreview: description.slice(0, 600),
    warnings,
  };
}

/** Plain text a person can paste into YouTube without editing. */
export function buildDescription(input: PackageInput, chapters: ChapterReport): string {
  const title = input.project.name.trim() || input.fileName;
  const trackLines = input.timeline.clips.map((clip, index) => {
    const label = `${String(index + 1).padStart(2, '0')}. ${clip.title || clip.fileName}${clip.artist ? ` — ${clip.artist}` : ''}`;
    const trimmed = clip.trimStart > 0 || clip.trimEnd < clip.duration;
    const span = clipSpan(clip as TrackClip);
    return trimmed ? `${label} (${formatClock(clip.trimStart)}–${formatClock(clip.trimEnd)}, ${formatClock(span)})` : label;
  });
  const blocks: string[] = [];
  blocks.push(title);
  blocks.push('');
  if (input.settings.description.trim()) {
    blocks.push(input.settings.description.trim());
    blocks.push('');
  }
  blocks.push('TRACKS');
  blocks.push(...(trackLines.length ? trackLines : ['(no tracks)']));
  blocks.push('');
  blocks.push('CHAPTERS');
  blocks.push(...(chapters.lines.length ? chapters.lines : ['00:00 ' + title]));
  blocks.push('');
  blocks.push(`Length ${formatClock(input.duration)} · ${input.settings.width}×${input.settings.height} · ${input.settings.fps} fps`);
  blocks.push('');
  blocks.push('CREDITS');
  blocks.push(input.settings.copyright.trim() || 'Visuals generated with SONALUX (HD2Lab). All music rights belong to their respective owners.');
  blocks.push('');
  blocks.push('Rendered locally with SONALUX — the audio comes from the project\'s own source files, untouched.');
  return `${blocks.join('\n')}\n`;
}

function formatClock(seconds: number): string {
  const safe = Math.max(0, seconds);
  const total = Math.floor(safe);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
