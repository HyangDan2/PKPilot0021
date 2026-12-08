#!/usr/bin/env node
/**
 * Cover Layout — Studio UI screenshots.
 *
 * Drives the built Studio exactly as a person would (import the track, choose a
 * background, open the Cover tab, press a layout) and captures the screen at the
 * two sizes the work order names: Desktop 1440×900 and Mobile 390×844.
 *
 *   node tools/cover-layout/ui.mjs [--out /workspace/downloads/ljoma-cover-layout]
 */

import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { CHROMIUM, LD_LIBRARY_PATH, ensureDir, serveStatic } from '../qa-lib.mjs';

process.env.LD_LIBRARY_PATH = LD_LIBRARY_PATH;

const args = process.argv.slice(2);
const readArg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};

const root = process.cwd();
const out = path.resolve(readArg('out', '/workspace/downloads/ljoma-cover-layout'));
const dir = await ensureDir(path.join(out, '02-ui'));
const media = path.join(out, 'assets', 'media', 'golden-hour.mp3');
const background = path.join(root, 'public/samples/backgrounds/aurora-sky.jpg');
const PORT = Number(readArg('port', '4189'));

const server = await serveStatic(path.join(root, 'dist'), PORT);
const browser = await chromium.launch({
  executablePath: CHROMIUM,
  args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--no-sandbox', '--disable-gpu'],
});
const consoleErrors = [];
const shots = [];

async function openStudio(viewport, deviceScaleFactor) {
  const context = await browser.newContext({ viewport, deviceScaleFactor });
  const page = await context.newPage();
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`));
  await page.goto(`http://127.0.0.1:${PORT}/PKPilot0021/`, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="preview-canvas"]');
  await page.setInputFiles('[data-testid="import-input"]', media);
  await page.waitForFunction(() => window.__ljoma?.project?.tracks?.length === 1, null, { timeout: 120_000 });
  await page.setInputFiles('[data-testid="image-input"]', background);
  await page.waitForFunction(
    () => window.__ljoma?.project?.layers?.some((layer) => layer.type === 'background-image' && String(layer.data.imageUrl ?? '').startsWith('data:')),
    null,
    { timeout: 60_000 },
  );
  await page.evaluate(() => {
    window.__ljoma.applyCoverPreset('cover-left');
    window.__ljoma.seek(6.4);
  });
  await page.waitForTimeout(700);
  return { context, page };
}

try {
  // ── desktop 1440×900 ────────────────────────────────────────────────────
  const desktop = await openStudio({ width: 1440, height: 900 }, 2);
  const page = desktop.page;
  // The Cover tab lives in the Inspector; it is always reachable.
  await page.click('[data-testid="inspector-tab-cover"]');
  await page.waitForSelector('[data-testid="cover-layout-panel"]');
  await page.waitForTimeout(400);
  const desktopShot = path.join(dir, 'desktop-1440x900.png');
  await page.screenshot({ path: desktopShot });
  shots.push(path.relative(out, desktopShot));

  const panelShot = path.join(dir, 'desktop-cover-panel.png');
  await page.locator('[data-testid="cover-layout-panel"]').screenshot({ path: panelShot });
  shots.push(path.relative(out, panelShot));

  // One layout per card, so the four layouts are visible in the real Studio too.
  for (const preset of ['cover-left', 'center-focus', 'bottom-card', 'floating-frame']) {
    await page.click(`[data-testid="cover-preset-${preset}"]`);
    // No selection handles in a layout screenshot: the frame is the subject.
    await page.evaluate(() => window.__ljoma.selectLayer(null));
    await page.waitForTimeout(500);
    const file = path.join(dir, `desktop-stage-${preset}.png`);
    await page.locator('.stage-preview, .preview-stage, [data-testid="preview-canvas"]').first().screenshot({ path: file }).catch(async () => {
      await page.screenshot({ path: file });
    });
    shots.push(path.relative(out, file));
  }

  // ── mobile 390×844 ──────────────────────────────────────────────────────
  const mobile = await openStudio({ width: 390, height: 844 }, 2);
  const mobilePage = mobile.page;
  await mobilePage.click('[data-testid="mnav-scene"]');
  await mobilePage.waitForTimeout(400);
  const mobileTab = mobilePage.locator('[data-testid="inspector-tab-cover"]');
  if (await mobileTab.count()) {
    await mobileTab.first().click();
    await mobilePage.waitForTimeout(500);
  }
  const mobileShot = path.join(dir, 'mobile-390x844.png');
  await mobilePage.screenshot({ path: mobileShot });
  shots.push(path.relative(out, mobileShot));

  const mobilePanel = path.join(dir, 'mobile-cover-panel.png');
  await mobilePage.locator('[data-testid="cover-layout-panel"]').screenshot({ path: mobilePanel }).catch(() => undefined);
  if (await mobilePage.locator('[data-testid="cover-layout-panel"]').count()) shots.push(path.relative(out, mobilePanel));
} finally {
  await browser.close();
  server.close();
}

mkdirSync(dir, { recursive: true });
console.log(JSON.stringify({ shots, consoleErrors }, null, 2));
if (consoleErrors.length) process.exitCode = 1;
