#!/usr/bin/env node
/**
 * RC2 — memory / CPU / GPU measurement around any command (deliverable 6).
 *
 *   node tools/rc2/measure.mjs --out ./measure.json -- \
 *     node companion/dist/companion.mjs render --project p.ljoma.json --media ./songs --out ./out --name long
 *
 * Samples the command's whole process tree every 2 seconds (the render process,
 * the H.264 encoder and — when a background video is present — the decoder) and
 * reports peak resident memory, average CPU and how many FFmpeg children ran at
 * once. GPU presence is probed, not assumed: `nvidia-smi` when installed,
 * FFmpeg's hwaccel list otherwise, and the report says which one it was.
 */

import path from 'node:path';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { startSampler, probeGpu } from './sampler.mjs';

const args = process.argv.slice(2);
const readArg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const separator = args.indexOf('--');
const command = separator >= 0 ? args.slice(separator + 1) : [];
if (!command.length) {
  console.error('usage: node tools/rc2/measure.mjs [--out report.json] -- <command …>');
  process.exit(2);
}
const OUT = path.resolve(readArg('out', 'rc2-measure.json'));
const INTERVAL = Number(readArg('interval', '2')) * 1000;

const startedAt = Date.now();
const child = spawn(command[0], command.slice(1), { stdio: ['ignore', 'inherit', 'inherit'], env: process.env });
const sampler = startSampler(child.pid, INTERVAL);
const gpu = await probeGpu();
const code = await new Promise((resolve) => child.on('close', (value) => resolve(value ?? -1)));
const summary = sampler.stop();
const wallMs = Date.now() - startedAt;

const report = {
  generatedAt: new Date().toISOString(),
  command: command.join(' '),
  exitCode: code,
  wallMs,
  peakRssMb: summary.peakRssMb,
  avgCpuPct: summary.avgCpuPct,
  ffmpegPeak: Math.max(0, ...summary.samples.map((entry) => entry.ffmpeg)),
  samples: summary.samples.length,
  gpu,
  timeline: summary.samples.map((entry) => ({ t: Math.round((entry.at - startedAt) / 1000), rssMb: entry.rssMb, cpuMs: entry.cpuMs, procs: entry.processes })),
};
await mkdir(path.dirname(OUT), { recursive: true });
await writeFile(OUT, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ exitCode: code, wallMs, peakRssMb: report.peakRssMb, avgCpuPct: report.avgCpuPct, ffmpegPeak: report.ffmpegPeak, gpu: gpu.available ? gpu.detail : 'none', report: OUT }, null, 2));
process.exitCode = code;
