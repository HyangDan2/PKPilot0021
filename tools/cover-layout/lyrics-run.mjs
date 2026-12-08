#!/usr/bin/env node
/**
 * Cover Layout — Lyrics QA renders.
 *
 *   node tools/cover-layout/lyrics-run.mjs [--out /workspace/downloads/ljoma-cover-lyrics]
 *
 * Bundles `lyrics.ts` (TypeScript) and draws through the shipping render path on
 * the Skia surface the MP4 renderer uses. The contact sheets, the no-lyrics
 * proof and the four-layout comparison come out of here.
 */
import { build } from 'esbuild';
import { mkdirSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const args = process.argv.slice(2);
const readArg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};

const root = process.cwd();
const out = path.resolve(readArg('out', '/workspace/downloads/ljoma-cover-lyrics'));
mkdirSync(out, { recursive: true });

const ffmpeg = readArg('ffmpeg', '/workspace/.tools/ffmpeg/ffmpeg');
const assets = path.join(out, 'assets');
mkdirSync(assets, { recursive: true });

// A photograph as the album cover (a crop of a bundled picture), so the cover
// frames are judged on real art rather than a flat swatch.
const coverPath = path.join(assets, 'cover.png');
execFileSync(ffmpeg, [
  '-y', '-loglevel', 'error',
  '-i', path.join(root, 'public/samples/backgrounds/sakura-landscape.jpg'),
  '-vf', 'crop=in_h:in_h,scale=1200:1200',
  coverPath,
]);

const bundleDir = path.join(root, '.qa-cache');
mkdirSync(bundleDir, { recursive: true });
const bundle = path.join(bundleDir, 'cover-lyrics.mjs');
await build({
  entryPoints: [path.join(root, 'tools/cover-layout/lyrics.ts')],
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
const report = module.run({
  outDir: out,
  fontDir: path.join(root, 'public/fonts'),
  background: path.join(root, 'public/samples/backgrounds/aurora-sky.jpg'),
  cover: coverPath,
});

writeFileSync(path.join(out, 'lyrics-render-report.json'), JSON.stringify(report, null, 2));
const overlaps = report.pairs.filter((pair) => pair.overlap.length > 0);
console.log(`Lyrics renders → ${out}`);
console.log(`  layout × presentation stills: ${report.lyrical.length}`);
console.log(`  presentation sheets:          ${report.presentations.length}`);
console.log(`  language stills:              ${report.languages.length}`);
console.log(`  no-lyrics stills:             ${report.noLyrics.length}`);
console.log(`  portrait stills:              ${report.portrait.length}`);
console.log(`  overlap pairs:                ${overlaps.length} ${overlaps.length ? JSON.stringify(overlaps.slice(0, 3)) : '(none)'}`);
if (overlaps.length) process.exitCode = 1;
