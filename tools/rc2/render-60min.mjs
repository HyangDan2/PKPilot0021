#!/usr/bin/env node
/**
 * RC2 — single continuous 60-minute render (deliverable 5 + 6).
 *
 * Builds a long project from real audio (no synthetic tone), then renders the
 * whole thing in ONE companion process and samples that process tree while it
 * runs: peak resident memory, average CPU, how many FFmpeg children exist at
 * once (one encoder, plus one video decoder when a background video is used).
 *
 *   node tools/rc2/render-60min.mjs --minutes 60 --out ./rc2-60min
 *   node tools/rc2/render-60min.mjs --minutes 1 --width 960 --height 540   # smoke
 *
 * The QA host in this container cannot run the full hour (the process budget is
 * five minutes), so a full run is the release gate's job on the target machine.
 * Everything else — project construction, the single-process render, sampling,
 * verification and the JSON report — is the same at 1 minute and at 60.
 */

import path from 'node:path';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { startSampler, probeGpu } from './sampler.mjs';

const args = process.argv.slice(2);
const readArg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const flag = (name) => args.includes(`--${name}`);

const ROOT = path.resolve(new URL('../..', import.meta.url).pathname);
const MINUTES = Number(readArg('minutes', '60'));
const WIDTH = Number(readArg('width', '1920'));
const HEIGHT = Number(readArg('height', '1080'));
const FPS = Number(readArg('fps', '30'));
const QUALITY = readArg('quality', 'standard');
const OUT = path.resolve(readArg('out', '/workspace/downloads/ljoma-rc2-qa/continuous-run'));
const MEDIA = path.resolve(readArg('media', '/workspace/downloads/ljoma-rc2-qa/test-project/media'));
const BACKGROUND = readArg('background', 'video'); // video | image | none
const INTERVAL = Number(readArg('interval', '5')) * 1000;

const AUDIO_FILES = [
  { file: 'kimiko-ishizaka-goldberg-aria.mp3', title: 'Goldberg Aria', duration: 280.232 },
  { file: 'lee-rosevere-red-danube.mp3', title: 'Red Danube', duration: 240.0 },
  { file: 'uniform-motion-citizen-grave.mp3', title: 'Citizen Grave', duration: 210.0 },
  { file: 'daniel-veesey-pathetique-adagio.ogg', title: 'Pathétique Adagio', duration: 300.0 },
];

function buildProject(targetSeconds) {
  const tracks = [];
  let elapsed = 0;
  let index = 0;
  while (elapsed < targetSeconds) {
    const source = AUDIO_FILES[index % AUDIO_FILES.length];
    const remaining = targetSeconds - elapsed;
    const trimEnd = Math.min(source.duration - 1, remaining);
    tracks.push({
      id: `trk-long-${index + 1}`,
      fileName: source.file,
      title: source.title,
      duration: source.duration,
      trimStart: 0,
      trimEnd,
      volume: 1,
      fadeIn: 0,
      fadeOut: index === 0 ? 0 : 0,
      crossfade: 0,
      lyrics: null,
    });
    elapsed += trimEnd;
    index += 1;
  }
  const video = BACKGROUND === 'video'
    ? {
        id: 'layer-background-video',
        name: '배경 영상',
        type: 'background-video',
        visible: true,
        locked: false,
        z: 1,
        start: 0,
        end: 0,
        blend: 'normal',
        transform: { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 1 },
        data: {
          videoUrl: 'lujiazui-night-720p.mp4',
          fileName: 'lujiazui-night-720p.mp4',
          fit: 'cover',
          blur: 0,
          dim: 0.2,
          muted: true,
          loop: true,
          syncOffset: 0,
          trimStart: 0,
          trimEnd: 0,
          playbackRate: 1,
        },
      }
    : null;
  const background = {
    id: 'layer-background',
    name: '배경',
    type: 'background-image',
    visible: BACKGROUND !== 'video',
    locked: false,
    z: 0,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 1 },
    data: { kind: 'gradient', gradient: { from: '#151a3a', to: '#05060d', angle: 140 }, imageUrl: null, fit: 'cover', blur: 0, dim: 0.12 },
  };
  const visualizer = {
    id: 'layer-visualizer',
    name: '비주얼라이저',
    type: 'visualizer',
    visible: true,
    locked: false,
    z: 40,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: { x: 0.5, y: 0.8, w: 0.62, h: 0.14, rotation: 0, opacity: 1 },
    data: { preset: 'linear' },
  };
  const text = {
    id: 'layer-text',
    name: '텍스트',
    type: 'text',
    visible: true,
    locked: false,
    z: 50,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: { x: 0.5, y: 0.62, w: 0.6, h: 0.1, rotation: 0, opacity: 1 },
    data: { size: 64, content: '{{title}}' },
  };
  const now = Date.now();
  return {
    schemaVersion: 3,
    id: `rc2-60min-${MINUTES}`,
    name: `RC2 ${MINUTES}-minute continuous render`,
    aspect: '16:9',
    fps: FPS,
    normalize: false,
    tracks,
    layers: [background, ...(video ? [video] : []), visualizer, text],
    effects: undefined,
    templateId: null,
    createdAt: now,
    updatedAt: now,
  };
}

const seconds = Math.max(1, Math.round(MINUTES * 60));
const project = buildProject(seconds);
await mkdir(OUT, { recursive: true });
const projectPath = path.join(OUT, `rc2-${MINUTES}min.ljoma.json`);
await writeFile(projectPath, JSON.stringify(project, null, 1));
const timelineSeconds = project.tracks.reduce((sum, track) => sum + (track.trimEnd - track.trimStart), 0);
console.log(`project: ${project.tracks.length} tracks · ${(timelineSeconds / 60).toFixed(2)} min · background ${BACKGROUND}`);
console.log(`media:   ${MEDIA}`);
console.log(`output:  ${OUT}`);

const companion = path.join(ROOT, 'companion', 'dist', 'companion.mjs');
if (!existsSync(companion)) {
  console.error('companion bundle missing — run `npm run companion:build` first');
  process.exit(2);
}

const startedAt = Date.now();
const child = spawn(
  process.execPath,
  [
    companion, 'render',
    '--project', projectPath,
    '--media', MEDIA,
    '--out', OUT,
    '--name', `rc2-${MINUTES}min`,
    '--width', String(WIDTH),
    '--height', String(HEIGHT),
    '--fps', String(FPS),
    '--quality', QUALITY,
  ],
  {
    cwd: ROOT,
    env: {
      ...process.env,
      LJOMA_OUTPUT_ROOTS: `${OUT}:${MEDIA}`,
      LJOMA_TEMP_DIR: path.join(OUT, 'tmp'),
      LJOMA_SUPPRESS_FCM: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  },
);

const sampler = startSampler(child.pid, INTERVAL);
const log = [];
child.stdout.on('data', (chunk) => {
  const text = chunk.toString();
  log.push(text);
  if (flag('verbose')) process.stdout.write(text);
});
child.stderr.on('data', (chunk) => {
  const text = chunk.toString();
  log.push(text);
  process.stderr.write(text.split('\n').map((line) => `${line}\n`).join(''));
});

const gpu = await probeGpu();
const code = await new Promise((resolve) => child.on('close', (value) => resolve(value ?? -1)));
const summary = sampler.stop();
const wallMs = Date.now() - startedAt;

let payload = null;
try {
  payload = JSON.parse(log.join('').slice(log.join('').indexOf('{')));
} catch {
  payload = null;
}

const report = {
  generatedAt: new Date().toISOString(),
  host: { platform: process.platform, arch: process.arch, cpus: (await import('node:os')).cpus().length, memoryGb: Math.round(((await import('node:os')).totalmem() / 1024 ** 3) * 10) / 10 },
  run: {
    minutes: MINUTES,
    timelineSeconds,
    width: WIDTH,
    height: HEIGHT,
    fps: FPS,
    quality: QUALITY,
    background: BACKGROUND,
    tracks: project.tracks.length,
    oneProcess: true,
  },
  result: payload
    ? {
        phase: payload.phase,
        frames: payload.frames,
        encoder: payload.encoder,
        verify: payload.verify,
        video: payload.video,
        totalMs: payload.totalMs,
        peakMemoryMbReported: payload.peakMemoryMb,
        cpuMs: payload.cpuMs,
        error: payload.error,
        warnings: payload.warnings,
      }
    : { phase: code === 0 ? 'unknown' : 'failed', error: 'no JSON result on stdout' },
  measurement: {
    wallMs,
    peakRssMb: summary.peakRssMb,
    avgCpuPct: summary.avgCpuPct,
    samples: summary.samples.length,
    ffmpegPeak: Math.max(0, ...summary.samples.map((entry) => entry.ffmpeg)),
    samplesDetail: summary.samples.filter((_, index, list) => index % 12 === 0 || index === list.length - 1),
  },
  gpu,
  exitCode: code,
};
await writeFile(path.join(OUT, `rc2-${MINUTES}min-report.json`), JSON.stringify(report, null, 2) + '\n');
await writeFile(path.join(OUT, `rc2-${MINUTES}min-render.log`), log.join(''));

console.log('');
console.log(`phase        ${report.result.phase}`);
console.log(`frames       ${report.result.frames ?? '—'} over ${(timelineSeconds / 60).toFixed(2)} min`);
console.log(`wall         ${(wallMs / 1000).toFixed(1)} s · ${(timelineSeconds / (wallMs / 1000)).toFixed(2)}x realtime`);
console.log(`peak RSS     ${summary.peakRssMb} MB (process tree, ${summary.samples.length} samples)`);
console.log(`avg CPU      ${summary.avgCpuPct} % of one core-time total`);
console.log(`ffmpeg procs ${report.measurement.ffmpegPeak} at once`);
console.log(`GPU          ${gpu.available ? gpu.detail : `none — ${gpu.detail}`}`);
console.log(`report       ${path.join(OUT, `rc2-${MINUTES}min-report.json`)}`);
process.exitCode = code === 0 && report.result.phase === 'completed' ? 0 : 1;
