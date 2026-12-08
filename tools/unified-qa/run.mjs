#!/usr/bin/env node
/**
 * LJÓMA Unified Visualizer — QA bundler.
 *
 * `tools/unified-qa/main.ts` imports the app's TypeScript sources, so esbuild
 * bundles it and node runs the bundle. The same file is run in the baseline
 * worktree (`3aaad05`) and in `refactor/unified-visualizer`, which is what makes
 * the Before/After sheets a code comparison rather than two different harnesses.
 *
 *   node tools/unified-qa/run.mjs --set after
 *   node tools/unified-qa/run.mjs --set before --out /workspace/downloads/ljoma-unified-visualizer
 *   node tools/unified-qa/run.mjs --compare        # metrics + contact sheets
 */

import { build } from 'esbuild';
import { mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const args = process.argv.slice(2);
const readArg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const has = (name) => args.includes(`--${name}`);

const root = process.cwd();
const out = path.resolve(readArg('out', '/workspace/downloads/ljoma-unified-visualizer'));
const set = readArg('set', 'after');
const time = Number(readArg('time', '6.4'));
const start = Number(readArg('start', '24'));
const seconds = Number(readArg('seconds', '12'));
const audio = readArg('audio', path.join(root, 'public/samples/audio/dynamic.mp3'));
const ffmpeg = readArg('ffmpeg', '/workspace/.tools/ffmpeg/ffmpeg');

const bundleDir = path.join(root, '.qa-cache');
await mkdir(bundleDir, { recursive: true });
const bundle = path.join(bundleDir, 'unified-qa.mjs');

await build({
  entryPoints: [path.join(root, 'tools/unified-qa/main.ts')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  outfile: bundle,
  external: ['skia-canvas'],
  logLevel: 'warning',
  sourcemap: false,
});

const module = await import(pathToFileURL(bundle).href);

if (has('compare')) {
  const ids = module.SHEETS.flat();
  const rows = module.compareAll(out, ids);
  const files = module.sheets(out);
  const identical = rows.filter((row) => row.identity === 1).length;
  const worst = rows.reduce((acc, row) => (row.ssim < acc.ssim ? row : acc), rows[0]);
  console.log(`\nCompared ${rows.length} looks · pixel-identical ${identical}/${rows.length}`);
  console.log(`Lowest SSIM: ${worst.id} ${worst.ssim} (PSNR ${worst.psnr} dB, changed ${(worst.changedRatio * 100).toFixed(2)}%)`);
  for (const row of rows) {
    console.log(`  ${row.identity === 1 ? 'IDENTICAL' : 'DIFF     '}  ${String(row.id).padEnd(16)} ssim ${row.ssim}  psnr ${row.psnr}  changed ${(Number(row.changedRatio) * 100).toFixed(2)}%`);
  }
  console.log(`\nContact sheets: ${files.join(', ')}`);
} else {
  await mkdir(path.join(out, set), { recursive: true });
  const report = await module.main({ set, out, audio, ffmpeg, time, start, seconds });
  const timingsPath = path.join(out, `timings-${set}.json`);
  const { writeFileSync } = await import('node:fs');
  writeFileSync(timingsPath, JSON.stringify(report.timings, null, 2));
  console.log(`\n${set}: ${report.presets.length} looks rendered`);
  console.log(`  stills: ${path.join(out, set)}`);
  console.log(`  ms/frame: ${Object.entries(report.timings).map(([id, ms]) => `${id} ${ms}`).join(' · ')}`);
  console.log(`  timings: ${timingsPath}`);
}
