#!/usr/bin/env node
/**
 * Cover Layout QA — render the sample set.
 *
 *   node tools/cover-layout/run.mjs [--out /workspace/downloads/ljoma-cover-layout]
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
const out = path.resolve(readArg('out', '/workspace/downloads/ljoma-cover-layout'));
const assets = path.join(out, 'assets');
const ffmpeg = readArg('ffmpeg', '/workspace/.tools/ffmpeg/ffmpeg');
mkdirSync(assets, { recursive: true });

const backgrounds = ['aurora-sky', 'rainy-city', 'sakura-landscape', 'sunset-coast'];
const videos = ['ocean-sunset', 'aurora-motion'];

// Real stills for the rendered cells: a video frame from the bundled clip, and
// two square album covers made by cropping bundled pictures (so the cover art
// is a photograph, not a flat swatch).
const videoFrame = path.join(assets, 'video-frame.png');
execFileSync(ffmpeg, ['-y', '-loglevel', 'error', '-ss', '6.4', '-i', path.join(root, 'public/samples/videos', `${videos[0]}.mp4`), '-frames:v', '1', videoFrame]);
for (const [index, name] of ['aurora-sky', 'sakura-landscape'].entries()) {
  execFileSync(ffmpeg, [
    '-y', '-loglevel', 'error',
    '-i', path.join(root, 'public/samples/backgrounds', `${name}.jpg`),
    '-vf', 'crop=in_h:in_h,scale=1000:1000',
    path.join(assets, `cover-${index === 0 ? 'a' : 'b'}.png`),
  ]);
}

const bundleDir = path.join(root, '.qa-cache');
mkdirSync(bundleDir, { recursive: true });
const bundle = path.join(bundleDir, 'cover-layout.mjs');
await build({
  entryPoints: [path.join(root, 'tools/cover-layout/main.ts')],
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
  assets: {
    backgroundA: path.join(root, 'public/samples/backgrounds', `${backgrounds[0]}.jpg`),
    backgroundB: path.join(root, 'public/samples/backgrounds', `${backgrounds[1]}.jpg`),
    videoFrame,
    coverA: path.join(assets, 'cover-a.png'),
    coverB: path.join(assets, 'cover-b.png'),
  },
});

writeFileSync(path.join(out, 'render-report.json'), JSON.stringify(report, null, 2));
console.log(`Cover Layout renders → ${out}`);
console.log(`  presets:          ${report.presets.length}`);
console.log(`  background modes: ${report.backgroundModes.length}`);
console.log(`  album frames:     ${report.frames.length}`);
console.log(`  samples:          ${report.samples.length}`);
