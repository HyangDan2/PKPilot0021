#!/usr/bin/env node
/**
 * LJÓMA V2.1 Premium Visual Polish — UAT bundler.
 *
 * `tools/v21-qa/main.ts` imports the app's TypeScript sources, so esbuild
 * bundles it and node runs the bundle; nothing here draws a visualizer itself.
 * Artefacts stay outside the repository (`/workspace/downloads/...`).
 *
 *   node tools/qa-premium-polish.mjs --mode stills --set after
 *   node tools/qa-premium-polish.mjs --mode stills --set before
 *   node tools/qa-premium-polish.mjs --mode video  --set after
 *   node tools/qa-premium-polish.mjs --mode classic      # the eight Classic presets, before | after
 *
 * Run `--set before` inside a checkout of the baseline (release/v1.0.0-final):
 * the harness is the same file, so the comparison uses one composition, one
 * audio bed and one render path.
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
const out = path.resolve(readArg('out', '/workspace/downloads/ljoma-v21-polish-qa'));
const mode = readArg('mode', 'stills');
const set = readArg('set', 'after');
const seconds = Number(readArg('seconds', '8'));
const start = Number(readArg('start', '24'));
// `time` is relative to the decoded clip, not to the track: the harness hands
// the renderer an 8-second clip that starts at `--start`.
const time = Number(readArg('time', '3.2'));
const CLASSIC_IDS = 'soft-breathing,aurora-silk,idol-bounce,city-groove,bass-impact,digital-beat,stardust,cinematic-rise';
const designs = readArg('designs', mode === 'classic' ? CLASSIC_IDS : 'pure,silk,prism,nova').split(',').map((item) => item.trim());
const audioFile = readArg('audio', '/workspace/downloads/ljoma-rc2-qa/media/lee-rosevere-red-danube.mp3');
const ffmpeg = readArg('ffmpeg', '/workspace/.tools/ffmpeg/ffmpeg');

// The bundle must sit inside the checkout so node resolves `skia-canvas` from
// its node_modules; it is throw-away build output, not an artefact.
const bundleDir = path.join(root, '.qa-cache');
await mkdir(bundleDir, { recursive: true });
const bundle = path.join(bundleDir, 'ljoma-v21-qa.mjs');

await build({
  entryPoints: [path.join(root, 'tools/v21-qa/main.ts')],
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
await module.main({
  mode,
  set,
  out,
  designs,
  seconds,
  start,
  time,
  audioFile,
  ffmpeg,
  root,
});
