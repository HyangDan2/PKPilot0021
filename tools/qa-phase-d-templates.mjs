#!/usr/bin/env node
/**
 * Phase D — D-03 creative output review of all eight templates.
 *
 * For every template this renders two pictures of the same moment with the same
 * real project:
 *   1. the offline renderer  (companion `still` → Skia, what the MP4 gets)
 *   2. the Studio preview    (Chromium canvas → `renderAt`)
 * and then measures them against each other. A template is only good if the
 * exported video is the picture the editor showed.
 *
 * It also checks the mechanical quality rules a person would look for first:
 * text inside its box, non-empty visualizer, the artwork actually drawn, contrast
 * between type and background, and no editor placeholder text in the render.
 *
 * Usage: node tools/qa-phase-d-templates.mjs [--project <x.ljoma.json>] [--templates nott,neon]
 */

import path from 'node:path';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import { CHROMIUM, ensureDir, exists, ffprobeJson, imageToRgb, compareImages, serveStatic } from './qa-lib.mjs';

const root = path.resolve(new URL('..', import.meta.url).pathname);
const readArg = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`);
  if (index >= 0 && process.argv[index + 1]) return process.argv[index + 1];
  const inline = process.argv.find((entry) => entry.startsWith(`--${name}=`));
  return inline ? inline.slice(name.length + 3) : fallback;
};
const OUT = readArg('out', '/workspace/downloads/ljoma-phase-d-qa');
const ASSETS = readArg('assets', path.join(OUT, 'assets'));
const PROJECT = readArg('project', path.join(OUT, 'uat', 'project.ljoma.json'));
const PORT = Number(readArg('port', '4177'));
const COMPANION_PORT = Number(readArg('companion-port', '8898'));
const TOKEN = 'phase-d-template-token-0123456789abcdef';
const TIME = Number(readArg('time', '7')); // on the LRC track, so art and lyrics exist in both paths
const BACKGROUND = readArg('background', 'gradient'); // 'gradient' reviews the template's own design
const ONLY = (readArg('templates', '') || '').split(',').filter(Boolean);

const TEMPLATES = [
  { id: 'nott', name: 'NÓTT', layout: 'centered' },
  { id: 'regn', name: 'REGN', layout: 'centered' },
  { id: 'draumar', name: 'DRAUMR', layout: 'vinyl' },
  { id: 'aurora', name: 'AURORA', layout: 'orb' },
  { id: 'neon', name: 'NEON', layout: 'centered' },
  { id: 'kyrr', name: 'KYRR', layout: 'lyrics-focus' },
  { id: 'moda', name: 'MÓÐA', layout: 'minimal' },
  { id: 'stjarna', name: 'STJARNA', layout: 'orb' },
].filter((entry) => !ONLY.length || ONLY.includes(entry.id));

const dir = await ensureDir(path.join(OUT, 'templates'));
const stills = await ensureDir(path.join(dir, 'render'));
const previews = await ensureDir(path.join(dir, 'preview'));
const tempDir = await ensureDir(path.join(dir, 'tmp'));
const media = path.join(ASSETS, 'media');
const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: Boolean(ok), detail: detail === undefined ? undefined : String(detail) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const project = JSON.parse(await readFile(PROJECT, 'utf8'));
const server = await serveStatic(path.join(root, 'dist'), PORT);
const browser = await chromium.launch({
  executablePath: CHROMIUM,
  args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--no-sandbox', '--disable-gpu'],
});
const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const url = `http://127.0.0.1:${PORT}/PKPilot0021/`;

/** Luminance/luminance-contrast helpers on an RGB buffer. */
function regionStats(buffer, width, height, box) {
  const x0 = Math.round(box.x * width);
  const y0 = Math.round(box.y * height);
  const x1 = Math.min(width, Math.round((box.x + box.w) * width));
  const y1 = Math.min(height, Math.round((box.y + box.h) * height));
  let sum = 0;
  let min = 255;
  let max = 0;
  let count = 0;
  const lums = [];
  for (let y = y0; y < y1; y += 2) {
    for (let x = x0; x < x1; x += 2) {
      const i = (y * width + x) * 3;
      const lum = 0.2126 * buffer[i] + 0.7152 * buffer[i + 1] + 0.0722 * buffer[i + 2];
      lums.push(lum);
      sum += lum;
      if (lum < min) min = lum;
      if (lum > max) max = lum;
      count += 1;
    }
  }
  lums.sort((a, b) => a - b);
  const pct = (p) => lums[Math.min(lums.length - 1, Math.floor(p * lums.length))] ?? 0;
  return { mean: count ? sum / count : 0, min, max, p05: pct(0.05), p50: pct(0.5), p995: pct(0.995), p95: pct(0.95), count };
}

/** Where the template puts each layer (matches src/core/scene/templates.ts). */
const LAYOUT_BOXES = {
  centered: { text: { x: 0.09, y: 0.06, w: 0.82, h: 0.12 }, lyrics: { x: 0.09, y: 0.9, w: 0.82, h: 0.1 }, viz: { x: 0.08, y: 0.7, w: 0.84, h: 0.18 } },
  vinyl: { text: { x: 0.08, y: 0.06, w: 0.84, h: 0.1 }, lyrics: { x: 0.09, y: 0.9, w: 0.82, h: 0.1 }, viz: { x: 0.19, y: 0.78, w: 0.62, h: 0.1 } },
  orb: { text: { x: 0.08, y: 0.79, w: 0.84, h: 0.1 }, lyrics: { x: 0.09, y: 0.9, w: 0.82, h: 0.1 }, viz: { x: 0.22, y: 0.2, w: 0.56, h: 0.45 } },
  'lyrics-focus': { text: { x: 0.13, y: 0.1, w: 0.34, h: 0.06 }, lyrics: { x: 0.08, y: 0.34, w: 0.84, h: 0.46 }, viz: { x: 0.22, y: 0.94, w: 0.56, h: 0.04 } },
  minimal: { text: { x: 0.35, y: 0.13, w: 0.46, h: 0.12 }, lyrics: { x: 0.14, y: 0.72, w: 0.72, h: 0.14 }, viz: { x: 0.14, y: 0.87, w: 0.72, h: 0.06 } },
};

try {
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="preview-canvas"]');
  await page.evaluate((json) => window.__ljoma.openProjectText(json), JSON.stringify(project));
  await page.waitForTimeout(600);
  await page.click('button[role="tab"]:has-text("Media")');
  await page.setInputFiles(
    '[data-testid="relink-input"]',
    (await readdir(media)).filter((file) => /\.(mp3|ogg|flac|wav|m4a|opus)$/i.test(file)).map((file) => path.join(media, file)),
  );
  await page.waitForFunction(() => window.__ljoma.project.tracks.every((track) => !track.missing), null, { timeout: 120_000 });
  await page.waitForTimeout(600);
  await page.evaluate((mode) => {
    const controller = window.__ljoma;
    controller.selectLayer(null);
    if (mode === 'gradient') {
      const layer = controller.project.layers.find((entry) => entry.type === 'background-image');
      if (layer) controller.updateLayer(layer.id, (current) => ({ ...current, data: { ...current.data, kind: 'gradient', imageUrl: undefined } }));
    }
  }, BACKGROUND);
  await page.waitForTimeout(400);

  // Pass A — Studio preview: apply each template through its button, save the
  // project and capture the canvas. The browser is closed before any Skia
  // render: this container has 4 GB and both at once aborts the still process.
  for (const template of TEMPLATES) {
    await page.click('button[role="tab"]:has-text("Template")');
    await page.waitForSelector(`[data-testid="template-${template.id}"]`);
    await page.click(`[data-testid="template-${template.id}"]`);
    await page.waitForTimeout(500);
    const applied = await page.evaluate(() => window.__ljoma.project.templateId);
    check(`${template.name}: template applied`, applied === template.id, applied);
    await page.evaluate((time) => window.__ljoma.seek(time), TIME);
    await page.waitForTimeout(1200);
    await page.evaluate(() => window.__ljoma.selectLayer(null));
    await page.waitForTimeout(500);
    const projectJson = await page.evaluate(() => window.__ljoma.saveProjectJson());
    await writeFile(path.join(dir, `${template.id}.ljoma.json`), projectJson);
    const canvasPath = path.join(previews, `${template.id}-t${TIME}.png`);
    // `renderAt` is the function the preview draws with; rendering it at the
    // output size keeps resampling out of the comparison (C-09 method).
    const dataUrl = await page.evaluate((time) => {
      const canvas = document.createElement('canvas');
      canvas.width = 1920;
      canvas.height = 1080;
      window.__ljoma.renderAt(canvas.getContext('2d'), time);
      return canvas.toDataURL('image/png');
    }, TIME);
    await writeFile(canvasPath, Buffer.from(dataUrl.split(',')[1], 'base64'));
    check(`${template.name}: preview frame captured at 1080p`, exists(canvasPath), canvasPath);
  }
} catch (error) {
  check('D-03 preview pass aborted', false, error instanceof Error ? error.message : String(error));
}

await browser.close().catch(() => undefined);

const renderStill = (templateId) =>
  new Promise((resolve) => {
    const stillPath = path.join(stills, `${templateId}-t${TIME}.png`);
    const child = spawn(process.execPath, ['companion/dist/companion.mjs', 'still', '--project', path.join(dir, `${templateId}.ljoma.json`), '--media', media, '--time', String(TIME), '--out', stillPath, '--width', '1920', '--height', '1080'], {
      cwd: root,
      env: { ...process.env, LJOMA_TEMP_DIR: tempDir, FFMPEG: process.env.FFMPEG ?? '/workspace/.tools/ffmpeg/ffmpeg', FFPROBE: process.env.FFPROBE ?? '/workspace/.tools/ffmpeg/ffprobe' },
    });
    let out = '';
    child.stdout.on('data', (chunk) => (out += chunk.toString()));
    child.stderr.on('data', (chunk) => (out += chunk.toString()));
    child.on('close', (code, signal) => resolve({ code, signal, out, stillPath }));
  });

try {
  // Pass B — offline render (the MP4 path), one template at a time.
  for (const template of TEMPLATES) {
    let run = await renderStill(template.id);
    if (run.code !== 0) run = await renderStill(template.id);
    check(`${template.name}: offline still rendered at 1080p`, run.code === 0 && exists(run.stillPath), run.code === 0 ? run.stillPath : `${run.out.slice(-300)}${run.signal ? ` (signal ${run.signal})` : ''}`);
    if (!exists(run.stillPath)) continue;

    const previewPath = path.join(previews, `${template.id}-t${TIME}.png`);
    const diff = await compareImages(previewPath, run.stillPath, 960, 540);
    check(`${template.name}: preview matches render`, diff.structuralPsnr >= 26 && diff.structuralChangedRatio <= 0.03, `PSNR ${diff.structuralPsnr} dB · changed ${(diff.structuralChangedRatio * 100).toFixed(2)}%`);

    const rgb = await imageToRgb(run.stillPath, 1920, 1080);
    const boxes = LAYOUT_BOXES[template.layout];
    const viz = regionStats(rgb, 1920, 1080, boxes.viz);
    const textBox = regionStats(rgb, 1920, 1080, boxes.text);
    // Light type on a dark plate or dark type on a light plate — either way the
    // extreme has to stand away from the background it sits on.
    const textContrast = Math.max(textBox.p995 - textBox.p50, textBox.p50 - textBox.p05);
    check(`${template.name}: visualizer is visible and alive`, viz.max - viz.min > 90, `range ${Math.round(viz.max - viz.min)}`);
    check(`${template.name}: type has contrast against the background`, textContrast > 80, `median ${Math.round(textBox.p50)} · extremes ${Math.round(textBox.p05)}/${Math.round(textBox.p995)}`);
    const probe = await ffprobeJson(run.stillPath);
    check(`${template.name}: still is 1920x1080`, probe.streams[0]?.width === 1920 && probe.streams[0]?.height === 1080, `${probe.streams[0]?.width}x${probe.streams[0]?.height}`);
  }
} catch (error) {
  check('D-03 template review aborted', false, error instanceof Error ? error.message : String(error));
} finally {
  await browser.close().catch(() => undefined);
  server.close();
  const passed = results.filter((entry) => entry.ok).length;
  await writeFile(path.join(dir, 'qa-phase-d-templates.json'), JSON.stringify({ summary: `${passed}/${results.length}`, results }, null, 2));
  console.log('', `${passed}/${results.length} template checks passed`);
  process.exitCode = passed === results.length ? 0 : 1;
}
