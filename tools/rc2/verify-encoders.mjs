#!/usr/bin/env node
/**
 * RC2 — hardware encoder verification (deliverable 4).
 *
 * "Listed in `ffmpeg -encoders`" is not evidence. The companion already encodes
 * a real 320×240 test pattern with each candidate and reads it back with
 * FFprobe; this script runs that check on this machine and prints the table the
 * release gate needs, together with the exact commands for macOS and Windows.
 *
 *   node tools/rc2/verify-encoders.mjs [--out encoders.json]
 */

import path from 'node:path';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';

const args = process.argv.slice(2);
const readArg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const ROOT = path.resolve(new URL('../..', import.meta.url).pathname);
const OUT = path.resolve(readArg('out', '/workspace/downloads/ljoma-rc2-qa/encoders.json'));
const companion = path.join(ROOT, 'companion', 'dist', 'companion.mjs');

const result = await new Promise((resolve) => {
  const child = spawn(process.execPath, [companion, 'capabilities'], { cwd: ROOT, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  child.stdout.on('data', (chunk) => (out += chunk.toString()));
  child.stderr.on('data', (chunk) => (err += chunk.toString()));
  child.on('close', (code) => resolve({ code, out, err }));
});
if (result.code !== 0) {
  console.error(result.err || result.out);
  process.exit(result.code || 1);
}
const report = JSON.parse(result.out);

const rows = report.encoders.map((entry) => ({
  id: entry.id,
  label: entry.label,
  kind: entry.kind,
  compiled: entry.compiled,
  verified: entry.verified,
  detail: entry.testDetail ?? entry.error ?? '',
}));
const verified = rows.filter((row) => row.verified);
const report_out = {
  generatedAt: new Date().toISOString(),
  platform: report.platform,
  tools: report.tools,
  hwaccels: report.hwaccels,
  preferred: report.preferred,
  encoders: rows,
  verified: verified.map((row) => row.id),
};
await mkdir(path.dirname(OUT), { recursive: true });
await writeFile(OUT, JSON.stringify(report_out, null, 2) + '\n');

console.log(`platform: ${report.platform} · ffmpeg: ${report.tools.version}`);
console.log(`ffmpeg:   ${report.tools.ffmpeg} (${report.tools.source}) · ffprobe: ${report.tools.ffprobe ?? 'not found'}`);
console.log(`hwaccels: ${report.hwaccels.join(', ') || 'none reported'}`);
console.log('');
console.log('encoder                      kind      compiled  verified  detail');
for (const row of rows) {
  console.log(`${row.id.padEnd(28)} ${row.kind.padEnd(9)} ${String(row.compiled).padEnd(9)} ${String(row.verified).padEnd(9)} ${row.detail}`);
}
console.log('');
console.log(`preferred for auto: ${report.preferred ?? 'none — no encoder passed the test encode'}`);
console.log(`report: ${OUT}`);
console.log('');
console.log('Release gate: run this on each target machine and attach the JSON.');
console.log('  macOS   : node tools/rc2/verify-encoders.mjs --out encoders-macos.json');
console.log('            (expect h264_videotoolbox verified on Apple Silicon and Intel)');
console.log('  Windows : node tools/rc2/verify-encoders.mjs --out encoders-windows.json');
console.log('            (expect h264_nvenc / h264_qsv / h264_amf only on the hardware that has them;');
console.log('             a candidate that is listed but not verified is reported, never used)');
process.exitCode = verified.length ? 0 : 1;
