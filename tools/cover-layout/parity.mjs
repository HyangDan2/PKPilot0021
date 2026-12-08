#!/usr/bin/env node
/**
 * Cover Layout — Preview / Export parity.
 *
 * Renders the same project twice at 1920×1080 (and once in portrait):
 *   1. in Chromium, through `window.__ljoma.renderAt()` — the exact call the
 *      Studio preview canvas makes every animation frame;
 *   2. in the companion, through `renderFrame` on its headless Skia surface —
 *      the call that writes MP4 frames.
 *
 * Then reports PSNR, SSIM and the share of pixels a person would notice, and
 * writes a side-by-side comparison image (preview | export | amplified diff).
 *
 *   node tools/cover-layout/parity.mjs [--out /workspace/downloads/ljoma-cover-layout]
 */

import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { Canvas } from 'skia-canvas';
import { CHROMIUM, LD_LIBRARY_PATH, compareImages, ensureDir, imageToRgb, run, serveStatic } from '../qa-lib.mjs';

process.env.LD_LIBRARY_PATH = LD_LIBRARY_PATH;

const args = process.argv.slice(2);
const readArg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};

const root = process.cwd();
const out = path.resolve(readArg('out', '/workspace/downloads/ljoma-cover-layout'));
const dir = await ensureDir(path.join(out, '06-parity'));
const tempDir = await ensureDir(path.join(out, 'assets', 'parity-temp'));
const mediaDir = await ensureDir(path.join(out, 'assets', 'media'));
const PORT = Number(readArg('port', '4188'));

const CASES = [
  { name: 'cover-left', preset: 'cover-left', time: 6.4 },
  { name: 'center-focus', preset: 'center-focus', time: 6.4 },
  { name: 'bottom-card', preset: 'bottom-card', time: 6.4 },
  { name: 'floating-frame', preset: 'floating-frame', time: 6.4 },
  { name: 'portrait-center-focus', preset: 'center-focus', aspect: '9:16', width: 1080, height: 1920, time: 6.4 },
  {
    name: 'manual-glass-tinted',
    preset: 'center-focus',
    time: 6.4,
    manual: async (page) => {
      await page.evaluate(() => {
        window.__ljoma.setCoverBackgroundMode('tinted');
        window.__ljoma.updateCoverArt({ frame: 'glass-frame', padding: 20, scale: 0.34 });
        window.__ljoma.updateCoverText('title', { weight: 700, letterSpacing: -2 });
      });
    },
  },
];

/**
 * Preview | export | amplified difference, in one picture. The difference is
 * scaled ×8 so a few levels of rasteriser noise are visible without pretending
 * the frames differ where they do not.
 */
async function writeComparison(file, a, b, width, height) {
  const gap = 12;
  const canvas = new Canvas(width * 3 + gap * 2, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0a0d18';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const paint = (buffer, at) => {
    const image = ctx.createImageData(width, height);
    for (let i = 0; i < width * height; i += 1) {
      image.data[i * 4] = buffer[i * 3];
      image.data[i * 4 + 1] = buffer[i * 3 + 1];
      image.data[i * 4 + 2] = buffer[i * 3 + 2];
      image.data[i * 4 + 3] = 255;
    }
    const tile = new Canvas(width, height);
    tile.getContext('2d').putImageData(image, 0, 0);
    ctx.drawImage(tile, at, 0);
  };
  paint(a, 0);
  paint(b, width + gap);
  const diff = Buffer.alloc(a.length);
  for (let i = 0; i < a.length; i += 1) diff[i] = Math.min(255, Math.abs(a[i] - b[i]) * 8);
  paint(diff, (width + gap) * 2);
  await writeFile(file, canvas.toBufferSync('png'));
}

/** Global SSIM on luma (8×8 windows), the standard structural measure. */
function ssim(a, b, width, height) {
  const C1 = (0.01 * 255) ** 2;
  const C2 = (0.03 * 255) ** 2;
  const luma = (buffer) => {
    const out = new Float64Array(width * height);
    for (let i = 0, p = 0; i < buffer.length; i += 3, p += 1) {
      out[p] = 0.299 * buffer[i] + 0.587 * buffer[i + 1] + 0.114 * buffer[i + 2];
    }
    return out;
  };
  const la = luma(a);
  const lb = luma(b);
  const block = 8;
  let total = 0;
  let windows = 0;
  for (let y = 0; y + block <= height; y += block) {
    for (let x = 0; x + block <= width; x += block) {
      let sa = 0;
      let sb = 0;
      let saa = 0;
      let sbb = 0;
      let sab = 0;
      for (let dy = 0; dy < block; dy += 1) {
        for (let dx = 0; dx < block; dx += 1) {
          const index = (y + dy) * width + (x + dx);
          const va = la[index];
          const vb = lb[index];
          sa += va;
          sb += vb;
          saa += va * va;
          sbb += vb * vb;
          sab += va * vb;
        }
      }
      const n = block * block;
      const ma = sa / n;
      const mb = sb / n;
      const va = saa / n - ma * ma;
      const vb = sbb / n - mb * mb;
      const cov = sab / n - ma * mb;
      total += ((2 * ma * mb + C1) * (2 * cov + C2)) / ((ma * ma + mb * mb + C1) * (va + vb + C2));
      windows += 1;
    }
  }
  return windows ? total / windows : 0;
}

const server = await serveStatic(path.join(root, 'dist'), PORT);
const browser = await chromium.launch({
  executablePath: CHROMIUM,
  args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--no-sandbox', '--disable-gpu'],
});
const context = await browser.newContext({ viewport: { width: 1500, height: 950 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const consoleErrors = [];
page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text());
});
page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`));

const results = [];
let failed = 0;

try {
  await page.goto(`http://127.0.0.1:${PORT}/PKPilot0021/`, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="preview-canvas"]');

  await page.setInputFiles('[data-testid="import-input"]', path.join(mediaDir, 'golden-hour.mp3'));
  await page.waitForFunction(() => window.__ljoma?.project?.tracks?.length === 1, null, { timeout: 120_000 });
  await page.setInputFiles('[data-testid="image-input"]', path.join(root, 'public/samples/backgrounds/aurora-sky.jpg'));
  await page.waitForFunction(
    () => window.__ljoma?.project?.layers?.some((layer) => layer.type === 'background-image' && String(layer.data.imageUrl ?? '').startsWith('data:')),
    null,
    { timeout: 60_000 },
  );

  for (const testCase of CASES) {
    const width = testCase.width ?? 1920;
    const height = testCase.height ?? 1080;
    // Every case states its aspect: a portrait case must not leak into the next.
    await page.evaluate((aspect) => window.__ljoma.setAspect(aspect), testCase.aspect ?? '16:9');
    await page.waitForTimeout(250);
    await page.evaluate((id) => window.__ljoma.applyCoverPreset(id), testCase.preset);
    if (testCase.manual) await testCase.manual(page);
    // The lyric line with no LRC is an editor hint ("가사(.lrc)를 …"): the export
    // deliberately never draws placeholders (D-03), so the comparison hides that
    // layer instead of scoring a difference the product intends.
    await page.evaluate(() => {
      for (const layer of window.__ljoma.project.layers) {
        if (layer.type === 'lyrics') window.__ljoma.updateLayer(layer.id, { visible: false });
      }
    });
    await page.evaluate((t) => window.__ljoma.seek(t), testCase.time);
    await page.waitForTimeout(450);

    const dataUrl = await page.evaluate(
      ({ time, w, h }) => {
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        window.__ljoma.renderAt(ctx, time);
        return canvas.toDataURL('image/png');
      },
      { time: testCase.time, w: width, h: height },
    );
    const previewFile = path.join(dir, `${testCase.name}-preview.png`);
    await writeFile(previewFile, Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));

    const projectJson = JSON.stringify(await page.evaluate(() => window.__ljoma.project));
    const projectFile = path.join(tempDir, `${testCase.name}.ljoma.json`);
    await writeFile(projectFile, projectJson);
    const renderFile = path.join(dir, `${testCase.name}-export.png`);
    const still = await run(
      process.execPath,
      [
        'companion/dist/companion.mjs',
        'still',
        '--project', projectFile,
        '--media', mediaDir,
        '--time', String(testCase.time),
        '--width', String(width),
        '--height', String(height),
        '--out', renderFile,
      ],
      { cwd: root },
    );
    if (still.code !== 0) throw new Error(`companion still failed for ${testCase.name}: ${still.stderr.slice(-400)}`);

    const diff = await compareImages(previewFile, renderFile, width, height);
    const [rgbA, rgbB] = await Promise.all([imageToRgb(previewFile, width, height), imageToRgb(renderFile, width, height)]);
    const structural = ssim(rgbA, rgbB, width, height);

    const compareFile = path.join(dir, `${testCase.name}-compare.png`);
    await writeComparison(compareFile, rgbA, rgbB, width, height);

    const ok = diff.structuralPsnr >= 29 && diff.changedRatio <= 0.02;
    if (!ok) failed += 1;
    results.push({
      case: testCase.name,
      width,
      height,
      psnr: diff.psnr,
      structuralPsnr: diff.structuralPsnr,
      ssim: Math.round(structural * 10000) / 10000,
      changedRatio: diff.changedRatio,
      maxChannelDiff: diff.maxChannelDiff,
      preview: path.relative(out, previewFile),
      export: path.relative(out, renderFile),
      compare: path.relative(out, compareFile),
      ok,
    });
    console.log(
      `${ok ? 'PASS' : 'FAIL'}  ${testCase.name}  PSNR ${diff.psnr} dB · 구조 ${diff.structuralPsnr} dB · SSIM ${structural.toFixed(4)} · changed ${(diff.changedRatio * 100).toFixed(2)}%`,
    );
  }
} finally {
  await browser.close();
  server.close();
}

const report = {
  generatedAt: new Date().toISOString(),
  channel: 'preview: window.__ljoma.renderAt (Chromium Canvas2D) vs export: companion renderStill → renderFrame (Skia)',
  consoleErrors,
  results,
  passed: results.length - failed,
  total: results.length,
};
await writeFile(path.join(dir, 'parity-report.json'), JSON.stringify(report, null, 2));
console.log(`\n${results.length - failed}/${results.length} parity checks passed · console errors ${consoleErrors.length}`);
if (failed || consoleErrors.length) process.exitCode = 1;
