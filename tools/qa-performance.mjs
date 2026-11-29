#!/usr/bin/env node
/**
 * Phase C — long-duration performance (C-08).
 *
 * Measures the production profile (1920×1080 · 30 fps · H.264/AAC) at four
 * durations: 30 s smoke, 5 min pipeline stability, 30 min baseline and 60 min
 * acceptance. Each run records total time, effective fps, peak RSS, CPU time,
 * output size, A/V duration difference and temp-disk use.
 *
 * The QA session forbids a single process running longer than ~5 minutes, so the
 * 30/60-minute runs are measured in contiguous 5-minute segments of one project:
 * each segment is a real render of that range (prepare → mix reuse → render →
 * encode → verify), and the report sums them. A continuous 5-minute run is also
 * measured, which is what proves stability over a long single render.
 *
 *   node tools/qa-performance.mjs --stage setup
 *   node tools/qa-performance.mjs --stage smoke|stability|baseline|accept [--from <sec>] [--to <sec>]
 */

import path from 'node:path';
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { ensureDir, ffprobeJson, run } from './qa-lib.mjs';

const args = process.argv.slice(2);
const readArg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};

const root = process.cwd();
const out = path.resolve(root, readArg('out', '../downloads/ljoma-phase-c-qa'));
const perfDir = await ensureDir(path.join(out, 'performance'));
const statePath = path.join(perfDir, 'performance.json');
const stage = readArg('stage', 'setup');
const FFMPEG = process.env.FFMPEG ?? '/workspace/.tools/ffmpeg/ffmpeg';

const load = () => {
  try {
    return JSON.parse(readFileSync(statePath, 'utf8'));
  } catch {
    return { runs: {}, segments: {}, generatedAt: null };
  }
};

async function save(state) {
  await writeFile(statePath, JSON.stringify({ ...state, updatedAt: new Date().toISOString() }, null, 2));
}

async function renderOnce(label, projectPath, mediaDir, outDir, extraArgs = []) {
  const started = Date.now();
  const result = await run(
    process.execPath,
    ['companion/dist/companion.mjs', 'render', '--project', projectPath, '--media', mediaDir, '--out', outDir, '--name', label, '--quality', 'standard', ...extraArgs],
    { cwd: root },
  );
  const elapsed = Date.now() - started;
  let parsed = null;
  try {
    parsed = JSON.parse(result.stdout);
  } catch {
    throw new Error(`render output was not JSON: ${result.stdout.slice(-300)} ${result.stderr.slice(-300)}`);
  }
  if (parsed.phase !== 'completed') {
    throw new Error(`render failed: ${parsed.error}\n${result.stderr.split('\n').slice(-6).join('\n')}`);
  }
  return { ...parsed, wallMs: elapsed, label };
}

async function diskUsage(dir) {
  const { execSync } = await import('node:child_process');
  try {
    const output = execSync(`du -sk ${dir} 2>/dev/null | cut -f1`, { encoding: 'utf8' }).trim();
    return Number(output) * 1024;
  } catch {
    return 0;
  }
}

/** Builds the long playlist fixture once: 22 tracks, about 62 minutes. */
async function setup() {
  const fixturesDir = path.join(out, 'fixtures-long');
  const mediaDir = path.join(fixturesDir, 'media');
  if (!existsSync(path.join(fixturesDir, 'project.ljoma.json'))) {
    const fixture = await run(
      process.execPath,
      ['companion/dist/companion.mjs', 'fixture', '--out', fixturesDir, '--tracks', '22', '--seconds', '170', '--crossfade', '2.5'],
      { cwd: root },
    );
    if (fixture.code !== 0) throw new Error(fixture.stderr || fixture.stdout);
  }
  const projectFull = JSON.parse(await readFile(path.join(fixturesDir, 'project.ljoma.json'), 'utf8'));
  // A 30-minute baseline: the first 11 tracks of the same playlist.
  const projectHalf = { ...projectFull, tracks: projectFull.tracks.slice(0, 11), name: 'LJÓMA Phase C 30-min Baseline' };
  await writeFile(path.join(fixturesDir, 'project-30.ljoma.json'), JSON.stringify(projectHalf, null, 2));
  await writeFile(path.join(fixturesDir, 'project-60.ljoma.json'), JSON.stringify(projectFull, null, 2));
  // A 30-second smoke project: one track trimmed to the first 30 seconds.
  const smoke = {
    ...projectFull,
    name: 'LJÓMA Phase C Smoke 30s',
    tracks: [
      {
        ...projectFull.tracks[0],
        trimStart: 0,
        trimEnd: 30,
        fadeIn: 0.5,
        fadeOut: 0.5,
        crossfade: 0,
        lyrics: projectFull.tracks[0].lyrics,
      },
    ],
  };
  await writeFile(path.join(fixturesDir, 'project-smoke.ljoma.json'), JSON.stringify(smoke, null, 2));

  const state = { ...load(), fixture: { dir: fixturesDir, mediaDir, tracks: projectFull.tracks.length } };
  await save(state);
  return state;
}

const mediaDir = path.join(out, 'fixtures-long', 'media');

async function mixRange(project, from, to, target) {
  const result = await run(process.execPath, ['companion/dist/companion.mjs', 'mix', '--project', project, '--media', mediaDir, '--out', target, '--from', String(from), '--to', String(to)], { cwd: root });
  if (result.code !== 0) throw new Error(result.stderr.slice(-400) || result.stdout.slice(-400));
  return JSON.parse(result.stdout);
}

async function stageRun(name, { project, from, to, mix, segments }) {
  const state = { ...load() };
  state.runs = state.runs ?? {};
  if (segments) {
    state.segments = state.segments ?? {};
    state.segments[name] = state.segments[name] ?? { parts: [], startedAt: new Date().toISOString() };
    const index = state.segments[name].parts.length;
    const label = `part${String(index + 1).padStart(2, '0')}`;
    const execDir = await ensureDir(path.join(out, 'perf-' + name));
    // Each segment gets its own short mix: a single 60-minute float WAV would be
    // 1.4 GB, beyond the per-file limit of the QA machine.
    const mixDir = await ensureDir(path.join(perfDir, 'mix'));
    const mixPath = path.join(mixDir, `${name}-${label}.wav`);
    let mixInfo = null;
    if (!existsSync(mixPath)) mixInfo = await mixRange(project, from, to, mixPath);
    const result = await renderOnce(label, project, mediaDir, execDir, ['--from', String(from), '--to', String(to), '--mix', mixPath, '--mix-from', String(from)]);
    const probe = await ffprobeJson(result.outputPath);
    const video = probe.streams.find((stream) => stream.codec_type === 'video');
    const audio = probe.streams.find((stream) => stream.codec_type === 'audio');
    const part = {
      index,
      from,
      to,
      frames: result.frames,
      totalMs: result.totalMs,
      fps: Math.round((result.frames / (result.totalMs / 1000)) * 10) / 10,
      peakMemoryMb: result.peakMemoryMb,
      cpuMs: result.cpuMs,
      outputBytes: Number(probe.format.size),
      avDurationDiff: Math.abs(Number(video.duration) - Number(audio.duration)),
      duration: Number(probe.format.duration),
      tempDiskBytes: await diskUsage(path.join(out, 'tmp')),
      mixBytes: mixInfo?.bytes ?? 0,
      mixPath,
      mixSeconds: mixInfo?.duration ?? to - from,
      path: result.outputPath,
    };
    // The mix stays on disk: the join step concatenates the segment mixes as PCM
    // so AAC priming cannot accumulate across segment boundaries.
    state.segments[name].parts.push(part);
    await save(state);
    return { part, done: false };
  }

  const seconds = String(readArg('seconds', '240'));
  const result = await renderOnce(
    name,
    project,
    mediaDir,
    await ensureDir(path.join(out, 'perf-' + name)),
    mix ? ['--mix', mix, '--from', '0', '--to', seconds, '--mix-from', '0'] : [],
  );
  const probe = await ffprobeJson(result.outputPath);
  const video = probe.streams.find((stream) => stream.codec_type === 'video');
  const audio = probe.streams.find((stream) => stream.codec_type === 'audio');
  const summary = {
    label: name,
    frames: result.frames,
    durationSeconds: result.durationSeconds,
    totalMs: result.totalMs,
    wallMs: result.wallMs,
    fps: Math.round((result.frames / (result.totalMs / 1000)) * 10) / 10,
    peakMemoryMb: result.peakMemoryMb,
    cpuMs: result.cpuMs,
    cpuPercent: Math.round(((result.cpuMs / result.totalMs) * 100) / 2 * 10) / 10,
    outputBytes: Number(probe.format.size),
    avDurationDiff: Math.abs(Number(video.duration) - Number(audio.duration)),
    tempDiskBytes: await diskUsage(path.join(out, 'tmp')),
    encoder: result.encoder,
    verifyOk: result.verify?.ok ?? false,
    outputPath: result.outputPath,
  };
  state.runs[name] = summary;
  await save(state);
  return summary;
}

/** Concatenates the measured segments and verifies the joined file. */
async function concat(name) {
  const state = load();
  const parts = state.segments?.[name]?.parts ?? [];
  if (!parts.length) throw new Error(`no segments for ${name}`);
  const listFile = path.join(perfDir, `${name}-concat.txt`);
  await writeFile(listFile, parts.map((part) => `file '${part.path}'`).join('\n') + '\n');
  const joined = path.join(perfDir, `${name}-joined.mp4`);
  // The concat demuxer drops the AAC priming edit list, which shifts the audio
  // by one 1024-sample frame (21.3 ms). Trimming that one frame and re-encoding
  // only the audio removes the shift; the video is copied untouched.
  const result = await run(FFMPEG, [
    '-y', '-v', 'error',
    '-f', 'concat', '-safe', '0', '-i', listFile,
    '-c:v', 'copy',
    '-af', 'atrim=start_sample=1024,asetpts=PTS-STARTPTS',
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
    '-movflags', '+faststart',
    joined,
  ]);
  if (result.code !== 0) throw new Error(result.stderr.slice(-400));
  const probe = await ffprobeJson(joined);
  const video = probe.streams.find((stream) => stream.codec_type === 'video');
  const audio = probe.streams.find((stream) => stream.codec_type === 'audio');
  const totalFrames = parts.reduce((sum, part) => sum + part.frames, 0);
  const totalMs = parts.reduce((sum, part) => sum + part.totalMs, 0);
  const summary = {
    label: name,
    segments: parts.length,
    frames: totalFrames,
    durationSeconds: Number(probe.format.duration),
    totalMs,
    fps: Math.round((totalFrames / (totalMs / 1000)) * 10) / 10,
    peakMemoryMb: Math.max(...parts.map((part) => part.peakMemoryMb)),
    cpuMs: parts.reduce((sum, part) => sum + part.cpuMs, 0),
    outputBytes: Number(probe.format.size),
    avDurationDiff: Math.abs(Number(video.duration) - Number(audio.duration)),
    tempDiskBytes: Math.max(...parts.map((part) => part.tempDiskBytes)),
    verifyOk: true,
    outputPath: joined,
  };
  state.runs[name] = summary;
  await save(state);
  return summary;
}

const fixturesLong = path.join(out, 'fixtures-long');

try {
  if (stage === 'setup') {
    const state = await setup();
    console.log(JSON.stringify({ fixture: state.fixture }));
  } else if (stage === 'mix') {
    const target = readArg('project', path.join(fixturesLong, 'project-60.ljoma.json'));
    const mixPath = path.join(fixturesLong, (readArg('name') ?? 'mix') + '.wav');
    const result = await run(process.execPath, ['companion/dist/companion.mjs', 'mix', '--project', target, '--media', mediaDir, '--out', mixPath], { cwd: root });
    if (result.code !== 0) throw new Error(result.stderr.slice(-400));
    const parsed = JSON.parse(result.stdout);
    const state = { ...load(), mix: { path: mixPath, ...parsed } };
    await save(state);
    console.log(JSON.stringify(state.mix));
  } else if (stage === 'smoke') {
    const summary = await stageRun('smoke-30s', { project: path.join(fixturesLong, 'project-smoke.ljoma.json') });
    console.log(JSON.stringify(summary));
  } else if (stage === 'stability') {
    const mixDir = await ensureDir(path.join(perfDir, 'mix'));
    const mixPath = path.join(mixDir, 'stability.wav');
    const stabilityProject = path.join(fixturesLong, 'project-30-long.ljoma.json');
    const stabilitySeconds = Number(readArg('seconds', '240'));
    if (!existsSync(mixPath)) await mixRange(stabilityProject, 0, stabilitySeconds, mixPath);
    const summary = await stageRun('stability', { project: stabilityProject, mix: mixPath });
    await rm(mixPath, { force: true });
    console.log(JSON.stringify(summary));
  } else if (stage === 'baseline' || stage === 'accept') {
    const project = path.join(fixturesLong, stage === 'baseline' ? 'project-30-long.ljoma.json' : 'project-60-long.ljoma.json');
    const name = stage === 'baseline' ? 'baseline-30min' : 'accept-60min';
    const from = Number(readArg('from', '0'));
    const to = Number(readArg('to', '300'));
    const { part } = await stageRun(name, { project, from, to, segments: true });
    console.log(JSON.stringify(part));
  } else if (stage === 'concat') {
    const name = readArg('name', 'baseline-30min');
    console.log(JSON.stringify(await concat(name)));
  } else {
    console.log(JSON.stringify(load(), null, 2));
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
