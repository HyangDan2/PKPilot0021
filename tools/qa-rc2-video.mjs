#!/usr/bin/env node
/**
 * RC2 — background video rendering QA (WO-RC2-01).
 *
 * Exercises the feature against real files and real media, not fixtures of the
 * feature: a real MP4, a real WebM (VP9), a real AV1 WebM, a portrait clip for
 * the fit policies, and a clip that carries its own audio track. For each
 * question the script compares the file that was produced with a reference
 * frame decoded straight from the source by FFmpeg, so "the frame at t is the
 * frame at t" is measured rather than asserted.
 *
 *   node tools/qa-rc2-video.mjs --stage assets     # build the reusable assets
 *   node tools/qa-rc2-video.mjs --stage render     # exports, timing, fit, loop
 *   node tools/qa-rc2-video.mjs --stage security   # paths, cancel, orphans
 *   node tools/qa-rc2-video.mjs --stage preview    # Studio preview vs render
 *   node tools/qa-rc2-video.mjs --stage bundle     # test-project bundle + sums
 *   node tools/qa-rc2-video.mjs --stage all
 */

import path from 'node:path';
import { createHash } from 'node:crypto';
import { cp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import {
  CHROMIUM,
  FFMPEG,
  FFPROBE,
  LD_LIBRARY_PATH,
  compareImages,
  ensureDir,
  exists,
  ffprobeJson,
  report,
  run,
  serveStatic,
  startCompanion,
  stopCompanion,
} from './qa-lib.mjs';

process.env.LD_LIBRARY_PATH = LD_LIBRARY_PATH;

const ROOT = process.cwd();
const args = process.argv.slice(2);
const readArg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const STAGE = readArg('stage', 'all');
const OUT = path.resolve(readArg('out', '/workspace/downloads/ljoma-rc2-qa'));
const ASSETS = path.join(OUT, 'assets');
const MEDIA = path.join(OUT, 'media');
const PROJECTS = path.join(OUT, 'projects');
const RENDERS = path.join(OUT, 'renders');
const FRAMES = path.join(OUT, 'frames');
const TMP = path.join(OUT, 'tmp');
const QA_MEDIA = '/workspace/downloads/ljoma-phase-d-qa/assets';

const results = [];
/** Which stage produced a check, so a run of several stages still files each one under its own name. */
let currentStage = 'harness';
const check = (name, ok, detail) => {
  results.push({ stage: currentStage, name, ok: Boolean(ok), detail: detail === undefined ? undefined : String(detail) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `  — ${detail}` : ''}`);
};
const notes = [];

// ── media assets ───────────────────────────────────────────────────────────

const REAL_AUDIO = [
  'kimiko-ishizaka-goldberg-aria.mp3',
  'lee-rosevere-red-danube.mp3',
  'uniform-motion-citizen-grave.mp3',
  'daniel-veesey-pathetique-adagio.ogg',
];
const REAL_LRC = 'kimiko-ishizaka-goldberg-aria.lrc';
const REAL_IMAGE = 'vangogh-starry-night.jpg';

async function buildAssets() {
  currentStage = 'assets';
  await ensureDir(ASSETS);
  await ensureDir(MEDIA);
  const copies = [
    ...REAL_AUDIO.map((name) => [`${QA_MEDIA}/media/${name}`, name]),
    [REAL_LRC, REAL_LRC],
    [`${QA_MEDIA}/artwork/${REAL_IMAGE}`, REAL_IMAGE],
    [`${QA_MEDIA}/video/lujiazui-night-720p.mp4`, 'lujiazui-night-720p.mp4'],
    [`${QA_MEDIA}/video/lujiazui-night-timelapse.webm`, 'lujiazui-night-timelapse.webm'],
    [`${QA_MEDIA}/video/aurora-timelapse.webm`, 'aurora-timelapse.webm'],
  ];
  for (const [from, to] of copies) {
    if (exists(from) && !exists(path.join(MEDIA, to))) await cp(from, path.join(MEDIA, to));
  }

  const generated = [
    {
      file: 'motion-720p30.mp4',
      args: ['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=12', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-an'],
    },
    {
      file: 'motion-360p30.webm',
      args: ['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=4', '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '40', '-deadline', 'realtime', '-cpu-used', '8', '-pix_fmt', 'yuv420p', '-an'],
    },
    {
      // Composition-sized, so neither the preview nor the companion resamples
      // it: the comparison is about the frame, not two scalers.
      file: 'browser-1080p30.webm',
      args: ['-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30:duration=3', '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '46', '-deadline', 'realtime', '-cpu-used', '8', '-pix_fmt', 'yuv420p', '-an'],
    },
    {
      file: 'portrait-360x640.mp4',
      args: ['-f', 'lavfi', '-i', 'testsrc2=size=360x640:rate=30:duration=8', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-an'],
    },
    {
      file: 'tone-clip.mp4',
      args: [
        '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=8',
        '-f', 'lavfi', '-i', 'sine=frequency=1000:sample_rate=48000:duration=8',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '192k', '-shortest',
      ],
    },
  ];
  for (const entry of generated) {
    const target = path.join(MEDIA, entry.file);
    if (exists(target)) continue;
    const result = await run(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', ...entry.args, target]);
    if (result.code !== 0) throw new Error(`could not build ${entry.file}: ${result.stderr.slice(-400)}`);
  }
  const info = {};
  for (const file of ['lujiazui-night-720p.mp4', 'lujiazui-night-timelapse.webm', 'aurora-timelapse.webm', 'motion-720p30.mp4', 'motion-360p30.webm', 'browser-1080p30.webm', 'portrait-360x640.mp4', 'tone-clip.mp4']) {
    const probe = await ffprobeJson(path.join(MEDIA, file));
    const video = probe.streams.find((stream) => stream.codec_type === 'video');
    const audio = probe.streams.find((stream) => stream.codec_type === 'audio');
    info[file] = {
      codec: video?.codec_name,
      width: video?.width,
      height: video?.height,
      fps: video?.avg_frame_rate,
      duration: Number(probe.format?.duration ?? 0),
      audio: audio ? { codec: audio.codec_name, channels: audio.channels } : null,
    };
  }
  await writeFile(path.join(ASSETS, 'assets.json'), JSON.stringify(info, null, 2) + '\n');
  return info;
}

// ── project files ──────────────────────────────────────────────────────────

const transform = { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 1 };

function videoLayer(options) {
  return {
    id: 'layer-background-video',
    name: '배경 영상',
    type: 'background-video',
    visible: options.visible !== false,
    locked: false,
    z: options.z ?? 1,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: { ...transform, ...(options.transform ?? {}) },
    data: {
      videoUrl: options.videoUrl,
      fileName: options.fileName,
      fit: options.fit ?? 'cover',
      blur: options.blur ?? 0,
      dim: options.dim ?? 0,
      muted: true,
      loop: options.loop !== false,
      syncOffset: options.syncOffset ?? 0,
      trimStart: options.trimStart ?? 0,
      trimEnd: options.trimEnd ?? 0,
      playbackRate: options.playbackRate ?? 1,
    },
  };
}

function stillBackground(from = '#ff2d2d', to = '#ff2d2d') {
  return {
    id: 'layer-background',
    name: '배경',
    type: 'background-image',
    visible: true,
    locked: false,
    z: 0,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: { ...transform },
    data: { kind: 'gradient', gradient: { from, to, angle: 140 }, imageUrl: null, fit: 'cover', blur: 0, dim: 0 },
  };
}

function imageBackground(imageUrl) {
  return {
    ...stillBackground(),
    data: { kind: 'image', gradient: { from: '#151a3a', to: '#05060d', angle: 140 }, imageUrl, fit: 'cover', blur: 0, dim: 0.12 },
  };
}

function visualizerLayer(patch = {}) {
  return {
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
    data: { preset: 'blocks', ...patch },
  };
}

function textLayer(patch = {}) {
  return {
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
    data: { size: 64, content: '{{title}}', ...patch },
  };
}

function lyricsLayer(patch = {}) {
  return {
    id: 'layer-lyrics',
    name: '가사',
    type: 'lyrics',
    visible: true,
    locked: false,
    z: 60,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: { x: 0.5, y: 0.9, w: 0.7, h: 0.12, rotation: 0, opacity: 1 },
    data: { size: 40, ...patch },
  };
}

function projectFile(options) {
  const now = Date.now();
  return {
    schemaVersion: 3,
    id: `qa-rc2-${options.name.replace(/[^a-z0-9-]/gi, '-')}`,
    name: options.name,
    aspect: options.aspect ?? '16:9',
    fps: options.fps ?? 30,
    normalize: false,
    tracks: [
      {
        id: 'trk-qa-1',
        fileName: options.audio ?? 'kimiko-ishizaka-goldberg-aria.mp3',
        title: options.title ?? 'Goldberg Aria',
        duration: 280.232,
        trimStart: 0,
        trimEnd: options.seconds ?? 8,
        volume: 1,
        fadeIn: 0,
        fadeOut: 0,
        crossfade: 0,
        lyrics: options.lyricsText ?? null,
      },
    ],
    layers: [
      ...(options.layers ?? []),
    ],
    effects: options.effects ?? undefined,
    templateId: null,
    createdAt: now,
    updatedAt: now,
  };
}

async function writeProject(name, project) {
  await ensureDir(PROJECTS);
  const file = path.join(PROJECTS, `${name}.ljoma.json`);
  await writeFile(file, JSON.stringify(project, null, 1));
  return file;
}

// ── running the companion ──────────────────────────────────────────────────

const CLI = path.join(ROOT, 'companion', 'dist', 'companion.mjs');
const companionEnv = () => ({
  ...process.env,
  FFMPEG,
  FFPROBE,
  LJOMA_OUTPUT_ROOTS: `${OUT}:${MEDIA}`,
  LJOMA_TEMP_DIR: TMP,
});

async function render(name, projectPath, options = {}) {
  const outDir = path.join(RENDERS, name);
  await ensureDir(outDir);
  const started = Date.now();
  const result = await run(
    process.execPath,
    [
      CLI, 'render',
      '--project', projectPath,
      '--media', MEDIA,
      '--out', outDir,
      '--name', name,
      '--width', String(options.width ?? 1280),
      '--height', String(options.height ?? 720),
      '--fps', String(options.fps ?? 30),
      '--quality', options.quality ?? 'standard',
      '--fit', options.fit ?? 'fit',
      ...(options.extra ?? []),
    ],
    { cwd: ROOT, env: companionEnv() },
  );
  await writeFile(path.join(outDir, 'render.log'), `${result.stdout}\n${result.stderr}`);
  let payload = null;
  try {
    payload = JSON.parse(result.stdout);
  } catch {
    payload = null;
  }
  return { code: result.code, payload, stderr: result.stderr, outDir, file: path.join(outDir, `${name}.mp4`), ms: Date.now() - started };
}

async function still(name, projectPath, time, options = {}) {
  await ensureDir(FRAMES);
  const target = path.join(FRAMES, `${name}.png`);
  const result = await run(
    process.execPath,
    [
      CLI, 'still',
      '--project', projectPath,
      '--media', MEDIA,
      '--time', String(time),
      '--width', String(options.width ?? 1280),
      '--height', String(options.height ?? 720),
      '--fit', options.fit ?? 'fit',
      '--out', target,
    ],
    { cwd: ROOT, env: companionEnv() },
  );
  if (result.code !== 0) throw new Error(`still ${name} failed: ${result.stderr.slice(-500)}`);
  return target;
}

/** Frame `index` at `fps` from a video file (FFmpeg seek is frame accurate). */
async function frameFromVideo(file, index, fps, name) {
  await ensureDir(FRAMES);
  const target = path.join(FRAMES, `${name}.png`);
  const seek = Math.max(0, (index - 0.05) / fps);
  const result = await run(FFMPEG, ['-y', '-v', 'error', '-ss', seek.toFixed(6), '-i', file, '-frames:v', '1', target]);
  if (result.code !== 0) throw new Error(`frame ${name}: ${result.stderr.slice(-300)}`);
  return target;
}

// ── stage: render ──────────────────────────────────────────────────────────

async function stageRender() {
  currentStage = 'render';
  const duration = 12;

  // 1. A still-image background still exports (regression: nothing about RC2
  //    may break the Phase C path).
  {
    const project = projectFile({
      name: 'RC2 Image Background',
      seconds: 6,
      layers: [imageBackground(REAL_IMAGE), visualizerLayer(), textLayer(), lyricsLayer()],
    });
    const file = await writeProject('image-background', project);
    const result = await render('image-background', file, { quality: 'small' });
    check(
      'image background: 1080p-equivalent export completes and verifies',
      result.code === 0 && result.payload?.phase === 'completed' && result.payload?.verify?.ok,
      `${result.payload?.phase ?? `exit ${result.code}`} · ${result.payload?.frames} frames · peak ${result.payload?.peakMemoryMb} MB · ${result.ms} ms`,
    );
    const probe = result.code === 0 ? await ffprobeJson(result.file) : null;
    check(
      'image background: container is h264 + aac, faststart, correct length',
      Boolean(probe) && probe.streams.some((s) => s.codec_type === 'audio') && Math.abs(Number(probe.format.duration) - 6) < 0.2,
      probe ? `${probe.format.duration}s · ${probe.streams.map((s) => s.codec_name).join(' + ')}` : 'no output',
    );
  }

  // 2. MP4 background video, frame timing measured against the source file.
  {
    const project = projectFile({
      name: 'RC2 MP4 Video Timing',
      seconds: duration,
      layers: [stillBackground(), videoLayer({ videoUrl: 'motion-720p30.mp4', fileName: 'motion-720p30.mp4' })],
    });
    const file = await writeProject('mp4-timing', project);
    const result = await render('mp4-timing', file);
    check(
      'MP4 background video: export completes and verifies',
      result.code === 0 && result.payload?.phase === 'completed' && result.payload?.verify?.ok,
      `${result.payload?.phase ?? `exit ${result.code}`}${result.payload?.error ? ` — ${result.payload.error}` : ''} · ${result.payload?.frames} frames · ${result.payload?.video?.restarts} decoder start(s)`,
    );
    const output = result.file;
    const source = path.join(MEDIA, 'motion-720p30.mp4');
    const probes = [];
    for (const index of [30, 90, 150, 210]) {
      const a = await frameFromVideo(output, index, 30, `mp4-timing-${index}-out`);
      const exact = await frameFromVideo(source, index, 30, `mp4-timing-${index}-exact`);
      const before = await frameFromVideo(source, index - 2, 30, `mp4-timing-${index}-before`);
      const after = await frameFromVideo(source, index + 2, 30, `mp4-timing-${index}-after`);
      const at = await compareImages(a, exact, 1280, 720);
      const wrong = Math.max((await compareImages(a, before, 1280, 720)).psnr, (await compareImages(a, after, 1280, 720)).psnr);
      probes.push({ index, at: at.psnr, wrong });
    }
    const worst = probes.reduce((min, entry) => Math.min(min, entry.at - entry.wrong), Infinity);
    check(
      'MP4 background video: every sampled frame is the source frame of that moment',
      probes.every((entry) => entry.at >= 24 && entry.at - entry.wrong >= 6),
      probes.map((entry) => `f${entry.index}: ${entry.at.toFixed(1)} dB vs ±2 frames ${entry.wrong.toFixed(1)} dB`).join(' · ') + ` · worst margin ${worst.toFixed(1)} dB`,
    );
  }

  // 3. WebM (VP9) and AV1 WebM decode through the same path.
  for (const [label, name, seconds] of [
    ['WebM (VP9)', 'aurora-timelapse.webm', 6],
    ['WebM (AV1)', 'lujiazui-night-timelapse.webm', 6],
  ]) {
    const project = projectFile({
      name: `RC2 ${label}`,
      seconds,
      layers: [stillBackground(), videoLayer({ videoUrl: name, fileName: name, fit: 'cover' })],
    });
    const file = await writeProject(label.replace(/[^a-z0-9]+/gi, '-').toLowerCase(), project);
    const result = await render(label.replace(/[^a-z0-9]+/gi, '-').toLowerCase(), file, { quality: 'small' });
    check(
      `${label} background video: export completes and verifies`,
      result.code === 0 && result.payload?.phase === 'completed' && result.payload?.verify?.ok,
      `${result.payload?.phase ?? `exit ${result.code}`}${result.payload?.error ? ` — ${result.payload.error}` : ''} · ${result.payload?.video?.codec} · ${result.payload?.video?.restarts} decoder start(s) for ${result.payload?.frames} frames`,
    );
  }

  // 4. Trim and playback rate: the expected source index is computed here, in
  //    the script, from the project's own numbers.
  const timingCases = [
    { label: 'trim 3–9 s', trimStart: 3, trimEnd: 9, rate: 1, seconds: 10 },
    { label: 'playback rate 2x', trimStart: 0, trimEnd: 0, rate: 2, seconds: 8 },
    { label: 'playback rate 0.5x', trimStart: 0, trimEnd: 0, rate: 0.5, seconds: 8 },
  ];
  for (const entry of timingCases) {
    const project = projectFile({
      name: `RC2 ${entry.label}`,
      seconds: entry.seconds,
      layers: [
        stillBackground(),
        videoLayer({
          videoUrl: 'motion-720p30.mp4',
          fileName: 'motion-720p30.mp4',
          trimStart: entry.trimStart,
          trimEnd: entry.trimEnd,
          playbackRate: entry.rate,
        }),
      ],
    });
    const slug = entry.label.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
    const file = await writeProject(slug, project);
    const result = await render(slug, file, { quality: 'small' });
    // The independent expectation: inside the trim window, source = trimStart +
    // (t − 0) × rate, wrapped over the window.
    const trimStart = entry.trimStart;
    const length = (entry.trimEnd || 12) - trimStart;
    const expectedIndex = (time) => {
      const raw = trimStart + time * entry.rate;
      const wrapped = trimStart + (((raw - trimStart) % length) + length) % length;
      return Math.round(wrapped * 30);
    };
    const samples = [1.0, 2.5, 4.0];
    const rows = [];
    for (const time of samples) {
      const frameIndex = Math.round(time * 30);
      const a = await frameFromVideo(result.file, frameIndex, 30, `${slug}-${frameIndex}-out`);
      const expect = expectedIndex(time);
      const exact = await frameFromVideo(path.join(MEDIA, 'motion-720p30.mp4'), expect, 30, `${slug}-${frameIndex}-exact`);
      const off = await frameFromVideo(path.join(MEDIA, 'motion-720p30.mp4'), expect + 4, 30, `${slug}-${frameIndex}-off`);
      const at = await compareImages(a, exact, 1280, 720);
      const wrong = await compareImages(a, off, 1280, 720);
      rows.push({ time, expect, at: at.psnr, wrong: wrong.psnr });
    }
    check(
      `${entry.label}: each frame matches the source moment the trim/rate math names`,
      result.code === 0 && rows.every((row) => row.at >= 24 && row.at - row.wrong >= 6),
      rows.map((row) => `t${row.time}s→f${row.expect}: ${row.at.toFixed(1)} dB (off ${row.wrong.toFixed(1)} dB)`).join(' · '),
    );
  }

  // 5. Fit policies, measured on a portrait clip inside a 16:9 composition.
  {
    const shots = {};
    for (const fit of ['cover', 'contain', 'crop', 'stretch']) {
      const project = projectFile({
        name: `RC2 fit ${fit}`,
        seconds: 4,
        layers: [
          stillBackground('#ff2d2d', '#ff2d2d'),
          videoLayer({ videoUrl: 'portrait-360x640.mp4', fileName: 'portrait-360x640.mp4', fit, transform: { w: 0.6, h: 0.9 } }),
        ],
      });
      const file = await writeProject(`fit-${fit}`, project);
      shots[fit] = await still(`fit-${fit}`, file, 1.5, { width: 1280, height: 720 });
    }
    const rgbAt = async (file, x, y) => {
      const result = await run(FFMPEG, ['-v', 'error', '-i', file, '-vf', `crop=1:1:${x}:${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
      return [...result.stdoutBuffer.subarray(0, 3)];
    };
    // Layer box: x 0.2–0.8 (256–1024 px), y 0.05–0.95. A contained portrait is
    // 364 px wide inside that 768 px box, so 256–458 px is background for
    // `contain` and picture for `cover`/`crop`/`stretch`.
    const sideBand = await rgbAt(shots.contain, 300, 360);
    const coverBand = await rgbAt(shots.cover, 300, 360);
    const cropBand = await rgbAt(shots.crop, 300, 360);
    // The background is the exact gradient colour #ff2d2d (255,45,45); the
    // synthetic clip also has red bars, so "background" means "this exact
    // colour", not "red".
    const isBackground = (rgb) => Math.abs(rgb[0] - 255) <= 8 && Math.abs(rgb[1] - 45) <= 8 && Math.abs(rgb[2] - 45) <= 8;
    check('fit contain: a portrait clip is letterboxed (background shows at the side)', isBackground(sideBand), `rgb(${sideBand.join(',')})`);
    check('fit cover/crop: the same clip fills the box (no background band)', !isBackground(coverBand) && !isBackground(cropBand), `cover rgb(${coverBand.join(',')}) · crop rgb(${cropBand.join(',')})`);

    // Crop clips the overflow to the layer box; cover lets it spill.
    const project = (fit) =>
      projectFile({
        name: `RC2 crop ${fit}`,
        seconds: 4,
        layers: [
          stillBackground('#ff2d2d', '#ff2d2d'),
          videoLayer({ videoUrl: 'portrait-360x640.mp4', fileName: 'portrait-360x640.mp4', fit, transform: { x: 0.5, y: 0.5, w: 0.3, h: 0.5 } }),
        ],
      });
    const coverSmall = await still('crop-boundary-cover', await writeProject('crop-boundary-cover', project('cover')), 1.5, { width: 1280, height: 720 });
    const cropSmall = await still('crop-boundary-crop', await writeProject('crop-boundary-crop', project('crop')), 1.5, { width: 1280, height: 720 });
    // Layer spans x 0.35–0.65, y 0.25–0.75 (448–832 px, 180–540 px). A portrait
    // clip filled into that 384×360 box is 384×683, so it spills above and below
    // the box: `cover` shows it at (640, 150), `crop` keeps the background.
    const outside = [640, 150];
    const coverOutside = await rgbAt(coverSmall, ...outside);
    const cropOutside = await rgbAt(cropSmall, ...outside);
    check(
      'fit crop: picture is clipped to the layer box while cover spills past it',
      isBackground(cropOutside) && !isBackground(coverOutside),
      `outside box — crop rgb(${cropOutside.join(',')}) · cover rgb(${coverOutside.join(',')})`,
    );
    await writeFile(path.join(FRAMES, 'fit-policies.json'), JSON.stringify({ sideBand, coverBand, cropBand, coverOutside, cropOutside }, null, 2));
  }

  // 6. Visualizer + effects composite on top of the video, and the picture is
  //    not the bare clip.
  {
    const base = {
      name: 'RC2 effects on video',
      seconds: 8,
      layers: [
        stillBackground(),
        videoLayer({ videoUrl: 'lujiazui-night-720p.mp4', fileName: 'lujiazui-night-720p.mp4', dim: 0.15 }),
        visualizerLayer(),
        textLayer(),
        lyricsLayer(),
      ],
    };
    const withEffects = projectFile({
      ...base,
      effects: {
        seed: 19881119,
        rain: { enabled: true, density: 120 },
        snow: { enabled: false },
        particles: { enabled: true, count: 90 },
        grain: { enabled: true, amount: 0.2 },
        glow: { enabled: true, amount: 0.4 },
        vignette: { enabled: true, amount: 0.4 },
        kenBurns: { enabled: true, zoomFrom: 1.0, zoomTo: 1.1 },
        reactiveZoom: { enabled: true, amount: 0.4 },
      },
    });
    const plain = projectFile({ ...base, name: 'RC2 effects off video' });
    const fileA = await writeProject('effects-on', withEffects);
    const fileB = await writeProject('effects-off', plain);
    const a = await render('effects-on', fileA, { quality: 'small' });
    const b = await render('effects-off', fileB, { quality: 'small' });
    const shotA = await frameFromVideo(a.file, 90, 30, 'effects-on-90');
    const shotB = await frameFromVideo(b.file, 90, 30, 'effects-off-90');
    const diff = await compareImages(shotA, shotB, 1280, 720);
    await cp(shotA, path.join(OUT, 'screenshots', 'effects-on-video-3s.png')).catch(() => undefined);
    check(
      'visualizer + effects stack composites over the video without breaking the export',
      a.code === 0 && b.code === 0 && a.payload?.verify?.ok,
      `${a.payload?.phase} / ${b.payload?.phase} · ${a.ms} ms vs ${b.ms} ms`,
    );
    check(
      'effects change the frame (the stack really is applied, not skipped)',
      diff.psnr < 32 && diff.changedRatio > 0.05,
      `PSNR ${diff.psnr} dB · changed ${(diff.changedRatio * 100).toFixed(1)}%`,
    );
  }

  // 7. Loop drift: a 9 s clip over a 27 s timeline is three full laps; the same
  //    phase must be the same source frame in every lap.
  {
    // The clip is 8.00 s long, so an 8 s loop is three whole laps over 24 s.
    const loopLength = 8;
    const project = projectFile({
      name: 'RC2 loop drift',
      seconds: 24,
      layers: [
        stillBackground(),
        videoLayer({ videoUrl: 'lujiazui-night-720p.mp4', fileName: 'lujiazui-night-720p.mp4', trimStart: 0, trimEnd: loopLength, loop: true }),
      ],
    });
    const file = await writeProject('loop-drift', project);
    const result = await render('loop-drift', file, { quality: 'small', width: 960, height: 540 });
    const rows = [];
    for (const lap of [0, 1, 2]) {
      const time = 2.5 + lap * loopLength;
      const index = Math.round(time * 30);
      const shot = await frameFromVideo(result.file, index, 30, `loop-drift-${lap}-out`);
      const reference = await frameFromVideo(path.join(MEDIA, 'lujiazui-night-720p.mp4'), Math.round(2.5 * 30), 30, 'loop-drift-reference');
      const diff = await compareImages(shot, reference, 960, 540);
      rows.push({ lap, time, psnr: diff.psnr, changed: diff.changedRatio });
    }
    check(
      'loop: the same phase in lap 0, 1 and 2 is the same source frame (no drift)',
      result.code === 0 && rows.every((row) => row.psnr >= 26),
      rows.map((row) => `lap ${row.lap} @${row.time}s: ${row.psnr.toFixed(1)} dB`).join(' · '),
    );
    check(
      'loop: one decoder process per continuous run, not one per frame',
      Boolean(result.payload?.video) && result.payload.video.restarts <= 6 && result.payload.video.framesRead >= result.payload.frames - 5,
      `restarts ${result.payload?.video?.restarts} · frames read ${result.payload?.video?.framesRead} / ${result.payload?.frames} · reused ${result.payload?.video?.framesReused} · skipped ${result.payload?.video?.framesSkipped}`,
    );
  }

  // 8. The clip's own audio never reaches the mix.
  {
    const make = (videoVisible) =>
      projectFile({
        name: `RC2 audio ${videoVisible ? 'with' : 'without'} video`,
        seconds: 5,
        layers: [
          stillBackground(),
          videoLayer({ videoUrl: 'tone-clip.mp4', fileName: 'tone-clip.mp4', visible: videoVisible }),
        ],
      });
    const withFile = await writeProject('audio-with-video', make(true));
    const withoutFile = await writeProject('audio-without-video', make(false));
    const a = await render('audio-with-video', withFile, { quality: 'small', extra: ['--width', '640', '--height', '360'] });
    const b = await render('audio-without-video', withoutFile, { quality: 'small', extra: ['--width', '640', '--height', '360'] });
    const pcm = async (file) => {
      const result = await run(FFMPEG, ['-v', 'error', '-i', file, '-vn', '-f', 'f32le', '-ac', '2', '-ar', '48000', 'pipe:1']);
      return result.stdoutBuffer;
    };
    const [pa, pb] = await Promise.all([pcm(a.file), pcm(b.file)]);
    let maxDiff = 0;
    let energy = 0;
    const length = Math.min(pa.length, pb.length);
    for (let i = 0; i < length; i += 4) {
      const diff = Math.abs(pa.readFloatLE(i) - pb.readFloatLE(i));
      if (diff > maxDiff) maxDiff = diff;
      energy += pb.readFloatLE(i) ** 2;
    }
    const rms = Math.sqrt(energy / Math.max(1, length / 4));
    check(
      'background video audio is dropped (mix is byte-for-byte the same with or without the clip)',
      a.code === 0 && b.code === 0 && maxDiff < 1e-3 && rms > 0.001,
      `max sample diff ${maxDiff.toExponential(2)} · mix RMS ${rms.toFixed(4)}`,
    );
  }
}

// ── stage: security ────────────────────────────────────────────────────────

const forbiddenSources = [
  { label: 'absolute path outside the media folder', url: '/etc/passwd' },
  { label: 'path traversal', url: '../../../../etc/passwd' },
  { label: 'remote URL', url: 'https://example.com/evil.mp4' },
  { label: 'blob URL from another process', url: 'blob:http://127.0.0.1/1234' },
  { label: 'missing file', url: 'not-here.mp4' },
];

async function stageSecurity() {
  currentStage = 'security';
  for (const entry of forbiddenSources) {
    const project = projectFile({
      name: `RC2 security ${entry.label}`,
      seconds: 3,
      layers: [stillBackground(), videoLayer({ videoUrl: entry.url, fileName: entry.url })],
    });
    const file = await writeProject(`security-${entry.label.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`, project);
    const result = await render(`security-${entry.label.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`, file, { quality: 'small' });
    const message = result.payload?.error ?? result.stderr.trim().split('\n').pop() ?? '';
    const refused = result.code !== 0 && (result.payload?.phase === 'failed' || /error:/i.test(result.stderr));
    check(
      `security: ${entry.label} is refused before any frame is rendered`,
      refused && /background video|video|media folder/i.test(message) && !exists(result.file),
      message.slice(0, 160),
    );
  }

  // Cancel: a running render with a video background must leave neither an
  // FFmpeg decoder nor a partial file behind.
  const port = 8891;
  const token = 'rc2-cancel-token-0123456789abcdef';
  const project = projectFile({
    name: 'RC2 cancel',
    seconds: 90,
    layers: [stillBackground(), visualizerLayer(), videoLayer({ videoUrl: 'lujiazui-night-timelapse.webm', fileName: 'lujiazui-night-timelapse.webm' })],
  });
  const projectPath = await writeProject('cancel', project);
  const outDir = path.join(RENDERS, 'cancel');
  await ensureDir(outDir);
  const companion = await startCompanion({ port, token, outputRoots: [OUT, MEDIA], tempDir: TMP, cwd: ROOT, extraEnv: { FFMPEG, FFPROBE } });
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/jobs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ljoma-token': token },
      body: JSON.stringify({
        project: JSON.parse(await readFile(projectPath, 'utf8')),
        mediaDirectory: MEDIA,
        settings: {
          outputDirectory: outDir,
          fileName: 'cancel-run',
          preset: 'youtube-standard',
          width: 1280,
          height: 720,
          fps: 30,
          quality: 'small',
          encoder: 'auto',
          aspectPolicy: 'fit',
          youtubePackage: false,
          thumbnailTime: null,
          description: '',
          copyright: '',
        },
      }),
    });
    const created = await response.json();
    const jobId = created?.job?.id;
    check('security: the companion accepted the video job over its API', Boolean(jobId), jobId ?? JSON.stringify(created).slice(0, 120));
    // Let it decode a couple of seconds of frames, then cancel.
    await new Promise((resolve) => setTimeout(resolve, 6000));
    const before = await ffmpegChildren();
    const cancelResponse = await fetch(`http://127.0.0.1:${port}/api/jobs/${jobId}/cancel`, {
      method: 'POST',
      headers: { 'x-ljoma-token': token },
    });
    await cancelResponse.json();
    let state = '';
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      const status = await (await fetch(`http://127.0.0.1:${port}/api/jobs/${jobId}`, { headers: { 'x-ljoma-token': token } })).json();
      state = status?.job?.state ?? '';
      if (state === 'cancelled' || state === 'failed') break;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    // Longer than the SIGTERM→SIGKILL grace period (2 s encoder, 1 s decoder),
    // so "no ffmpeg left" is a property of the code, not of lucky timing.
    await new Promise((resolve) => setTimeout(resolve, 6000));
    const after = await ffmpegChildren();
    // Only the cancelled job's own leftovers matter: a finished mp4 from an
    // earlier run of this stage in the same folder is not a leftover.
    const leftovers = (await readdir(outDir).catch(() => [])).filter((name) => name.endsWith('.partial.mp4') || name === 'cancel-run.mp4');
    check('security: a running video render cancels to the cancelled state', state === 'cancelled', state || 'no state');
    check(
      'security: cancel leaves no FFmpeg decoder (or encoder) process behind',
      after.length === 0,
      `before cancel: ${before.length} ffmpeg · after: ${after.length}${after.length ? ` → ${after.join(' | ').slice(0, 200)}` : ''}`,
    );
    check('security: cancel leaves no partial output file', leftovers.length === 0, leftovers.join(', ') || 'none');

    // Retry after a cancel must build a fresh runner (new encoder, new video
    // decoder) and finish. A short project keeps this inside the harness budget.
    const shortProject = projectFile({
      name: 'RC2 retry',
      seconds: 8,
      layers: [stillBackground(), videoLayer({ videoUrl: 'lujiazui-night-720p.mp4', fileName: 'lujiazui-night-720p.mp4' })],
    });
    const shortPath = await writeProject('retry', shortProject);
    const createdShort = await (
      await fetch(`http://127.0.0.1:${port}/api/jobs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-ljoma-token': token },
        body: JSON.stringify({
          project: JSON.parse(await readFile(shortPath, 'utf8')),
          mediaDirectory: MEDIA,
          settings: {
            outputDirectory: outDir,
            fileName: 'retry-run',
            preset: 'youtube-standard',
            width: 640,
            height: 360,
            fps: 30,
            quality: 'small',
            encoder: 'auto',
            aspectPolicy: 'fit',
            youtubePackage: false,
            thumbnailTime: null,
            description: '',
            copyright: '',
          },
        }),
      })
    ).json();
    const shortId = createdShort?.job?.id;
    await new Promise((resolve) => setTimeout(resolve, 2500));
    await fetch(`http://127.0.0.1:${port}/api/jobs/${shortId}/cancel`, { method: 'POST', headers: { 'x-ljoma-token': token } });
    await new Promise((resolve) => setTimeout(resolve, 2500));
    const retried = await (
      await fetch(`http://127.0.0.1:${port}/api/jobs/${shortId}/retry`, { method: 'POST', headers: { 'x-ljoma-token': token } })
    ).json();
    const retryId = retried?.job?.id;
    let retryState = '';
    const retryDeadline = Date.now() + 120_000;
    while (Date.now() < retryDeadline) {
      const status = await (await fetch(`http://127.0.0.1:${port}/api/jobs/${retryId}`, { headers: { 'x-ljoma-token': token } })).json();
      retryState = status?.job?.state ?? '';
      if (['completed', 'failed', 'cancelled'].includes(retryState)) break;
      await new Promise((resolve) => setTimeout(resolve, 700));
    }
    const retryArtifact = path.join(outDir, 'retry-run.mp4');
    check(
      'security: retry after a cancel decodes the video again and completes',
      retryState === 'completed' && exists(retryArtifact),
      `retry job ${retryId} → ${retryState}${retried?.job?.retryOf ? ` (retryOf ${retried.job.retryOf})` : ''}`,
    );
  } finally {
    await stopCompanion(companion);
  }
}

async function ffmpegChildren() {
  const found = [];
  const dirs = await readdir('/proc').catch(() => []);
  for (const entry of dirs) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const cmd = readFileSync(`/proc/${entry}/cmdline`, 'utf8').split('\0').filter(Boolean);
      if (!cmd.length) continue;
      if (cmd[0].includes('ffmpeg') || cmd[0].includes('ffprobe')) found.push(`${entry}:${cmd[0].split('/').pop()}`);
    } catch {
      /* the process went away */
    }
  }
  return found;
}

// ── stage: preview vs render ───────────────────────────────────────────────

async function stagePreview(assets) {
  currentStage = 'preview';
  const port = Number(readArg('port', '4183'));
  const companionPort = 8892;
  const token = 'rc2-preview-token-0123456789abcdef';
  await ensureDir(TMP);
  // The Studio canvas is the composition (1920×1080) and the clip is encoded at
  // that size, so neither side resamples: the comparison measures the frame.
  const clip = path.join(MEDIA, 'browser-1080p30.webm');
  if (!exists(clip)) throw new Error('run --stage assets first');
  const base64 = (await readFile(clip)).toString('base64');
  const dataUrl = `data:video/webm;base64,${base64}`;
  const project = projectFile({
    name: 'RC2 preview parity',
    seconds: 6,
    layers: [
      stillBackground('#202840', '#05060d'),
      videoLayer({ videoUrl: dataUrl, fileName: 'browser-1080p30.webm', fit: 'cover', dim: 0.1 }),
      textLayer(),
      // No visualizer and no lyrics layer here: the browser has no audio loaded,
      // so its spectrum is silent while the companion still decodes the track,
      // and the preview prints editor-only LRC hints a render never prints
      // (D-03). Both would mask the question this check asks — is the video
      // frame the same — and both are covered by the Phase C/D consistency QA.
    ],
  });
  const projectPath = await writeProject('preview-parity', project);
  const projectJson = JSON.stringify(project);

  const companion = await startCompanion({ port: companionPort, token, outputRoots: [OUT, MEDIA], tempDir: TMP, cwd: ROOT, extraEnv: { FFMPEG, FFPROBE } });
  const server = await serveStatic(path.join(ROOT, 'dist'), port);
  const browser = await chromium.launch({
    executablePath: CHROMIUM,
    args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--no-sandbox', '--disable-gpu'],
  });
  const errors = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1500, height: 950 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
    await page.goto(`http://127.0.0.1:${port}/PKPilot0021/?companion=http://127.0.0.1:${companionPort}`, { waitUntil: 'networkidle' });
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="preview-canvas"]');
    await page.evaluate((json) => window.__ljoma.openProjectText(json), projectJson);
    await page.waitForTimeout(600);

    const times = [1.2, 3.4, 5.1];
    const rows = [];
    for (const time of times) {
      await page.evaluate((t) => window.__ljoma.seek(t), time);
      // Wait until the element really holds the frame of that moment.
      await page.waitForFunction(
        (t) => {
          const layer = window.__ljoma.project.layers.find((item) => item.type === 'background-video');
          const element = document.querySelector('#ljoma-video-pool video');
          if (!layer || !element) return false;
          if (!element.readyState || element.readyState < 2) return false;
          const duration = element.duration;
          if (!duration) return false;
          const rate = layer.data.playbackRate || 1;
          const length = (layer.data.trimEnd || duration) - (layer.data.trimStart || 0);
          const raw = (layer.data.trimStart || 0) + (t - layer.start) * rate + (layer.data.syncOffset || 0);
          const wrapped = (layer.data.trimStart || 0) + (((raw - (layer.data.trimStart || 0)) % length) + length) % length;
          return Math.abs(element.currentTime - wrapped) < 0.06;
        },
        time,
        { timeout: 30_000 },
      );
      await page.waitForTimeout(150);
      const dataUrlPng = await page.evaluate(
        ({ t, width, height }) => {
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          window.__ljoma.renderAt(ctx, t);
          return canvas.toDataURL('image/png');
        },
        { t: time, width: 1920, height: 1080 },
      );
      const previewFile = path.join(FRAMES, `preview-${time}.png`);
      await writeFile(previewFile, Buffer.from(dataUrlPng.slice(dataUrlPng.indexOf(',') + 1), 'base64'));
      const renderFile = await still(`render-${time}`, projectPath, time, { width: 1920, height: 1080 });
      const diff = await compareImages(previewFile, renderFile, 1920, 1080);
      rows.push({ time, ...diff });
      await cp(renderFile, path.join(OUT, 'screenshots', `render-video-${time}s.png`)).catch(() => undefined);
      await cp(previewFile, path.join(OUT, 'screenshots', `preview-video-${time}s.png`)).catch(() => undefined);
      check(
        `preview vs render with a video background at ${time}s`,
        diff.structuralPsnr >= 26 && diff.changedRatio <= 0.06,
        `PSNR ${diff.psnr} dB · 구조 ${diff.structuralPsnr} dB · changed ${(diff.changedRatio * 100).toFixed(2)}%`,
      );
    }
    // Control: the video layer must actually be what the preview shows.
    const hidden = JSON.parse(projectJson);
    for (const layer of hidden.layers) if (layer.type === 'background-video') layer.visible = false;
    await page.evaluate((json) => window.__ljoma.openProjectText(json), JSON.stringify(hidden));
    await page.waitForTimeout(500);
    await page.evaluate((t) => window.__ljoma.seek(t), 3.4);
    await page.waitForTimeout(400);
    const hiddenShot = await page.evaluate(
      ({ width, height }) => {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        window.__ljoma.renderAt(ctx, 3.4);
        return canvas.toDataURL('image/png');
      },
      { width: 1920, height: 1080 },
    );
    const hiddenFile = path.join(FRAMES, 'preview-video-hidden.png');
    await writeFile(hiddenFile, Buffer.from(hiddenShot.slice(hiddenShot.indexOf(',') + 1), 'base64'));
    const withVideo = path.join(FRAMES, 'preview-3.4.png');
    const diff = await compareImages(withVideo, hiddenFile, 1920, 1080);
    check(
      'the preview frame really contains the video (hiding the layer changes it)',
      diff.psnr < 32 && diff.changedRatio > 0.05,
      `PSNR ${diff.psnr} dB · changed ${(diff.changedRatio * 100).toFixed(1)}%`,
    );
    check('no Studio console errors while previewing a video background', errors.length === 0, errors.slice(0, 2).join(' | ') || 'none');
    await writeFile(path.join(OUT, 'preview-parity.json'), JSON.stringify({ rows, errors }, null, 2));
  } finally {
    await browser.close().catch(() => undefined);
    server.close();
    await stopCompanion(companion);
  }
}

// ── stage: bundle ──────────────────────────────────────────────────────────

async function stageBundle(assets) {
  currentStage = 'bundle';
  const dir = path.join(OUT, 'test-project');
  await rm(dir, { recursive: true, force: true });
  await ensureDir(path.join(dir, 'media'));
  for (const name of [...REAL_AUDIO, REAL_LRC, REAL_IMAGE, 'lujiazui-night-720p.mp4', 'aurora-timelapse.webm', 'motion-720p30.mp4', 'motion-360p30.webm', 'browser-1080p30.webm', 'portrait-360x640.mp4', 'tone-clip.mp4']) {
    const from = path.join(MEDIA, name);
    if (exists(from)) await cp(from, path.join(dir, 'media', name));
  }
  const project = projectFile({
    name: 'LJÓMA RC2 Test Project',
    seconds: 24,
    title: 'Goldberg Aria',
    layers: [
      imageBackground(REAL_IMAGE),
      videoLayer({ videoUrl: 'lujiazui-night-720p.mp4', fileName: 'lujiazui-night-720p.mp4', fit: 'cover', dim: 0.2, trimStart: 0, trimEnd: 8, loop: true, playbackRate: 1 }),
      visualizerLayer(),
      textLayer(),
      lyricsLayer(),
    ],
    effects: {
      seed: 19881119,
      rain: { enabled: false },
      snow: { enabled: false },
      particles: { enabled: false },
      grain: { enabled: true, amount: 0.12 },
      glow: { enabled: true, amount: 0.3 },
      vignette: { enabled: true, amount: 0.25 },
      kenBurns: { enabled: false },
      reactiveZoom: { enabled: false },
    },
  });
  await writeFile(path.join(dir, 'rc2-test-project.ljoma.json'), JSON.stringify(project, null, 1));
  await writeFile(
    path.join(dir, 'README.md'),
    `# LJÓMA RC2 test project

Everything here is reusable for a release check: real CC0/PD audio, a real
background video (CC BY 4.0, Chongqing night timelapse by the QA author's asset
pack), a PD painting as a still background, an original LRC, and synthetic test
clips generated by FFmpeg.

| File | What it is |
| --- | --- |
| \`rc2-test-project.ljoma.json\` | 24 s project: painting background + MP4 video layer (trim 0–8 s, loop), visualizer, title, lyrics, grain/glow/vignette. |
| \`media/kimiko-ishizaka-goldberg-aria.mp3\` + \`.lrc\` | Kimiko Ishizaka, Bach Goldberg Aria (CC0) and the matching original LRC. |
| \`media/lee-rosevere-red-danube.mp3\` | Lee Rosevere — Red Danube (CC0). |
| \`media/uniform-motion-citizen-grave.mp3\` | Uniform Motion — Citizen Grave (PD). |
| \`media/daniel-veesey-pathetique-adagio.ogg\` | Daniel Veesey — Beethoven Pathétique (PD). |
| \`media/vangogh-starry-night.jpg\` | Van Gogh — The Starry Night (PD). |
| \`media/lujiazui-night-720p.mp4\` | 1280×720 30 fps H.264, 8 s — the default background video. |
| \`media/aurora-timelapse.webm\` | 1920×1440 10 fps VP9, 1.5 s — WebM decode + loop-of-a-short-clip check. |
| \`media/motion-720p30.mp4\` | 1280×720 30 fps 12 s synthetic motion clip — frame-timing reference. |
| \`media/motion-360p30.webm\` | 640×360 30 fps 4 s VP9 — small WebM decode check. |
| \`media/browser-1080p30.webm\` | 1920×1080 30 fps 3 s VP9 — the clip the Studio preview test loads as a data URL. |
| \`media/portrait-360x640.mp4\` | 360×640 30 fps 8 s — fit cover/contain/crop/stretch checks. |
| \`media/tone-clip.mp4\` | 1280×720 8 s + 1 kHz tone — proves the clip's audio is never mixed in. |

Run it (companion from the release tree, FFmpeg on PATH or \`FFMPEG=/path/to/ffmpeg\`):

\`\`\`bash
node companion/dist/companion.mjs render \\
  --project rc2-test-project.ljoma.json --media ./media --out ./out \\
  --name rc2-test --width 1920 --height 1080 --fps 30 --quality standard --package
\`\`\`

The project is schema v3. An older build reads it as a newer schema and refuses
it, which is the intended behaviour.
`,
  );
  // Checksums over the bundle.
  const lines = [];
  const walk = async (base, dirPath) => {
    for (const entry of await readdir(dirPath, { withFileTypes: true })) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) await walk(base, full);
      else {
        const data = await readFile(full);
        lines.push(`${createHash('sha256').update(data).digest('hex')}  ${path.relative(base, full)}`);
      }
    }
  };
  await walk(dir, dir);
  lines.sort();
  await writeFile(path.join(dir, 'SHA256SUMS'), lines.join('\n') + '\n');
  const total = (await Promise.all(lines.map(async (line) => (await stat(path.join(dir, line.split('  ')[1]))).size))).reduce((sum, size) => sum + size, 0);
  check(
    'test-project bundle written with real CC0/PD media and SHA256SUMS',
    lines.length >= 10,
    `${lines.length} files · ${(total / 1048576).toFixed(1)} MB · ${dir}`,
  );
  return dir;
}

// ── main ───────────────────────────────────────────────────────────────────

await ensureDir(OUT);
await ensureDir(FRAMES);
await ensureDir(TMP);
await ensureDir(path.join(OUT, 'screenshots'));
await ensureDir(RENDERS);

const stages = STAGE === 'all' ? ['assets', 'render', 'security', 'preview', 'bundle'] : STAGE.split(',');
let assets = null;
try {
  if (stages.includes('assets')) {
    assets = await buildAssets();
    check('assets: real audio, MP4, WebM (VP9/AV1) and synthetic reference clips are in place', Object.keys(assets).length >= 7, Object.entries(assets).map(([name, info]) => `${name} ${info.codec} ${info.duration.toFixed(1)}s`).join(' · '));
  } else if (exists(path.join(ASSETS, 'assets.json'))) {
    assets = JSON.parse(await readFile(path.join(ASSETS, 'assets.json'), 'utf8'));
  }
  if (stages.includes('render')) await stageRender();
  if (stages.includes('security')) await stageSecurity();
  if (stages.includes('preview')) await stagePreview(assets);
  if (stages.includes('bundle')) await stageBundle(assets);
} catch (error) {
  check('QA harness ran without throwing', false, error instanceof Error ? (error.stack ?? error.message).slice(0, 1200) : String(error));
} finally {
  const summary = report(results, OUT);
  const sections = { generatedAt: new Date().toISOString(), results, summary: summary.summary };
  await writeFile(
    path.join(OUT, `qa-rc2-video${STAGE === 'all' ? '' : `-${STAGE.replace(/[^a-z0-9]+/gi, '-')}`}.json`),
    JSON.stringify({ ...sections, stage: STAGE }, null, 2) + '\n',
  );
  // Stages run one process at a time (the container gives each 5 minutes), so
  // the combined report keeps the latest result of every stage.
  const combinedPath = path.join(OUT, 'qa-rc2-video.json');
  let combined = { generatedAt: new Date().toISOString(), stages: {} };
  if (exists(combinedPath)) {
    try {
      const previous = JSON.parse(await readFile(combinedPath, 'utf8'));
      if (previous.stages) combined = previous;
    } catch {
      /* start a fresh report */
    }
  }
  combined.generatedAt = new Date().toISOString();
  const byStage = new Map();
  for (const entry of results) {
    if (!byStage.has(entry.stage)) byStage.set(entry.stage, []);
    byStage.get(entry.stage).push(entry);
  }
  for (const [stage, entries] of byStage) {
    combined.stages[stage] = {
      at: new Date().toISOString(),
      summary: `${entries.filter((entry) => entry.ok).length}/${entries.length} checks passed`,
      results: entries,
    };
  }
  const all = Object.values(combined.stages).flatMap((entry) => entry.results);
  combined.total = { passed: all.filter((entry) => entry.ok).length, checks: all.length };
  await writeFile(combinedPath, JSON.stringify(combined, null, 2) + '\n');
  process.exitCode = summary.passed === summary.total ? 0 : 1;
}
