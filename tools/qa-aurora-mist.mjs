#!/usr/bin/env node
/**
 * LJÓMA — Aurora Mist Polish 01 QA runner.
 *
 * The scenarios live in `tools/aurora-mist/`, import the app's own TypeScript
 * sources, and are bundled with esbuild so node can run them. Everything is
 * written under `/workspace/downloads/ljoma-aurora-mist-01/`; no media enters
 * the repo.
 *
 *   node tools/qa-aurora-mist.mjs --mode stills   offline stills (the visual review set)
 *   node tools/qa-aurora-mist.mjs --mode video    the eight 10 s samples
 *   node tools/qa-aurora-mist.mjs --mode perf     offline frame time + heap
 *   node tools/qa-aurora-mist.mjs --mode browser  real-UI desktop/mobile screenshots, FPS, controls
 *   node tools/qa-aurora-mist.mjs --mode parity   preview vs export PSNR / SSIM
 *   node tools/qa-aurora-mist.mjs --mode all      everything above, in order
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

const root = process.cwd();
const out = path.resolve(readArg('out', '/workspace/downloads/ljoma-aurora-mist-01'));
await mkdir(out, { recursive: true });
const mode = readArg('mode', 'all');
const bundleDir = path.join(root, 'node_modules', '.cache');
await mkdir(bundleDir, { recursive: true });

async function run(entry, name) {
  const bundle = path.join(bundleDir, `ljoma-aurora-mist-qa-${name}.mjs`);
  await build({
    entryPoints: [path.join(root, entry)],
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'esm',
    outfile: bundle,
    external: ['skia-canvas', 'playwright-core'],
    logLevel: 'warning',
    sourcemap: false,
  });
  return import(pathToFileURL(bundle).href);
}

const modes = mode === 'all' ? ['stills', 'video', 'browser', 'perf', 'parity'] : [mode];
for (const step of modes) {
  if (step === 'browser') {
    const module = await run('tools/aurora-mist/browser.ts', 'browser');
    await module.browserMain(out, Number(readArg('port', '4198')));
    continue;
  }
  if (step === 'parity') {
    const offline = await run('tools/aurora-mist/main.ts', 'main');
    await offline.main('parity', out);
    const module = await run('tools/aurora-mist/browser.ts', 'browser');
    await module.parityMain(out, Number(readArg('parityport', '4199')));
    continue;
  }
  const module = await run('tools/aurora-mist/main.ts', 'main');
  await module.main(step, out);
}
