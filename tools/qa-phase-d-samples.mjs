#!/usr/bin/env node
/**
 * Phase D — D-03 sample films.
 *
 * Three real 1080p MP4s, one per mood the brief names: NÓTT (lo-fi piano),
 * NEON (city-pop-ish electronic) and DRAUMR (ambient). Each uses a licensed
 * track from `assets/media`, the template of the same name, a real painting or
 * a real night-sky timelapse behind it, and the YouTube package.
 *
 *   node tools/qa-phase-d-samples.mjs --sample nott|neon|draumar|all
 *
 * Runs one render per process so a 5-minute container limit never truncates it.
 */

import path from 'node:path';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { exists, ffprobeJson } from './qa-lib.mjs';

const root = path.resolve(new URL('..', import.meta.url).pathname);
const readArg = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`);
  if (index >= 0 && process.argv[index + 1]) return process.argv[index + 1];
  const inline = process.argv.find((entry) => entry.startsWith(`--${name}=`));
  return inline ? inline.slice(name.length + 3) : fallback;
};
const OUT = readArg('out', '/workspace/downloads/ljoma-phase-d-qa');
const MEDIA = path.join(OUT, 'assets', 'media');
const dir = path.join(OUT, 'samples');
await mkdir(dir, { recursive: true });

const dataUrl = async (file, mime) => `data:${mime};base64,${(await readFile(file)).toString('base64')}`;

const SAMPLES = {
  nott: {
    template: 'nott',
    lead: 'kimiko-ishizaka-goldberg-aria.mp3',
    from: 0,
    to: 46,
    title: 'NÓTT · Lo-Fi Piano',
    name: 'ljoma-sample-nott-lofi',
    background: 'gradient',
    description: 'NÓTT — lo-fi piano. Bach/Goldberg Aria performed by Kimiko Ishizaka (CC0, Open Goldberg Project).',
  },
  neon: {
    template: 'neon',
    lead: 'uniform-motion-citizen-grave.mp3',
    from: 34,
    to: 78,
    title: 'NEON · City Pop Drive',
    name: 'ljoma-sample-neon-citypop',
    background: 'gradient',
    description: 'NEON — city pop drive. "Citizen Grave" by Uniform Motion, The Droplift Project (public domain). Album art from the file; NEON template scene.',
  },
  draumar: {
    template: 'draumar',
    lead: 'lee-rosevere-red-danube.mp3',
    from: 6,
    to: 54,
    title: 'DRAUMR · Ambient',
    name: 'ljoma-sample-draumar-ambient',
    background: 'image',
    description: 'DRAUMR — ambient. "Red Danube" by Lee Rosevere (CC0). Background: Vincent van Gogh, The Starry Night (public domain).',
  },
};

const which = readArg('sample', 'all');
const names = which === 'all' ? Object.keys(SAMPLES) : which.split(',');

for (const key of names) {
  const sample = SAMPLES[key];
  if (!sample) throw new Error(`unknown sample ${key}`);
  const projectPath = path.join(dir, `${key}.ljoma.json`);
  const templateProject = JSON.parse(await readFile(path.join(OUT, 'templates', `${sample.template}.ljoma.json`), 'utf8'));
  const lead = templateProject.tracks.find((track) => track.fileName === sample.lead);
  if (!lead) throw new Error(`${sample.lead} is not in the ${sample.template} project`);

  const tracks = [{ ...lead, trimStart: sample.from, trimEnd: Math.min(lead.duration, sample.to), fadeIn: 1.2, fadeOut: 2.4, crossfade: 0, volume: 1 }];
  const layers = templateProject.layers.map((layer) => {
    if (layer.type !== 'background-image') return layer;
    if (sample.background === 'gradient') return { ...layer, data: { ...layer.data, kind: 'gradient', imageUrl: undefined } };
    if (sample.background === 'video') return { ...layer, visible: false };
    return layer; // 'image' keeps the painting the template project already carries
  });
  if (sample.background === 'video') {
    // A real night-skyline timelapse (Wikimedia Commons, CC0) behind the scene.
    const clipPath = path.join(OUT, 'assets', 'video', 'lujiazui-night-timelapse.webm');
    layers.push({
      id: 'layer-background-video',
      type: 'background-video',
      name: '배경 영상',
      z: 1,
      start: 0,
      end: 0,
      visible: true,
      locked: false,
      blend: 'normal',
      transform: { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 1 },
      data: {
        videoUrl: await dataUrl(clipPath, 'video/webm'),
        fileName: 'lujiazui-night-timelapse.webm',
        fit: 'cover',
        blur: 0,
        dim: 0.5,
        muted: true,
        loop: true,
        syncOffset: 0,
      },
    });
  }
  const project = {
    ...templateProject,
    id: `ljoma-sample-${key}`,
    name: sample.title,
    tracks,
    layers,
  };
  await writeFile(projectPath, JSON.stringify(project));

  const outputDir = path.join(dir, key);
  await mkdir(outputDir, { recursive: true });
  const args = [
    'companion/dist/companion.mjs',
    'render',
    '--project', projectPath,
    '--media', MEDIA,
    '--out', outputDir,
    '--name', sample.name,
    '--preset', 'youtube-standard',
    '--width', '1920',
    '--height', '1080',
    '--fps', '30',
    '--quality', 'standard',
    '--encoder', 'auto',
    '--package',
    '--thumbnail', String(Math.round((sample.from + sample.to) / 2)),
    '--description', sample.description,
    '--copyright', 'Music and artwork as credited; rendered with LJÓMA (HD2Lab).',
  ];
  const started = Date.now();
  const run = await new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      cwd: root,
      env: { ...process.env, FFMPEG: process.env.FFMPEG ?? '/workspace/.tools/ffmpeg/ffmpeg', FFPROBE: process.env.FFPROBE ?? '/workspace/.tools/ffmpeg/ffprobe' },
    });
    let out = '';
    let log = '';
    child.stdout.on('data', (chunk) => (out += chunk.toString()));
    child.stderr.on('data', (chunk) => (log += chunk.toString()));
    child.on('close', (code, signal) => resolve({ code, signal, out, log }));
  });
  if (run.code !== 0) {
    console.log(`FAIL  ${key}: render failed (${run.code ?? run.signal})\n${(run.log + run.out).slice(-1200)}`);
    process.exitCode = 1;
    continue;
  }
  const json = JSON.parse(run.out);
  const mp4 = path.join(outputDir, `${sample.name}.mp4`);
  const probe = exists(mp4) ? await ffprobeJson(mp4) : null;
  const video = probe?.streams.find((stream) => stream.codec_type === 'video');
  const audio = probe?.streams.find((stream) => stream.codec_type === 'audio');
  const seconds = Number(probe?.format?.duration ?? 0);
  const avDiff = Math.abs(Number(video?.duration ?? seconds) - Number(audio?.duration ?? seconds));
  console.log(
      `PASS  ${key}: ${video?.width}x${video?.height} ${video?.codec_name} ${video?.pix_fmt} · ${audio?.codec_name} ${audio?.sample_rate}Hz ${audio?.channels}ch · ${seconds.toFixed(2)}s · ${json.frames} frames · A/V ${avDiff.toFixed(3)}s · ${(json.totalMs / 1000).toFixed(1)}s render · peak ${json.peakMemoryMb}MB`,
  );
  const files = (await readdir(outputDir)).sort();
  const summary = {
    key,
    template: sample.template,
    title: sample.title,
    mp4,
    frames: json.frames,
    durationSeconds: seconds,
    video: { codec: video?.codec_name, width: video?.width, height: video?.height, fps: video?.r_frame_rate, pixFmt: video?.pix_fmt, bitrate: video?.bit_rate },
    audio: { codec: audio?.codec_name, sampleRate: audio?.sample_rate, channels: audio?.channels, bitrate: audio?.bit_rate },
    avDurationDiffSeconds: Number(avDiff.toFixed(3)),
    encoder: json.encoder,
    renderSeconds: Number((json.totalMs / 1000).toFixed(1)),
    peakMemoryMb: json.peakMemoryMb,
    files,
    faststart: json.verify?.faststart,
    warnings: json.warnings,
  };
  await writeFile(path.join(dir, `${key}.probe.json`), JSON.stringify({ summary, probe }, null, 2));
  const manifestPath = path.join(dir, 'samples.json');
  const manifest = exists(manifestPath) ? JSON.parse(await readFile(manifestPath, 'utf8')) : {};
  manifest[key] = summary;
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
}
