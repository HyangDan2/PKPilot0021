#!/usr/bin/env node
/**
 * LJÓMA V3 Gate 2 QA — bundling + entry point.
 *
 * The scenarios live in `tools/v3-gate2/`, import the app's own TypeScript
 * sources, and are bundled with esbuild so node can run them. Everything is
 * written under `/workspace/downloads/ljoma-v3-gate2/`; no media enters the repo.
 *
 *   node tools/qa-v3-gate2.mjs --mode video     comparison clips (Phase 2, six stacked, compositions)
 *   node tools/qa-v3-gate2.mjs --mode stills     offline 1080p stills
 *   node tools/qa-v3-gate2.mjs --mode perf       offline frame time + memory
 *   node tools/qa-v3-gate2.mjs --mode browser    Desktop/Mobile real-UI screenshots + FPS + preview capture
 *   node tools/qa-v3-gate2.mjs --mode parity     preview vs export PSNR
 *   node tools/qa-v3-gate2.mjs --mode all        everything above, in order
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
const out = path.resolve(readArg('out', '/workspace/downloads/ljoma-v3-gate2'));
await mkdir(out, { recursive: true });
const mode = readArg('mode', 'all');
const bundleDir = path.join(root, 'node_modules', '.cache');
await mkdir(bundleDir, { recursive: true });

async function run(entry, name) {
  const bundle = path.join(bundleDir, `ljoma-v3-gate2-qa-${name}.mjs`);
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
  const module = await import(pathToFileURL(bundle).href);
  return module;
}

const modes = mode === 'all' ? ['video', 'stills', 'perf', 'browser', 'parity'] : [mode];
for (const step of modes) {
  if (step === 'browser') {
    const module = await run('tools/v3-gate2/browser.ts', 'browser');
    await module.browserMain(out, Number(readArg('port', '4196')));
    continue;
  }
  if (step === 'parity') {
    const offline = await run('tools/v3-gate2/main.ts', 'main');
    await offline.main('parity', out);
    const module = await run('tools/v3-gate2/browser.ts', 'browser');
    await module.parityMain(out, Number(readArg('parityport', '4197')));
    continue;
  }
  const module = await run('tools/v3-gate2/main.ts', 'main');
  await module.main(step, out);
}
