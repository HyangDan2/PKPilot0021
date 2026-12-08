#!/usr/bin/env node
/**
 * Cover Layout — Lyrics: Studio UI screenshots.
 *
 * Drives the built Studio the way a person does — import the audio with its LRC,
 * open the Cover tab, press a layout, press a lyric presentation — and captures
 * the two sizes the work order names: Desktop 1440×900 and Mobile 390×844.
 *
 *   node tools/cover-layout/lyrics-ui.mjs [--out /workspace/downloads/ljoma-cover-lyrics]
 */

import path from 'node:path';
import { chromium } from 'playwright-core';
import { CHROMIUM, LD_LIBRARY_PATH, ensureDir, serveStatic } from '../qa-lib.mjs';

process.env.LD_LIBRARY_PATH = LD_LIBRARY_PATH;

const args = process.argv.slice(2);
const readArg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};

const root = process.cwd();
const out = path.resolve(readArg('out', '/workspace/downloads/ljoma-cover-lyrics'));
const dir = await ensureDir(path.join(out, '02-ui'));
const mediaDir = path.join(out, 'assets', 'media');
const audio = path.join(mediaDir, 'lyrics-ko.mp3');
const lrc = path.join(mediaDir, 'lyrics-ko.lrc');
const background = path.join(root, 'public/samples/backgrounds/aurora-sky.jpg');
const PORT = Number(readArg('port', '4192'));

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
  await page.setInputFiles('[data-testid="import-input"]', [audio, lrc]);
  await page.waitForFunction(() => window.__ljoma?.project?.tracks?.length === 1, null, { timeout: 120_000 });
  await page.setInputFiles('[data-testid="image-input"]', background);
  await page.waitForFunction(
    () => window.__ljoma?.project?.layers?.some((layer) => layer.type === 'background-image' && String(layer.data.imageUrl ?? '').startsWith('data:')),
    null,
    { timeout: 60_000 },
  );
  return { context, page };
}

try {
  // ── desktop ─────────────────────────────────────────────────────────────
  const desktop = await openStudio({ width: 1440, height: 900 }, 2);
  const page = desktop.page;
  await page.click('[data-testid="inspector-tab-cover"]');
  await page.waitForSelector('[data-testid="cover-layout-panel"]');
  await page.click('[data-testid="cover-preset-cover-left"]');
  await page.evaluate(() => window.__ljoma.seek(6.4));
  await page.waitForTimeout(600);

  const whole = path.join(dir, 'desktop-1440x900.png');
  await page.screenshot({ path: whole });
  shots.push(path.relative(out, whole));

  // The Lyrics group in the Cover tab, with the four presentations in view.
  // The Lyrics group, in full: a tall viewport so the Inspector does not have to
  // scroll (a clipped screenshot of a scroll container only ever shows a slice).
  await page.setViewportSize({ width: 1440, height: 2400 });
  await page.waitForTimeout(500);
  const inspectorBox = await page.locator('.inspector-panel').first().boundingBox();
  if (inspectorBox) {
    const file = path.join(dir, 'desktop-lyrics-panel.png');
    await page.screenshot({ path: file, clip: { ...inspectorBox, height: Math.min(inspectorBox.height, 1500) } });
    shots.push(path.relative(out, file));
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(300);

  // One stage per presentation, chosen through the panel itself.
  for (const presentation of ['minimal-caption', 'lyric-focus', 'scrolling', 'cinematic']) {
    await page.click(`[data-testid="lyrics-presentation-${presentation}"]`);
    await page.evaluate(() => {
      window.__ljoma.selectLayer(null);
      window.__ljoma.seek(6.4);
    });
    await page.waitForTimeout(500);
    const file = path.join(dir, `desktop-stage-${presentation}.png`);
    await page.locator('.preview-canvas, [data-testid="preview-canvas"]').first().screenshot({ path: file }).catch(async () => {
      await page.screenshot({ path: file });
    });
    shots.push(path.relative(out, file));
  }

  // ── mobile ──────────────────────────────────────────────────────────────
  const mobile = await openStudio({ width: 390, height: 844 }, 2);
  const mobilePage = mobile.page;
  await mobilePage.evaluate(() => {
    window.__ljoma.applyCoverPreset('cover-left');
    window.__ljoma.applyLyricsPresentation('lyric-focus');
    window.__ljoma.seek(6.4);
  });
  await mobilePage.waitForTimeout(700);
  const mobileShot = path.join(dir, 'mobile-390x844.png');
  await mobilePage.screenshot({ path: mobileShot });
  shots.push(path.relative(out, mobileShot));

  // The mobile sheet that holds the cover + lyrics controls.
  await mobilePage.click('[data-testid="mnav-scene"]').catch(() => undefined);
  await mobilePage.waitForTimeout(400);
  const mobileCoverTab = mobilePage.locator('[data-testid="inspector-tab-cover"]');
  if (await mobileCoverTab.count()) {
    await mobileCoverTab.first().click();
    await mobilePage.waitForTimeout(500);
    const file = path.join(dir, 'mobile-cover-lyrics.png');
    await mobilePage.screenshot({ path: file });
    shots.push(path.relative(out, file));
  }
} finally {
  await browser.close();
  server.close();
}

console.log(JSON.stringify({ shots, consoleErrors }, null, 2));
if (consoleErrors.length) process.exitCode = 1;
