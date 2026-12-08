#!/usr/bin/env node
/**
 * LJÓMA Unified Visualizer — Preview ↔ Export parity.
 *
 * The preview and the MP4 export are two rasterisers over one code path: the
 * browser draws `controller.renderAt()` and the companion draws the same
 * `renderFrame()` on Skia. This script proves the unified visualizer did not
 * introduce a second interpretation between them:
 *
 *   1. open the sample project in the Studio, apply a preset to the visualizer;
 *   2. capture the preview canvas at 1920×1080 through `renderAt` (Chromium);
 *   3. hand the exact project JSON to `companion still` (Skia, the export path);
 *   4. compare the two images.
 *
 *   node companion:build && npm run build && node tools/unified-qa/parity.mjs
 */

import path from 'node:path';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { CHROMIUM, FFMPEG, LD_LIBRARY_PATH, compareImages, ensureDir, serveStatic } from '../qa-lib.mjs';
import { spawn } from 'node:child_process';

process.env.LD_LIBRARY_PATH = process.env.LD_LIBRARY_PATH || LD_LIBRARY_PATH;

const ROOT = process.cwd();
const PORT = Number(process.env.QA_PORT ?? 4199);
const OUT = process.env.QA_OUT ?? '/workspace/downloads/ljoma-unified-visualizer/parity';
const WIDTH = 1920;
const HEIGHT = 1080;
const TIME = Number(process.env.QA_TIME ?? 7.5);
const PRESETS = (process.env.QA_PRESETS ?? 'pure,chroma,ae-ring').split(',').map((id) => id.trim());

if (!existsSync(path.join(ROOT, 'dist', 'index.html'))) throw new Error('dist/ not found — run `npm run build` first.');
if (!existsSync(path.join(ROOT, 'companion', 'dist', 'companion.mjs'))) throw new Error('companion not built — run `node tools/build-companion.mjs`.');

await ensureDir(OUT);
const mediaDir = await ensureDir(path.join(OUT, 'media'));
for (const name of ['calm.mp3', 'dynamic.mp3', 'pop.mp3']) {
  await copyFile(path.join(ROOT, 'public/samples/audio', name), path.join(mediaDir, name));
}
// `fetchSampleAsFile` names the imported clip; the companion resolves media by
// that same file name inside the media directory.
for (const [source, target] of [
  ['calm.mp3', 'Calm — LJÓMA Sample.mp3'],
  ['dynamic.mp3', 'Dynamic — LJÓMA Sample.mp3'],
  ['pop.mp3', 'Pop — LJÓMA Sample.mp3'],
]) {
  await copyFile(path.join(ROOT, 'public/samples/audio', source), path.join(mediaDir, target));
}

const server = await serveStatic(path.join(ROOT, 'dist'), PORT);
const browser = await chromium.launch({ executablePath: CHROMIUM, args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const consoleErrors = [];
page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text());
});

async function companionStill(projectFile, name) {
  const file = path.join(OUT, `${name}-export.png`);
  const args = ['companion/dist/companion.mjs', 'still', '--project', projectFile, '--media', mediaDir, '--time', String(TIME), '--out', file];
  const result = spawn(process.execPath, args, { cwd: ROOT });
  let stderr = '';
  result.stderr.on('data', (chunk) => (stderr += chunk.toString()));
  const code = await new Promise((resolve) => result.on('close', resolve));
  if (code !== 0) throw new Error(`companion still failed: ${stderr.slice(-400)}`);
  return file;
}

async function previewStill(name) {
  const base64 = await page.evaluate(
    ({ width, height, time }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      window.__ljoma.renderAt(ctx, time);
      return canvas.toDataURL('image/png').split(',')[1];
    },
    { width: WIDTH, height: HEIGHT, time: TIME },
  );
  const file = path.join(OUT, `${name}-preview.png`);
  await writeFile(file, Buffer.from(base64, 'base64'));
  return file;
}

const rows = [];

try {
  await page.goto(`http://127.0.0.1:${PORT}/PKPilot0021/`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="sample-project-start"]', { timeout: 30_000 });
  await page.click('[data-testid="sample-project-start"]');
  const confirm = await page.$('[data-testid="sample-project-confirm-ok"]');
  if (confirm) await confirm.click();
  await page.waitForTimeout(2500);
  await page.waitForSelector('[data-testid="visualizer-studio"]');
  // The sample background is a bundled photo the Studio loads over the network;
  // the companion still resolves media by file name, not by URL. Replacing it
  // with the same gradient keeps the comparison about the visualizer.
  await page.evaluate(() => {
    const layer = window.__ljoma.project.layers.find((entry) => entry.type === 'background-image');
    if (layer) window.__ljoma.updateLayer(layer.id, { data: { ...layer.data, kind: 'gradient' } });
  });
  await page.waitForTimeout(500);

  for (const id of PRESETS) {
    await page.click('[data-testid="open-visualizer-presets"]');
    await page.waitForSelector(`[data-testid="modal-preset-${id}"]`, { timeout: 15_000 });
    await page.click(`[data-testid="modal-preset-${id}"]`);
    await page.waitForTimeout(900);
    await page.evaluate((time) => window.__ljoma.seek(time), TIME);
    await page.waitForTimeout(700);

    const projectFile = path.join(OUT, `${id}.ljoma.json`);
    const projectJson = await page.evaluate(() => JSON.stringify(window.__ljoma.project));
    await writeFile(projectFile, projectJson);

    const preview = await previewStill(id);
    const exported = await companionStill(projectFile, id);
    const diff = await compareImages(preview, exported, WIDTH, HEIGHT);
    rows.push({ preset: id, ...diff });
    console.log(
      `${diff.structuralPsnr >= 29 && diff.changedRatio <= 0.02 ? 'PASS' : 'FAIL'}  ${id}: preview ↔ export  PSNR ${diff.psnr} dB · 구조 ${diff.structuralPsnr} dB · changed ${(diff.changedRatio * 100).toFixed(2)}%`,
    );
  }
} finally {
  await browser.close();
  server.close();
}

await writeFile(path.join(OUT, 'parity.json'), JSON.stringify({ time: TIME, rows, consoleErrors }, null, 2));
const worst = rows.reduce((acc, row) => (row.structuralPsnr < acc.structuralPsnr ? row : acc), rows[0]);
console.log(`\nPreview ↔ Export: ${rows.length} looks · lowest structural PSNR ${worst?.structuralPsnr} dB (${worst?.preset})`);
console.log(`console errors: ${consoleErrors.length}`);
console.log(`artefacts: ${OUT}`);
console.log(`ffmpeg: ${FFMPEG}`);
if (rows.some((row) => row.structuralPsnr < 29 || row.changedRatio > 0.02)) process.exitCode = 1;
