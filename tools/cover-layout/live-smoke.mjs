#!/usr/bin/env node
/**
 * Cover Layout — live smoke test against the deployed beta preview.
 *
 *   node tools/cover-layout/live-smoke.mjs [--url https://hyangdan2.github.io/PKPilot0021/beta/]
 *
 * Checks that the page loads (HTTP 200), boots without console errors, exposes
 * the Cover tab and applies a layout to the real scene.
 */

import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { CHROMIUM, LD_LIBRARY_PATH, ensureDir } from '../qa-lib.mjs';

process.env.LD_LIBRARY_PATH = LD_LIBRARY_PATH;

const args = process.argv.slice(2);
const readArg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const url = readArg('url', 'https://hyangdan2.github.io/PKPilot0021/beta/');
const out = await ensureDir(readArg('out', '/workspace/downloads/ljoma-cover-layout/02-ui'));

const browser = await chromium.launch({
  executablePath: CHROMIUM,
  args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--no-sandbox', '--disable-gpu'],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const page = await context.newPage();
const consoleErrors = [];
page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text());
});
page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`));

const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};

let status = 0;
try {
  const response = await page.goto(url, { waitUntil: 'networkidle' });
  status = response?.status() ?? 0;
  check('beta page responds 200', status === 200, String(status));
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="preview-canvas"]', { timeout: 30_000 });
  check('Studio boots with a preview canvas', true);

  // A real track so the frame has artwork and tokens, exactly like the Studio.
  await page.setInputFiles('[data-testid="import-input"]', path.join(out, '..', 'assets', 'media', 'golden-hour.mp3'));
  await page.waitForFunction(() => window.__ljoma?.project?.tracks?.length === 1, null, { timeout: 120_000 });
  await page.setInputFiles('[data-testid="image-input"]', path.join(process.cwd(), 'public/samples/backgrounds/aurora-sky.jpg'));
  await page.waitForFunction(
    () => window.__ljoma?.project?.layers?.some((layer) => layer.type === 'background-image' && String(layer.data.imageUrl ?? '').startsWith('data:')),
    null,
    { timeout: 60_000 },
  );
  await page.click('[data-testid="inspector-tab-cover"]');
  await page.waitForSelector('[data-testid="cover-layout-panel"]');
  check('Cover tab opens the layout panel', true);

  await page.click('[data-testid="cover-preset-bottom-card"]');
  await page.waitForTimeout(600);
  const applied = await page.evaluate(() => ({
    preset: window.__ljoma.activeCoverPreset(),
    backdropMode: window.__ljoma.project.layers.find((l) => l.type === 'background-image')?.data.coverMode ?? null,
    artFrame: window.__ljoma.project.layers.find((l) => l.type === 'album-artwork')?.data.frame ?? null,
    roles: window.__ljoma.project.layers.filter((l) => l.type === 'text').map((l) => l.data.role ?? null),
  }));
  check('layout applies to the live scene', applied.preset === 'bottom-card', JSON.stringify(applied));
  check('album art frame is written', applied.artFrame === 'thin-border', String(applied.artFrame));
  check('three type roles exist', applied.roles.filter(Boolean).length >= 3, applied.roles.join(','));

  // ── lyrics integration, on the deployed build ─────────────────────────
  await page.evaluate(() => window.__ljoma.seek(6.4));
  await page.waitForTimeout(500);
  const beforeChips = await page.locator('[data-testid^="lyrics-presentation-"]').count();
  check('Lyrics group is present in the Cover tab', beforeChips === 4, `${beforeChips} presentation chips`);
  if (beforeChips === 4) {
    await page.click('[data-testid="lyrics-presentation-scrolling"]');
    await page.waitForTimeout(700);
    const lyrics = await page.evaluate(() => {
      const layer = window.__ljoma.project.layers.find((item) => item.type === 'lyrics');
      return {
        presentation: layer?.data.presentation ?? null,
        transition: layer?.data.transition ?? null,
        contextLines: layer?.data.contextLines ?? null,
        visible: layer?.visible ?? null,
        fallback: layer?.data.fallback ?? 'missing',
        followCover: layer?.data.followCover ?? null,
      };
    });
    check('a lyric presentation applies on the live build', lyrics.presentation === 'scrolling', JSON.stringify(lyrics));
    check('the presentation brings its own numbers', lyrics.transition === 'scroll' && lyrics.contextLines === 2, `transition ${lyrics.transition} · context ${lyrics.contextLines}`);
    check('the lyric layer is on and draws no placeholder', lyrics.visible === true && lyrics.fallback === '', `visible ${lyrics.visible} · fallback "${lyrics.fallback}"`);
    check('the layout keeps the block clear of the cover', await page.evaluate(() => window.__ljoma.activeCoverPreset()) === 'bottom-card', 'still Bottom Card');
  }
  await page.waitForTimeout(300);
  const shot = path.join(out, 'beta-live-1440x900.png');
  await page.screenshot({ path: shot });
  check('screenshot captured', true, shot);
} catch (error) {
  check('smoke run completed', false, error instanceof Error ? error.message : String(error));
} finally {
  await browser.close();
}

check('console errors are zero', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
await writeFile(path.join(out, 'live-smoke.json'), JSON.stringify({ url, status, checks, consoleErrors }, null, 2));
const failed = checks.filter((entry) => !entry.ok).length;
console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
if (failed) process.exitCode = 1;
