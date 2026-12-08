#!/usr/bin/env node
/**
 * Split a long export into segments, then join them without an A/V drift.
 *
 * A 1080p30 frame of this project takes ~2.9 s of the renderer's wall clock on
 * this host, so an entire song does not fit in one command window. The export is
 * split by time (`--from/--to`), each segment is rendered by the shipping
 * companion, the video packets are joined with the concat demuxer, and the audio
 * is the project's own mixdown encoded once — so the join cannot drift (an AAC
 * priming frame per boundary would).
 *
 *   node tools/cover-layout/masan-render.mjs --project p.ljoma.json --media m --out dir [--segment 60]
 */

import path from 'node:path';
import { writeFile, mkdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const readArg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};

const projectPath = path.resolve(readArg('project'));
const media = path.resolve(readArg('media'));
const outDir = path.resolve(readArg('out'));
const name = readArg('name', 'masan-bay-e2e-1080p');
const segment = Number(readArg('segment', '60'));
const ffmpeg = readArg('ffmpeg', '/workspace/.tools/ffmpeg/ffmpeg');
const ffprobe = readArg('ffprobe', '/workspace/.tools/ffmpeg/ffprobe');
const companion = path.join(process.cwd(), 'companion/dist/companion.mjs');

const project = JSON.parse((await import('node:fs')).readFileSync(projectPath, 'utf8'));
const track = project.tracks[0];
const duration = Number(track.duration ?? 0) || Number(
  JSON.parse(
    execFileSync(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', path.join(media, track.fileName)]).toString(),
  ).format.duration,
);

const work = path.join(outDir, '.segments');
await mkdir(work, { recursive: true });
const total = Math.max(1, Math.ceil(duration / segment));
const segments = [];
for (let index = 0; index < total; index += 1) {
  const from = index * segment;
  const to = Math.min(duration, from + segment);
  const file = path.join(work, `seg-${String(index).padStart(2, '0')}.mp4`);
  if (existsSync(file) && (await stat(file)).size > 0) {
    console.log(`segment ${index + 1}/${total}: ${from}s–${to.toFixed(1)}s (cached)`);
    segments.push(file);
    continue;
  }
  const started = Date.now();
  execFileSync(
    process.execPath,
    [
      companion,
      'render',
      '--project',
      projectPath,
      '--media',
      media,
      '--out',
      work,
      '--preset',
      'youtube-standard',
      '--width',
      '1920',
      '--height',
      '1080',
      '--fps',
      '30',
      '--quality',
      'high',
      '--name',
      path.basename(file, '.mp4'),
      '--from',
      String(from),
      '--to',
      String(to),
    ],
    { stdio: ['ignore', 'pipe', 'pipe'], timeout: 20 * 60 * 1000 },
  );
  if (!existsSync(file)) throw new Error(`segment ${index} did not produce ${file}`);
  segments.push(file);
  console.log(`segment ${index + 1}/${total}: ${from}s–${to.toFixed(1)}s → ${((Date.now() - started) / 1000).toFixed(0)}s`);
}

// ── the project's own mixdown, once ────────────────────────────────────────
const mix = path.join(work, 'mix.wav');
const mixStarted = Date.now();
execFileSync(process.execPath, [companion, 'mix', '--project', projectPath, '--media', media, '--out', mix], {
  stdio: ['ignore', 'pipe', 'pipe'],
  timeout: 10 * 60 * 1000,
});
console.log(`mix: ${((Date.now() - mixStarted) / 1000).toFixed(0)}s → ${path.relative(outDir, mix)}`);

// ── join the video packets, mux the one mix ────────────────────────────────
const list = path.join(work, 'video.txt');
await writeFile(list, segments.map((file) => `file '${file}'`).join('\n') + '\n');
const videoOnly = path.join(work, 'video-only.mp4');
execFileSync(ffmpeg, ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-an', '-c', 'copy', videoOnly]);
const final = path.join(outDir, `${name}.mp4`);
execFileSync(ffmpeg, [
  '-y', '-v', 'error',
  '-i', videoOnly,
  '-i', mix,
  '-map', '0:v:0', '-map', '1:a:0',
  '-c:v', 'copy',
  '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
  '-shortest',
  '-movflags', '+faststart',
  final,
]);
console.log(`joined → ${path.relative(outDir, final)}`);

const result = JSON.parse(execFileSync(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', final]).toString());
const video = result.streams.find((stream) => stream.codec_type === 'video');
const audio = result.streams.find((stream) => stream.codec_type === 'audio');
console.log(
  `verify: ${video.codec_name} ${video.width}x${video.height} ${video.r_frame_rate} · ${audio.codec_name} ${audio.sample_rate}Hz ${audio.channels}ch · ${Number(result.format.duration).toFixed(3)}s · ${(Number(result.format.size) / 1024 / 1024).toFixed(1)} MiB`,
);
