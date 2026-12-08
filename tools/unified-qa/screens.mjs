#!/usr/bin/env node
/**
 * LJÓMA Unified Visualizer — Studio UI evidence.
 *
 * Serves the built Studio and captures the four Studio tabs and the unified
 * Preset Library at the two viewports the work order names (1440×900 desktop,
 * 390×844 phone). It also asserts the things the unification promises: the four
 * tabs exist on both, the Studio does not scroll the page sideways, the duplicate
 * Quick Preset rows are gone, and the console stays clean.
 *
 *   npm run build && node tools/unified-qa/screens.mjs
 */

import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { CHROMIUM, LD_LIBRARY_PATH, ensureDir, exists, serveStatic } from '../qa-lib.mjs';

process.env.LD_LIBRARY_PATH = process.env.LD_LIBRARY_PATH || LD_LIBRARY_PATH;

const ROOT = process.cwd();
const PORT = Number(process.env.QA_PORT ?? 4197);
const OUT = process.env.QA_OUT ?? '/workspace/downloads/ljoma-unified-visualizer/ui';
const TABS = ['shape', 'motion', 'color', 'advanced'];

const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok: Boolean(ok), detail: detail === undefined ? undefined : String(detail) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `  — ${detail}` : ''}`);
}

if (!exists(path.join(ROOT, 'dist', 'index.html'))) throw new Error('dist/ not found — run `npm run build` first.');
await ensureDir(OUT);
await mkdir(OUT, { recursive: true });

const server = await serveStatic(path.join(ROOT, 'dist'), PORT);
const base = `http://127.0.0.1:${PORT}/PKPilot0021/`;

const browser = await chromium.launch({
  executablePath: CHROMIUM,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
});

const consoleErrors = [];
const pageErrors = [];

async function openStudio(page, mobile) {
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="sample-project-start"]', { timeout: 30_000 });
  await page.click('[data-testid="sample-project-start"]');
  // The sample project may ask before replacing a restored project.
  const confirm = await page.$('[data-testid="sample-project-confirm-ok"]');
  if (confirm) await confirm.click();
  await page.waitForTimeout(1500);
  if (mobile) {
    // The phone shell keeps the Studio inside the Style context panel.
    await page.click('[data-testid="mnav-style"]');
  }
  await page.waitForSelector('[data-testid="visualizer-studio"]', { timeout: 30_000 });
}

async function captureViewport({ name, width, height, mobile }) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 2,
    isMobile: mobile,
    hasTouch: mobile,
  });
  const page = await context.newPage();
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(`[${name}] ${message.text()}`);
  });
  page.on('pageerror', (error) => pageErrors.push(`[${name}] ${error.message}`));
  await openStudio(page, mobile);

  if (mobile) {
    await page.waitForTimeout(400);
  } else {
    await page.click('[data-testid="inspector-tab-style"]').catch(() => {});
  }
  await page.waitForSelector('[data-testid="viz-tab-shape"]');

  for (const tab of TABS) {
    await page.click(`[data-testid="viz-tab-${tab}"]`);
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(OUT, `${name}-${tab}.png`), fullPage: false });
  }

  await page.click('[data-testid="viz-tab-shape"]');
  await page.click('[data-testid="open-visualizer-presets"]');
  await page.waitForSelector('[data-testid="visualizer-preset-modal"]', { timeout: 10_000 });
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(OUT, `${name}-preset-library.png`), fullPage: false });

  // The library is one grid grouped by shape: every card is a `.viz-card`.
  const cards = await page.$$eval('[data-testid="visualizer-preset-modal"] .viz-card', (items) => items.length);
  check(`${name}: preset library shows all 22 looks`, cards === 22, `${cards} cards`);
  const shapeTabs = await page.$$eval('[data-testid="visualizer-preset-modal"] .studio-modal-tab', (items) =>
    items.map((item) => item.textContent?.trim() ?? ''),
  );
  check(`${name}: library is grouped by shape, not generation`, shapeTabs.length >= 7 && !shapeTabs.some((label) => /Classic|Premium|AE Spectrum|V3/.test(label ?? '')), shapeTabs.join(' · '));

  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  // Pick a preset from the library and confirm the Studio reports it.
  await page.click('[data-testid="open-visualizer-presets"]');
  await page.waitForSelector('[data-testid="visualizer-preset-modal"]');
  await page.click('[data-testid="modal-preset-pure"]');
  await page.waitForTimeout(600);
  const status = await page.textContent('[data-testid="viz-preset-name"], [data-testid="viz-preset-status"]');
  check(`${name}: applying PURE reports the preset`, /PURE/.test(status ?? ''), status ?? '');

  // A manual edit flips the state to Custom.
  await page.click('[data-testid="viz-tab-motion"]');
  await page.waitForTimeout(250);
  const slider = await page.$('[data-testid="viz-trail"]');
  if (!slider) {
    await page.click('[data-testid="viz-tab-advanced"]');
    await page.waitForTimeout(250);
  }
  const trail = await page.$('[data-testid="viz-trail"]');
  if (trail) {
    await trail.fill('0.8');
    await page.waitForTimeout(400);
    const custom = await page.textContent('[data-testid="viz-preset-status"]');
    check(`${name}: a manual edit marks the look Custom`, /Custom/.test(custom ?? ''), custom ?? '');
  }

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(`${name}: no page-level horizontal scroll`, overflow <= 1, `${overflow}px`);

  const duplicateQuick = await page.$$eval('[data-testid="v2-preset-group-cutting-edge"], [data-testid="v2-preset-group-creative"]', (items) => items.length);
  check(`${name}: duplicate quick preset rows removed`, duplicateQuick === 0, `${duplicateQuick} rows`);

  const versionBadge = await page.$$eval('.viz-studio .pill', (items) => items.map((item) => item.textContent?.trim()).filter(Boolean));
  check(`${name}: no release-generation badge in the Studio`, !versionBadge.some((label) => /V2\.\d|V3/.test(label ?? '')), versionBadge.join(' · '));

  await context.close();
}

await captureViewport({ name: 'desktop-1440', width: 1440, height: 900, mobile: false });
await captureViewport({ name: 'mobile-390', width: 390, height: 844, mobile: true });

check('console errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
check('uncaught page errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));

await browser.close();
server.close();

const passed = checks.filter((entry) => entry.ok).length;
const summary = `${passed}/${checks.length} checks passed`;
await writeFile(path.join(OUT, 'ui-checks.json'), JSON.stringify({ summary, checks, consoleErrors, pageErrors }, null, 2));
console.log(`\n${summary}`);
console.log(`screenshots: ${OUT}`);
if (passed !== checks.length) process.exitCode = 1;
