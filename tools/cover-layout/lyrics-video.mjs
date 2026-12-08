#!/usr/bin/env node
/**
 * Lyrics layouts — real playback clips (4 MP4s).
 *
 *   node tools/cover-layout/lyrics-video.mjs [--out /workspace/downloads/ljoma-cover-lyrics]
 *
 * Uses the E2E song (its LRC is dense from 0:15) and renders a 30-second slice
 * per lyric presentation through the companion — the same frames the preview
 * draws, encoded to H.264/AAC. Outputs land in `<out>/01-video/`.
 */

import path from 'node:path';
import { writeFile, mkdir } from 'node:fs/promises';
import { existsSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const args = process.argv.slice(2);
const readArg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};

const root = process.cwd();
const out = path.resolve(readArg('out', '/workspace/downloads/ljoma-cover-lyrics'));
const dir = path.join(out, '01-video');
await mkdir(dir, { recursive: true });
const sourceProject = readArg('project', '/workspace/downloads/ljoma-masan-e2e/masan-bay.ljoma.json');
const media = readArg('media', '/workspace/downloads/ljoma-masan-e2e/assets/media');
const from = Number(readArg('from', '15'));
const to = Number(readArg('to', '45'));
const only = readArg('only');
const ffprobe = readArg('ffprobe', '/workspace/.tools/ffmpeg/ffprobe');

const bundleDir = path.join(root, '.qa-cache');
await mkdir(bundleDir, { recursive: true });
const bundle = path.join(bundleDir, 'lyrics-video.mjs');
await build({
  entryPoints: [path.join(root, 'tools/cover-layout/lyrics-video.ts')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  outfile: bundle,
  external: ['skia-canvas'],
  logLevel: 'warning',
});
const module = await import(pathToFileURL(bundle).href);
const projectText = module.readProject(sourceProject);
const clips = module.CLIPS.filter((clip) => !only || only.split(',').includes(clip.presentation));

for (const clip of clips) {
  const projectFile = path.join(dir, `project-${clip.presentation}.ljoma.json`);
  await writeFile(projectFile, module.clipProject(projectText, clip.presentation));
  const file = path.join(dir, clip.file);
  if (existsSync(file) && statSync(file).size > 0) {
    console.log(`${clip.presentation}: cached`);
    continue;
  }
  const started = Date.now();
  execFileSync(
    process.execPath,
    [
      'companion/dist/companion.mjs',
      'render',
      '--project',
      projectFile,
      '--media',
      media,
      '--out',
      dir,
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
      path.basename(clip.file, '.mp4'),
      '--from',
      String(from),
      '--to',
      String(to),
    ],
    { stdio: ['ignore', 'pipe', 'pipe'], timeout: 20 * 60 * 1000 },
  );
  const info = JSON.parse(execFileSync(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]).toString());
  const video = info.streams.find((stream) => stream.codec_type === 'video');
  const audio = info.streams.find((stream) => stream.codec_type === 'audio');
  console.log(
    `${clip.presentation}: ${((Date.now() - started) / 1000).toFixed(0)}s → ${clip.file} · ${video.codec_name} ${video.width}x${video.height} ${video.r_frame_rate} · ${audio?.codec_name ?? 'no audio'} · ${Number(info.format.duration).toFixed(2)}s`,
  );
}
