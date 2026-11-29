#!/usr/bin/env node
/**
 * Visualizer V2 QA — bundling + entry point.
 *
 * The scenarios in `tools/v2-qa/main.ts` import the app's TypeScript sources, so
 * esbuild bundles them and node runs the bundle. Everything is written under
 * `/workspace/downloads/ljoma-visualizer-v2-qa/`; no media enters the repo.
 *
 *   node tools/qa-visualizer-v2.mjs --mode stills
 *   node tools/qa-visualizer-v2.mjs --mode matrix
 *   node tools/qa-visualizer-v2.mjs --mode samples
 *   node tools/qa-visualizer-v2.mjs --mode export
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
const out = path.resolve(readArg('out', '/workspace/downloads/ljoma-visualizer-v2-qa'));
const mode = readArg('mode', 'samples');
// The bundle must sit inside the repo so node resolves `skia-canvas` from
// node_modules; it is throw-away build output, not an artefact.
const bundleDir = path.join(root, 'node_modules', '.cache');
await mkdir(bundleDir, { recursive: true });
const bundle = path.join(bundleDir, 'ljoma-v2-qa.mjs');

const entry = mode === 'browser' ? path.join(root, 'tools/v2-qa/browser.ts') : path.join(root, 'tools/v2-qa/main.ts');
await build({
  entryPoints: [entry],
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
if (mode === 'browser') await module.main(out, Number(readArg('port', '4188')));
else await module.main(mode, out);
