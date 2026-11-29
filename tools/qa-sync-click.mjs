#!/usr/bin/env node
/**
 * A/V sync with a click track.
 *
 * A periodic music signal has ambiguous autocorrelation, so sync is measured on
 * a purpose-made track: one sharp click every 250 ms. The click positions are
 * found in the mix and in the audio decoded from the MP4; the difference is the
 * real A/V offset, independent of the duration difference FFprobe reports.
 *
 *   node tools/qa-sync-click.mjs [--seconds 6] [--segments 3]
 */

import path from 'node:path';
import { writeFile, readFile, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { ensureDir, ffprobeJson, run } from './qa-lib.mjs';

const args = process.argv.slice(2);
const readArg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};

const FFMPEG = process.env.FFMPEG ?? '/workspace/.tools/ffmpeg/ffmpeg';
const out = path.resolve(readArg('out', '/workspace/downloads/ljoma-phase-c-qa/sync'));
const seconds = Number(readArg('seconds', '6'));
const segments = Number(readArg('segments', '3'));
await ensureDir(out);
const work = await ensureDir(path.join(out, 'click'));

/** 250 ms click track: a 2 ms impulse followed by silence. */
function makeClicks(dir, duration) {
  const rate = 48000;
  const samples = Math.round(duration * rate);
  const data = new Float32Array(samples);
  const period = Math.round(0.25 * rate);
  for (let i = 0; i < samples; i += period) {
    for (let k = 0; k < 96 && i + k < samples; k += 1) data[i + k] = Math.sin((2 * Math.PI * 1800 * k) / rate) * (1 - k / 96);
  }
  const file = path.join(dir, 'clicks.raw');
  return { file, data, rate };
}

async function encodeWav(rawFile, data, rate, file) {
  await writeFile(rawFile, Buffer.from(data.buffer, data.byteOffset, data.length * 4));
  const result = await run(FFMPEG, ['-y', '-v', 'error', '-f', 'f32le', '-ar', String(rate), '-ac', '1', '-i', rawFile, '-ac', '2', '-c:a', 'pcm_s16le', file]);
  if (result.code !== 0) throw new Error(result.stderr.slice(-300));
  return file;
}

async function decodeMono(file, extra = []) {
  const result = await run(FFMPEG, ['-v', 'error', ...extra, '-i', file, '-ac', '1', '-ar', '48000', '-f', 'f32le', 'pipe:1']);
  if (result.code !== 0) throw new Error(result.stderr.slice(-300));
  const buffer = result.stdoutBuffer;
  return Float32Array.from(new Float32Array(buffer.buffer, buffer.byteOffset, Math.floor(buffer.length / 4)));
}

/** Sample indices of sharp onsets (click starts). */
function onsets(signal, threshold = 0.05) {
  const found = [];
  let armed = true;
  for (let i = 0; i < signal.length; i += 1) {
    const value = Math.abs(signal[i]);
    if (armed && value > threshold) {
      found.push(i);
      armed = false;
    } else if (!armed && value < threshold * 0.2) {
      armed = true;
    }
  }
  return found;
}

const duration = seconds * segments + 0.5;
const { file: rawFile, data } = makeClicks(work, duration);
const wav = await encodeWav(rawFile, data, 48000, path.join(work, 'clicks.wav'));
await rm(rawFile, { force: true });

// A minimal project: one track, default scene, no effects.
const fixturesDir = path.join(out, '..', 'fixtures');
const template = JSON.parse(await readFile(path.join(fixturesDir, 'project.ljoma.json'), 'utf8'));
const project = {
  ...template,
  name: 'Click sync',
  tracks: [
    {
      ...template.tracks[0],
      id: 'click-1',
      fileName: 'clicks.wav',
      title: 'Click',
      duration,
      trimStart: 0,
      trimEnd: duration,
      crossfade: 0,
      fadeIn: 0,
      fadeOut: 0,
      lyrics: null,
      missing: false,
    },
  ],
  effects: { ...template.effects, grain: { ...template.effects.grain, enabled: false } },
};
const projectFile = path.join(work, 'click.ljoma.json');
await writeFile(projectFile, JSON.stringify(project, null, 2));

const report = { secondsPerSegment: seconds, segments, parts: [], joined: null };

for (let index = 0; index < segments; index += 1) {
  const from = index * seconds;
  const to = from + seconds;
  const partDir = await ensureDir(path.join(work, `part${index + 1}`));
  const mixResult = await run(process.execPath, ['companion/dist/companion.mjs', 'mix', '--project', projectFile, '--media', work, '--out', path.join(work, `mix${index + 1}.wav`), '--from', String(from), '--to', String(to)], { cwd: process.cwd() });
  if (mixResult.code !== 0) throw new Error(mixResult.stderr.slice(-300));
  const render = await run(process.execPath, ['companion/dist/companion.mjs', 'render', '--project', projectFile, '--media', work, '--out', partDir, '--name', `part${index + 1}`, '--from', String(from), '--to', String(to), '--mix', path.join(work, `mix${index + 1}.wav`), '--mix-from', String(from)], { cwd: process.cwd() });
  if (render.code !== 0) throw new Error(render.stderr.slice(-400));
  const parsed = JSON.parse(render.stdout);
  if (parsed.phase !== 'completed') throw new Error(parsed.error);
  const mixMono = await decodeMono(path.join(work, `mix${index + 1}.wav`));
  const muxMono = await decodeMono(parsed.outputPath);
  const a = onsets(mixMono);
  const b = onsets(muxMono);
  const pairs = Math.min(a.length, b.length, 8);
  const offsets = [];
  for (let i = 0; i < pairs; i += 1) offsets.push(((b[i] - a[i]) / 48000) * 1000);
  offsets.sort((x, y) => x - y);
  const median = offsets.length ? offsets[Math.floor(offsets.length / 2)] : null;
  report.parts.push({ index, from, to, mixOnsets: a.length, muxOnsets: b.length, offsetMs: median === null ? null : Math.round(median * 100) / 100, spreadMs: offsets.length ? Math.round((offsets[offsets.length - 1] - offsets[0]) * 100) / 100 : null, mixPath: path.join(work, `mix${index + 1}.wav`), outputPath: parsed.outputPath });
}

if (segments > 1) {
  const listFile = path.join(work, 'list.txt');
  await writeFile(listFile, report.parts.map((part) => `file '${part.outputPath}'`).join('\n') + '\n');
  // Same join as tools/concat-segments.mjs: video packets copied, audio encoded
  // once from the concatenated PCM so AAC priming cannot accumulate.
  const joined = path.join(work, 'joined.mp4');
  const videoOnly = path.join(work, 'joined-video.mp4');
  const audioOnly = path.join(work, 'joined-audio.m4a');
  const videoResult = await run(FFMPEG, ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', listFile, '-map', '0:v:0', '-c:v', 'copy', '-an', videoOnly]);
  if (videoResult.code !== 0) throw new Error(videoResult.stderr.slice(-300));
  const audioList = path.join(work, 'joined-audio.txt');
  await writeFile(audioList, report.parts.map((part) => `file '${part.mixPath}'`).join('\n') + '\n');
  const audioResult = await run(FFMPEG, ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', audioList, '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', audioOnly]);
  if (audioResult.code !== 0) throw new Error(audioResult.stderr.slice(-300));
  const result = await run(FFMPEG, ['-y', '-v', 'error', '-i', videoOnly, '-i', audioOnly, '-map', '0:v:0', '-map', '1:a:0', '-c', 'copy', '-shortest', '-movflags', '+faststart', joined]);
  if (result.code !== 0) throw new Error(result.stderr.slice(-300));
  const muxMono = await decodeMono(joined);
  const mixMono = await decodeMono(wav, ['-t', String(seconds * segments)]);
  const a = onsets(mixMono);
  const b = onsets(muxMono);
  const pairs = Math.min(a.length, b.length);
  const drift = [];
  for (let i = 0; i < pairs; i += 1) drift.push(((b[i] - a[i]) / 48000) * 1000);
  const tail = drift.slice(-6);
  const head = drift.slice(0, 6);
  const median = (values) => (values.length ? [...values].sort((x, y) => x - y)[Math.floor(values.length / 2)] : null);
  report.joined = {
    file: joined,
    probes: pairs,
    headOffsetMs: median(head) === null ? null : Math.round(median(head) * 100) / 100,
    tailOffsetMs: median(tail) === null ? null : Math.round(median(tail) * 100) / 100,
    driftMs: median(head) !== null && median(tail) !== null ? Math.round((median(tail) - median(head)) * 100) / 100 : null,
    probe: await ffprobeJson(joined).then((probe) => ({ duration: Number(probe.format.duration), frames: Number(probe.streams.find((s) => s.codec_type === 'video')?.nb_frames ?? 0) })),
  };
}

console.log(JSON.stringify(report, null, 2));
await writeFile(path.join(out, 'sync-click.json'), JSON.stringify(report, null, 2));
