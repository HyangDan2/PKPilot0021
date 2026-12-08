#!/usr/bin/env node
/**
 * LJÓMA Unified Visualizer — live beta smoke test.
 *
 * Drives the deployed preview (not a local build): the Studio opens, the four
 * tabs exist, the Preset Library applies a look, the beta build writes its own
 * autosave key, production is untouched, and the console stays clean.
 *
 *   node tools/unified-qa/live-smoke.mjs [url]
 */

import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { CHROMIUM, LD_LIBRARY_PATH, ensureDir } from '../qa-lib.mjs';

process.env.LD_LIBRARY_PATH = process.env.LD_LIBRARY_PATH || LD_LIBRARY_PATH;

const URL = process.argv[2] ?? 'https://hyangdan2.github.io/PKPilot0021/beta/';
const OUT = process.env.QA_OUT ?? '/workspace/downloads/ljoma-unified-visualizer/live';
await ensureDir(OUT);

const checks = [];
const check = (name, ok, detail) => {
  checks.push({ name, ok: Boolean(ok), detail: detail === undefined ? undefined : String(detail) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `  — ${detail}` : ''}`);
};

const browser = await chromium.launch({ executablePath: CHROMIUM, args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'] });

async function smoke({ name, width, height, mobile }) {
  const context = await browser.newContext({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`));

  const response = await page.goto(URL, { waitUntil: 'domcontentloaded' });
  check(`${name}: HTTP ${response?.status()}`, response?.status() === 200);
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="sample-project-start"]', { timeout: 45_000 });
  await page.click('[data-testid="sample-project-start"]');
  const confirm = await page.$('[data-testid="sample-project-confirm-ok"]');
  if (confirm) await confirm.click();
  await page.waitForTimeout(2000);
  if (mobile) await page.click('[data-testid="mnav-style"]');
  await page.waitForSelector('[data-testid="visualizer-studio"]', { timeout: 30_000 });
  check(`${name}: Visualizer Studio present`, true);

  for (const tab of ['shape', 'motion', 'color', 'advanced']) {
    await page.click(`[data-testid="viz-tab-${tab}"]`);
    await page.waitForTimeout(200);
  }
  check(`${name}: four Studio tabs open`, true);

  await page.click('[data-testid="viz-tab-shape"]');
  await page.click('[data-testid="open-visualizer-presets"]');
  await page.waitForSelector('[data-testid="visualizer-preset-modal"]');
  const cards = await page.$$eval('[data-testid="visualizer-preset-modal"] .viz-card', (items) => items.length);
  check(`${name}: Preset Library lists 22 looks`, cards === 22, `${cards}`);
  await page.click('[data-testid="modal-preset-nova"]');
  await page.waitForTimeout(800);
  const status = await page.textContent('[data-testid="viz-preset-status"]');
  check(`${name}: NOVA applied`, /NOVA/.test(status ?? ''), status ?? '');

  const key = await page.evaluate(() => Object.keys(localStorage).find((entry) => entry.includes('project')) ?? '');
  check(`${name}: beta autosave channel`, key.startsWith('ljoma.beta.'), key);
  check(`${name}: no console errors`, consoleErrors.length === 0, consoleErrors.slice(0, 2).join(' | '));

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(`${name}: no horizontal scroll`, overflow <= 1, `${overflow}px`);

  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  await context.close();
}

await smoke({ name: 'live-desktop-1440', width: 1440, height: 900, mobile: false });
await smoke({ name: 'live-mobile-390', width: 390, height: 844, mobile: true });
await browser.close();

const passed = checks.filter((entry) => entry.ok).length;
await writeFile(path.join(OUT, 'live-checks.json'), JSON.stringify({ url: URL, checks }, null, 2));
console.log(`\n${passed}/${checks.length} live checks passed · ${URL}`);
if (passed !== checks.length) process.exitCode = 1;
