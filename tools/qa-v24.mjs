#!/usr/bin/env node
/**
 * Visualizer V2.4 QA — bundling + entry point.
 *
 * The scenarios in `tools/v24-qa/main.ts` import the app's TypeScript sources,
 * so esbuild bundles them and node runs the bundle. Everything is written under
 * `--out` (default `/workspace/downloads/ljoma-v24-qa`); no media enters the
 * repo.
 *
 *   node tools/qa-v24.mjs --mode stills
 *   node tools/qa-v24.mjs --mode ring
 *   node tools/qa-v24.mjs --mode motion
 *   node tools/qa-v24.mjs --mode color
 *   node tools/qa-v24.mjs --mode bounds
 *   node tools/qa-v24.mjs --mode video
 *   node tools/qa-v24.mjs --mode export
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
const out = path.resolve(readArg('out', '/workspace/downloads/ljoma-v24-qa'));
const mode = readArg('mode', 'stills');
const bundleDir = path.join(root, 'node_modules', '.cache');
await mkdir(bundleDir, { recursive: true });
const bundle = path.join(bundleDir, 'ljoma-v24-qa.mjs');

await build({
  entryPoints: [
    path.join(
      root,
      mode === 'browser'
        ? 'tools/v24-qa/browser.ts'
        : mode === 'browser241'
          ? 'tools/v24-qa/browser241.ts'
          : mode === 'parity'
            ? 'tools/v24-qa/parity.ts'
            : 'tools/v24-qa/main.ts',
    ),
  ],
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
if (mode === 'browser') await module.main(out, Number(readArg('port', '4189')));
  else if (mode === 'browser241') await module.main(out, Number(readArg('port', '4191')));
else if (mode === 'parity') await module.main(out, Number(readArg('port', '4190')));
else await module.main(mode, out);
