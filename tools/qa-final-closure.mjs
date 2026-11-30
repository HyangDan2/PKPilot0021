#!/usr/bin/env node
/**
 * LJÓMA final closure QA — bundler + entry point.
 *
 * The harness imports the app's TypeScript sources (renderer, scene defaults,
 * V2 matrix), so esbuild bundles it and node runs the bundle. Every artefact is
 * written under `/workspace/downloads/ljoma-final-closure-qa/`; no media enters
 * the repository.
 *
 *   node tools/qa-final-closure.mjs --mode all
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
const mode = readArg('mode', 'all');
const bundleDir = path.join(root, 'node_modules', '.cache');
await mkdir(bundleDir, { recursive: true });
const bundle = path.join(bundleDir, 'ljoma-final-closure-qa.mjs');

await build({
  entryPoints: [path.join(root, 'tools/final-closure/main.ts')],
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
await module.main(mode);
