#!/usr/bin/env node
/**
 * LJÓMA V3 Gate 1 QA — bundling + entry point.
 *
 * The scenarios import the app's own TypeScript sources, so esbuild bundles them
 * and node runs the bundle. Everything is written under
 * `/workspace/downloads/ljoma-v3-gate1/`; no media enters the repo.
 *
 *   node tools/qa-v3.mjs --mode video     comparison clips (colour + VFX)
 *   node tools/qa-v3.mjs --mode stills     offline 1080p stills
 *   node tools/qa-v3.mjs --mode perf       offline frame time + memory
 *   node tools/qa-v3.mjs --mode perf:long  perf + the 10-minute MP4 export
 *   node tools/qa-v3.mjs --mode vqa        VQA-01…10 stills, strips and metrics
 *   node tools/qa-v3.mjs --mode browser    Desktop/Mobile real-UI screenshots + preview capture
 *   node tools/qa-v3.mjs --mode fps        Desktop/Mobile real-UI frame-rate qualification (FIX-07)
 *   node tools/qa-v3.mjs --mode parity     preview vs export PSNR
 *   node tools/qa-v3.mjs --mode all        everything above, in order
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
const out = path.resolve(readArg('out', '/workspace/downloads/ljoma-v3-gate1'));
await mkdir(out, { recursive: true });
const mode = readArg('mode', 'all');
const bundleDir = path.join(root, 'node_modules', '.cache');
await mkdir(bundleDir, { recursive: true });

async function run(entry, name) {
  const bundle = path.join(bundleDir, `ljoma-v3-qa-${name}.mjs`);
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

const modes = mode === 'all' ? ['video', 'stills', 'vqa', 'perf', 'browser', 'fps', 'parity'] : [mode];
for (const step of modes) {
  if (step === 'browser') {
    const module = await run('tools/v3-qa/browser.ts', 'browser');
    await module.browserMain(out, Number(readArg('port', '4193')));
    continue;
  }
  if (step === 'fps') {
    const module = await run('tools/v3-qa/fps.ts', 'fps');
    await module.fpsMain(out, Number(readArg('fpsport', '4195')), {
      long: readArg('long', '') === '1',
      views: readArg('views', '') ? readArg('views', '').split(',') : undefined,
      longFrames: readArg('frames', '') ? Number(readArg('frames', '')) : undefined,
      longScene: readArg('longscene', '') || undefined,
      matrix: readArg('matrix', '') === '0' ? false : undefined,
    });
    continue;
  }
  if (step === 'perf' || step === 'perf:long') {
    const module = await run('tools/v3-qa/perf.ts', 'perf');
    const segment = readArg('segment', '');
    if (segment !== '') {
      await module.perfMain(out, {
        segment: {
          index: Number(segment),
          segments: Number(readArg('segments', '4')),
          preset: readArg('preset', 'veryfast'),
        },
      });
    } else {
      await module.perfMain(out, { long: step === 'perf:long' });
    }
    continue;
  }
  if (step === 'vqa') {
    const module = await run('tools/v3-qa/vqa.ts', 'vqa');
    await module.vqaMain(out);
    continue;
  }
  if (step === 'parity') {
    const offline = await run('tools/v3-qa/main.ts', 'main');
    await offline.main('parity', out);
    const module = await run('tools/v3-qa/browser.ts', 'browser');
    await module.parityMain(out, Number(readArg('parityport', '4194')));
    continue;
  }
  const module = await run('tools/v3-qa/main.ts', 'main');
  await module.main(step, out);
}
