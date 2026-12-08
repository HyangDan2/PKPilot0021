#!/usr/bin/env node
/**
 * LJÓMA — Reactive Polish 02 QA runner.
 *
 * The scenarios live in `tools/ljoma-reactive/`, import the app's own TypeScript
 * sources, and are bundled with esbuild so node can run them. Everything is
 * written under `/workspace/downloads/ljoma-aurora-mist-02/`; no media enters
 * the repo.
 *
 *   node tools/qa-ljoma-reactive.mjs --mode stills --label after
 *   node tools/qa-ljoma-reactive.mjs --mode spectrum --label after
 *   node tools/qa-ljoma-reactive.mjs --mode video
 *   node tools/qa-ljoma-reactive.mjs --mode perf
 *   node tools/qa-ljoma-reactive.mjs --mode browser
 *   node tools/qa-ljoma-reactive.mjs --mode parity
 *   node tools/qa-ljoma-reactive.mjs --mode compare
 *   node tools/qa-ljoma-reactive.mjs --mode all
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
const out = path.resolve(readArg('out', '/workspace/downloads/ljoma-aurora-mist-02'));
const label = readArg('label', 'after');
await mkdir(out, { recursive: true });
const mode = readArg('mode', 'all');
const bundleDir = path.join(root, 'node_modules', '.cache');
await mkdir(bundleDir, { recursive: true });

async function run(entry, name) {
  const bundle = path.join(bundleDir, `ljoma-reactive-qa-${name}.mjs`);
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

const modes =
  mode === 'all'
    ? ['stills', 'spectrum', 'video', 'browser', 'perf', 'parity', 'compare']
    : [mode];

for (const step of modes) {
  if (step === 'browser') {
    const module = await run('tools/ljoma-reactive/browser.ts', 'browser');
    await module.browserMain(out, Number(readArg('port', '4198')));
    continue;
  }
  if (step === 'parity') {
    const offline = await run('tools/ljoma-reactive/main.ts', 'main');
    await offline.main('parity', out, label);
    const module = await run('tools/ljoma-reactive/browser.ts', 'browser');
    await module.parityMain(out, Number(readArg('parityport', '4199')));
    continue;
  }
  if (step === 'compare') {
    const module = await run('tools/ljoma-reactive/compare.ts', 'compare');
    await module.compose(out);
    continue;
  }
  const module = await run('tools/ljoma-reactive/main.ts', 'main');
  await module.main(step, out, label);
}
