import { build } from 'esbuild';

await build({
  entryPoints: ['server/src/main.ts'],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  outfile: 'server/dist/sonalux.mjs',
  external: ['skia-canvas'],
});
