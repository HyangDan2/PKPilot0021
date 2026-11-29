#!/usr/bin/env node
/**
 * Measures the *actual* A/V sync of a finished file, separately from the
 * duration difference FFprobe reports.
 *
 * Method: the mix that went into the render is known. The audio decoded from the
 * MP4 is cross-correlated with it over the first seconds; the lag with the
 * highest correlation is the offset between "where the audio should be at t=0"
 * and "where it is". The video side is checked with the first/last frame PTS and
 * the frame count, so a frame-level shift would show up too.
 *
 *   node tools/qa-sync.mjs --file <x.mp4> --mix <mix.wav> [--seconds 8]
 */

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ensureDir, ffprobeJson, run } from './qa-lib.mjs';

const args = process.argv.slice(2);
const readArg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};

const FFMPEG = process.env.FFMPEG ?? '/workspace/.tools/ffmpeg/ffmpeg';
const FFPROBE = process.env.FFPROBE ?? '/workspace/.tools/ffmpeg/ffprobe';
const file = path.resolve(readArg('file', ''));
const mix = path.resolve(readArg('mix', ''));
const seconds = Number(readArg('seconds', '8'));
const out = path.resolve(readArg('out', '/workspace/downloads/ljoma-phase-c-qa/sync'));
await ensureDir(out);

/** Decodes a stereo f32le stream, returns the mono fold and the rate. */
async function decodeMono(target, extra = []) {
  const result = await run(FFMPEG, ['-v', 'error', ...extra, '-i', target, '-ac', '1', '-ar', '48000', '-f', 'f32le', 'pipe:1']);
  if (result.code !== 0) throw new Error(result.stderr.slice(-300));
  const buffer = result.stdoutBuffer;
  const view = new Float32Array(buffer.buffer, buffer.byteOffset, Math.floor(buffer.length / 4));
  return Float32Array.from(view);
}

async function probe(filePath) {
  return ffprobeJson(filePath);
}

const report = { file, mix, seconds, video: {}, audio: {}, sync: {} };

const videoProbe = await probe(file);
const video = videoProbe.streams.find((stream) => stream.codec_type === 'video');
const audio = videoProbe.streams.find((stream) => stream.codec_type === 'audio');
report.video = {
  codec: video?.codec_name,
  frames: Number(video?.nb_frames ?? 0),
  fps: video?.avg_frame_rate,
  duration: Number(video?.duration),
  startTime: Number(video?.start_time ?? 0),
};
report.audio = {
  codec: audio?.codec_name,
  duration: Number(audio?.duration),
  startTime: Number(audio?.start_time ?? 0),
  sampleRate: Number(audio?.sample_rate),
};
report.sync.durationDifference = Math.abs(report.video.duration - report.audio.duration);
report.sync.audioContainerStart = report.audio.startTime;

// First and last frame timestamps.
const frameTimes = await run(FFPROBE, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'frame=pts_time', '-of', 'csv=p=0', file]);
const times = frameTimes.stdout.split('\n').map((line) => Number(line.trim())).filter((value) => Number.isFinite(value));
report.sync.firstFramePts = times[0] ?? null;
report.sync.lastFramePts = times.length ? times[times.length - 1] : null;
report.sync.frameCount = times.length;

// Cross-correlate the first seconds of the muxed audio with the known mix.
const window = Math.round(seconds * 48000);
const mixMono = await decodeMono(mix, ['-t', String(seconds)]);
const muxMono = await decodeMono(file, ['-t', String(seconds)]);
const compare = Math.min(window, Math.min(mixMono.length, muxMono.length) - 1);
const maxLag = 2400; // ±50 ms is plenty for a container offset
let bestLag = 0;
let best = -Infinity;
for (let lag = -maxLag; lag <= maxLag; lag += 1) {
  let sum = 0;
  let energyA = 0;
  let energyB = 0;
  for (let i = 0; i < compare; i += 8) {
    const index = i + lag;
    if (index < 0 || index >= muxMono.length) continue;
    const a = mixMono[i];
    const b = muxMono[index];
    sum += a * b;
    energyA += a * a;
    energyB += b * b;
  }
  const score = sum / Math.sqrt(Math.max(1e-9, energyA * energyB));
  if (score > best) {
    best = score;
    bestLag = lag;
  }
}
report.sync.sampleLag = bestLag;
report.sync.milliseconds = Math.round((bestLag / 48000) * 1000 * 1000) / 1000;
report.sync.correlation = Math.round(best * 10000) / 10000;

// Decode the first few A/V frames once more to catch a silent-start offset.
report.sync.firstAudioSampleNonZero = (() => {
  for (let i = 0; i < Math.min(muxMono.length, 48000); i += 1) {
    if (Math.abs(muxMono[i]) > 0.0005) return i;
  }
  return null;
})();

console.log(JSON.stringify(report, null, 2));
await writeFile(path.join(out, `sync-${path.basename(file, '.mp4')}.json`), JSON.stringify(report, null, 2));
