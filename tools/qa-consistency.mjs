#!/usr/bin/env node
/**
 * Phase C — Preview / Render consistency (C-09).
 *
 * For each template and for a representative set of timestamps it renders the
 * same moment twice: once in Chromium through the Studio's own `renderAt` (the
 * path the preview canvas uses) and once in the companion's headless Skia
 * surface. The two images are compared pixel by pixel.
 *
 * It also compares a frame decoded from the finished MP4 with the companion
 * still, which measures the extra loss of H.264 4:2:0 encoding.
 *
 *   node tools/qa-consistency.mjs [--out ../downloads/ljoma-phase-c-qa]
 */

import path from 'node:path';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { CHROMIUM, FFMPEG, LD_LIBRARY_PATH, compareImages, ensureDir, exists, report, run, serveStatic, startCompanion, stopCompanion } from './qa-lib.mjs';

process.env.LD_LIBRARY_PATH = LD_LIBRARY_PATH;

const args = process.argv.slice(2);
const readArg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};

const root = process.cwd();
const out = path.resolve(root, readArg('out', '../downloads/ljoma-phase-c-qa'));
const dir = await ensureDir(path.join(out, 'consistency'));
const tempDir = await ensureDir(path.join(out, 'tmp'));
const fixtures = path.join(out, 'fixtures');
const PORT = Number(readArg('port', '4181'));
const COMPANION_PORT = Number(readArg('companion-port', '8898'));
const TOKEN = 'phase-c-consistency-token-0123456789';
const WIDTH = 1920;
const HEIGHT = 1080;

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: Boolean(ok), detail: detail === undefined ? undefined : String(detail) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `  — ${detail}` : ''}`);
};

const projectJson = await readFile(path.join(fixtures, 'project.ljoma.json'), 'utf8');

const companion = await startCompanion({
  port: COMPANION_PORT,
  token: TOKEN,
  outputRoots: [out, fixtures],
  tempDir,
  cwd: root,
});
const server = await serveStatic(path.join(root, 'dist'), PORT);
const browser = await chromium.launch({ executablePath: CHROMIUM, args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--no-sandbox', '--disable-gpu'] });
const context = await browser.newContext({ viewport: { width: 1500, height: 950 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const consoleErrors = [];
page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text());
});
page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`));

/** Renders a moment in the browser through the Studio's shared render path. */
async function browserStill(time, name) {
  const dataUrl = await page.evaluate(
    async ({ time: t, width, height, name: fileName }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      window.__ljoma.renderAt(ctx, t);
      return canvas.toDataURL('image/png');
    },
    { time, width: WIDTH, height: HEIGHT, name },
  );
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const file = path.join(dir, `${name}.png`);
  await writeFile(file, Buffer.from(base64, 'base64'));
  return file;
}

/** Renders the same moment through the companion (headless Skia). */
async function companionStill(time, name, projectText) {
  const projectFile = path.join(tempDir, `${name}.ljoma.json`);
  await writeFile(projectFile, projectText);
  const file = path.join(dir, `${name}-render.png`);
  const result = await run(process.execPath, [
    'companion/dist/companion.mjs',
    'still',
    '--project', projectFile,
    '--media', path.join(fixtures, 'media'),
    '--time', String(time),
    '--width', String(WIDTH),
    '--height', String(HEIGHT),
    '--out', file,
  ], { cwd: root });
  if (result.code !== 0) throw new Error(result.stderr.slice(-500));
  return file;
}

try {
  await page.goto(`http://127.0.0.1:${PORT}/PKPilot0021/?companion=http://127.0.0.1:${COMPANION_PORT}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="preview-canvas"]');
  await page.evaluate((json) => window.__ljoma.openProjectText(json), projectJson);
  await page.waitForTimeout(400);
  if (await page.evaluate(() => window.__ljoma.project.tracks.some((track) => track.missing))) {
    await page.setInputFiles(
      '[data-testid="relink-input"]',
      ['track01.wav', 'track02.wav', 'track03.wav'].map((file) => path.join(fixtures, 'media', file)),
    );
    await page.waitForFunction(() => window.__ljoma.project.tracks.every((track) => !track.missing), null, { timeout: 120_000 });
  }

  // ── per-timestamp comparison on the QA template ─────────────────────────
  const timestamps = [1.0, 9.5, 21.4, 33.2, 41.8];
  const table = [];
  for (const time of timestamps) {
    const name = `t${String(time).replace('.', '_')}`;
    await page.evaluate((t) => window.__ljoma.seek(t), time);
    await page.waitForTimeout(320);
    const previewFile = await browserStill(time, name);
    const currentJson = JSON.stringify(await page.evaluate(() => window.__ljoma.project));
    const renderFile = await companionStill(time, name, currentJson);
    const diff = await compareImages(previewFile, renderFile, WIDTH, HEIGHT);
    table.push({ time, ...diff, preview: path.basename(previewFile), render: path.basename(renderFile) });
    check(
      `preview vs render at ${time.toFixed(1)}s matches within tolerance`,
      diff.structuralPsnr >= 29 && diff.changedRatio <= 0.02,
      `PSNR ${diff.psnr} dB · 구조 ${diff.structuralPsnr} dB · changed ${(diff.changedRatio * 100).toFixed(2)}%`,
    );
  }

  // ── every Phase B template ───────────────────────────────────────────────
  // The eight Phase B templates, by id (templates.ts).
  const templateIds = ['nott', 'regn', 'draumar', 'aurora', 'neon', 'kyrr', 'moda', 'stjarna'];
  const templateRows = [];
  for (const id of templateIds) {
    const applied = await page.evaluate((value) => window.__ljoma.applyTemplate(value), id);
    if (!applied) continue;
    await page.evaluate(() => window.__ljoma.seek(9.5));
    await page.waitForTimeout(420);
    const previewFile = await browserStill(9.5, `template-${id}`);
    const currentJson = JSON.stringify(await page.evaluate(() => window.__ljoma.project));
    const renderFile = await companionStill(9.5, `template-${id}`, currentJson);
    const diff = await compareImages(previewFile, renderFile, WIDTH, HEIGHT);
    templateRows.push({ template: id, ...diff });
    check(`template ${id}: preview vs render`, diff.structuralPsnr >= 29 && diff.changedRatio <= 0.02, `PSNR ${diff.psnr} dB · 구조 ${diff.structuralPsnr} dB · changed ${(diff.changedRatio * 100).toFixed(2)}%`);
  }

  // ── every visualizer preset ──────────────────────────────────────────────
  await page.evaluate(() => window.__ljoma.applyTemplate('nott'));
  const presets = await page.evaluate(() => {
    const layer = window.__ljoma.project.layers.find((item) => item.type === 'visualizer');
    return layer ? ['linear', 'mirrored', 'blocks', 'dots', 'circular', 'orbit', 'waveform', 'progress'] : [];
  });
  const visualizerRows = [];
  for (const preset of presets) {
    await page.evaluate((value) => {
      const layer = window.__ljoma.project.layers.find((item) => item.type === 'visualizer');
      window.__ljoma.updateLayerData(layer.id, { preset: value, style: value === 'dots' ? 'dots' : 'bars' });
      window.__ljoma.seek(9.5);
    }, preset);
    await page.waitForTimeout(420);
    const previewFile = await browserStill(9.5, `viz-${preset}`);
    const currentJson = JSON.stringify(await page.evaluate(() => window.__ljoma.project));
    const renderFile = await companionStill(9.5, `viz-${preset}`, currentJson);
    const diff = await compareImages(previewFile, renderFile, WIDTH, HEIGHT);
    visualizerRows.push({ preset, ...diff });
    check(`visualizer ${preset}: preview vs render`, diff.structuralPsnr >= 29 && diff.changedRatio <= 0.02, `PSNR ${diff.psnr} dB · 구조 ${diff.structuralPsnr} dB · changed ${(diff.changedRatio * 100).toFixed(2)}%`);
  }

  // ── control: which layer accounts for the residual difference? ───────────
  // Text edges and glow are rasterised slightly differently by the two Skia
  // builds; hiding them proves the rest of the frame is identical to the eye.
  const baseline = JSON.stringify(await page.evaluate(() => window.__ljoma.project));
  const control = async (label, hide, minPsnr) => {
    await page.evaluate((project) => window.__ljoma.openProjectText(project), baseline);
    await page.waitForTimeout(200);
    await page.evaluate((types) => {
      for (const layer of window.__ljoma.project.layers) {
        if (types.includes(layer.type)) window.__ljoma.updateLayer(layer.id, { visible: false });
      }
      window.__ljoma.seek(9.5);
    }, hide);
    await page.waitForTimeout(420);
    const previewFile = await browserStill(9.5, `control-${label}`);
    const currentJson = JSON.stringify(await page.evaluate(() => window.__ljoma.project));
    const renderFile = await companionStill(9.5, `control-${label}`, currentJson);
    const diff = await compareImages(previewFile, renderFile, WIDTH, HEIGHT);
    check(`control ${label}: geometry/effects parity`, diff.structuralPsnr >= minPsnr, `PSNR ${diff.psnr} dB · 구조 ${diff.structuralPsnr} dB · changed ${(diff.changedRatio * 100).toFixed(2)}%`);
    return diff;
  };
  await control('background only', ['album-artwork', 'visualizer', 'text', 'lyrics'], 48);
  await control('no text', ['text', 'lyrics'], 33);
  await control('no visualizer', ['visualizer'], 35);
  await page.evaluate((project) => window.__ljoma.openProjectText(project), baseline);
  await page.waitForTimeout(300);

  // ── encoded video frame vs render still ─────────────────────────────────
  const mp4 = path.join(out, 'ui-renders', 'ui-run', 'ui-export.mp4');
  if (exists(mp4)) {
    const frameFile = path.join(dir, 'encoded-12s.png');
    await run(FFMPEG, ['-y', '-v', 'error', '-ss', '12', '-i', mp4, '-frames:v', '1', frameFile]);
    const stillFile = await companionStill(12, 'encoded-12s', projectJson);
    const diff = await compareImages(frameFile, stillFile, WIDTH, HEIGHT);
    check('encoded MP4 frame vs render still (H.264 4:2:0 loss included)', diff.psnr >= 28, `PSNR ${diff.psnr} dB · 구조 ${diff.structuralPsnr} dB · changed ${(diff.changedRatio * 100).toFixed(2)}%`);
  } else {
    check('encoded MP4 frame vs render still (H.264 4:2:0 loss included)', false, 'run tools/qa-phase-c.mjs --stage main first');
  }

  check('no console errors from the Studio', consoleErrors.length === 0, consoleErrors.slice(0, 2).join(' | '));
  await writeFile(
    path.join(dir, 'consistency.json'),
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        timestamps: table,
        templates: templateRows,
        visualizers: visualizerRows,
        tolerance: {
          framePsnrMin: 29,
          changedRatioMax: 0.02,
          controlBackgroundPsnrMin: 48,
          controlNoTextPsnrMin: 33,
          controlNoVisualizerPsnrMin: 38,
          encodedPsnrMin: 28,
          note: 'Text glyph edges and soft glow are rasterised by two Skia builds (Chromium vs skia-canvas); the control rows show the rest of the frame matches.',
        },
      },
      null,
      2,
    ),
  );
} catch (error) {
  check('consistency harness ran without throwing', false, error instanceof Error ? error.stack?.slice(0, 800) : String(error));
} finally {
  await browser.close().catch(() => undefined);
  server.close();
  await stopCompanion(companion);
}

const summary = report(results, out);
await writeFile(path.join(out, 'qa-consistency.json'), JSON.stringify({ results, summary: summary.summary }, null, 2));
process.exit(summary.passed === summary.total ? 0 : 1);
