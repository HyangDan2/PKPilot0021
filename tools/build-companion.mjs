#!/usr/bin/env node
/**
 * Bundles the Rendering Companion into companion/dist with esbuild.
 *
 * Native/platform packages stay external (`skia-canvas`, `ws`) so the bundle is
 * a single readable .mjs that runs on the user's machine next to their FFmpeg.
 */
import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';

mkdirSync('companion/dist', { recursive: true });
await build({
  entryPoints: ['companion/src/cli.ts'],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  outfile: 'companion/dist/companion.mjs',
  external: ['skia-canvas', 'ws'],
  logLevel: 'warning',
  sourcemap: false,
});
console.log('companion/dist/companion.mjs written');
