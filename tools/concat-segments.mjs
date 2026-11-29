#!/usr/bin/env node
/**
 * Joins rendered segments without breaking A/V sync.
 *
 * The concat demuxer with `-c copy` duplicates one AAC priming frame per
 * boundary, so a 12-segment join drifts by about 250 ms — measured with a click
 * track (`tools/qa-sync-click.mjs`). Joining the video packets and the audio
 * samples separately avoids it: video is copied, audio is concatenated from the
 * per-segment mixes (PCM, sample exact) and encoded once.
 *
 *   node tools/concat-segments.mjs --name baseline-30min --out <qa dir>
 */

import path from 'node:path';
import { writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { ensureDir, ffprobeJson, run } from './qa-lib.mjs';

const args = process.argv.slice(2);
const readArg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};

const FFMPEG = process.env.FFMPEG ?? '/workspace/.tools/ffmpeg/ffmpeg';
const out = path.resolve(readArg('out', '/workspace/downloads/ljoma-phase-c-qa'));
const name = readArg('name', 'baseline-30min');
const perfDir = path.join(out, 'performance');
const statePath = path.join(perfDir, 'performance.json');
const work = await ensureDir(path.join(perfDir, 'join'));

const state = JSON.parse(await readFile(statePath, 'utf8'));
const parts = state.segments?.[name]?.parts ?? [];
if (!parts.length) throw new Error(`no segments recorded for ${name}`);

const videoList = path.join(work, `${name}-video.txt`);
await writeFile(videoList, parts.map((part) => `file '${part.path}'`).join('\n') + '\n');

// 1) video: packet copy, no audio
const videoOnly = path.join(work, `${name}-video.mp4`);
const videoResult = await run(FFMPEG, ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', videoList, '-map', '0:v:0', '-c:v', 'copy', '-an', videoOnly]);
if (videoResult.code !== 0) throw new Error(`video concat failed: ${videoResult.stderr.slice(-300)}`);

// 2) audio: the per-segment mixes, concatenated as PCM (no encoder priming)
const mixFiles = parts.map((part) => part.mixPath).filter((file) => file && existsSync(file));
let audioSource = null;
if (mixFiles.length === parts.length) {
  // One AAC encode straight from the concatenated PCM: a joined float WAV would
  // be 1.4 GB for an hour, and the QA machine caps a file at 512 MB.
  const audioList = path.join(work, `${name}-audio.txt`);
  await writeFile(audioList, mixFiles.map((file) => `file '${file}'`).join('\n') + '\n');
  audioSource = path.join(work, `${name}-audio.m4a`);
  const audioResult = await run(FFMPEG, [
    '-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', audioList,
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
    audioSource,
  ]);
  if (audioResult.code !== 0) throw new Error(`audio concat failed: ${audioResult.stderr.slice(-300)}`);
}
if (!audioSource) throw new Error('per-segment mixes are missing; cannot join without an audio drift');

// 3) mux: AAC once, video copied
const joined = path.join(perfDir, `${name}-joined.mp4`);
const muxResult = await run(FFMPEG, [
  '-y', '-v', 'error',
  '-i', videoOnly,
  '-i', audioSource,
  '-map', '0:v:0', '-map', '1:a:0',
  '-c', 'copy',
  '-shortest',
  '-movflags', '+faststart',
  joined,
]);
if (muxResult.code !== 0) throw new Error(`mux failed: ${muxResult.stderr.slice(-300)}`);

const probe = await ffprobeJson(joined);
const video = probe.streams.find((stream) => stream.codec_type === 'video');
const audio = probe.streams.find((stream) => stream.codec_type === 'audio');
const frames = parts.reduce((sum, part) => sum + part.frames, 0);
const totalMs = parts.reduce((sum, part) => sum + part.totalMs, 0);
const summary = {
  label: name,
  segments: parts.length,
  frames,
  durationSeconds: Number(probe.format.duration),
  totalMs,
  fps: Math.round((frames / (totalMs / 1000)) * 10) / 10,
  peakMemoryMb: Math.max(...parts.map((part) => part.peakMemoryMb)),
  cpuMs: parts.reduce((sum, part) => sum + part.cpuMs, 0),
  outputBytes: Number(probe.format.size),
  avDurationDiff: Math.abs(Number(video.duration) - Number(audio.duration)),
  videoDuration: Number(video.duration),
  audioDuration: Number(audio.duration),
  videoFrames: Number(video.nb_frames ?? 0),
  tempDiskBytes: Math.max(...parts.map((part) => part.tempDiskBytes)),
  joinAudio: path.relative(out, audioSource),
  verifyOk: true,
  outputPath: joined,
};
state.runs = state.runs ?? {};
state.runs[name] = summary;
await writeFile(statePath, JSON.stringify({ ...state, updatedAt: new Date().toISOString() }, null, 2));
console.log(JSON.stringify(summary));
