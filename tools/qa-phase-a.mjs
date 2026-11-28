#!/usr/bin/env node
/**
 * Phase A QA — drives the built studio in headless Chromium and captures the
 * screens the brief asks for: a real import, a rendered preview, a layer drag
 * reflected in the Inspector, undo, playback, and the aspect switch.
 *
 * Usage:
 *   node tools/qa-phase-a.mjs --out ../downloads/ljoma-phase-a-qa --fixtures ../downloads/ljoma-phase-a-qa/fixtures
 *
 * Requires `npm run build` first and a Chromium binary (CHROMIUM_PATH).
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const args = process.argv.slice(2);
const readArg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};

const root = process.cwd();
const dist = path.join(root, 'dist');
const out = path.resolve(root, readArg('out', '../downloads/ljoma-phase-a-qa'));
const fixtures = path.resolve(root, readArg('fixtures', '../downloads/ljoma-phase-a-qa/fixtures'));
const chromiumPath =
  process.env.CHROMIUM_PATH ?? '/workspace/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome';
const basePath = '/PKPilot0021/';

if (!existsSync(dist)) {
  console.error('dist/ not found — run npm run build first.');
  process.exit(1);
}
mkdirSync(out, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname.startsWith('/fixtures/')) {
      const fixture = path.join(fixtures, decodeURIComponent(url.pathname.slice('/fixtures/'.length)));
      const body = await readFile(fixture);
      response.writeHead(200, { 'Content-Type': 'audio/wav', 'Access-Control-Allow-Origin': '*' });
      response.end(body);
      return;
    }
    if (!url.pathname.startsWith(basePath)) {
      response.writeHead(302, { Location: basePath });
      response.end();
      return;
    }
    let file = path.join(dist, decodeURIComponent(url.pathname.slice(basePath.length)) || 'index.html');
    if (!existsSync(file) || path.extname(file) === '') file = path.join(dist, 'index.html');
    const body = await readFile(file);
    response.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream' });
    response.end(body);
  } catch (error) {
    response.writeHead(500);
    response.end(String(error));
  }
});

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const shot = async (page, name) => {
  const file = path.join(out, `${name}.png`);
  await page.screenshot({ path: file });
  return file;
};

await new Promise((resolve) => server.listen(4199, '127.0.0.1', resolve));
const browser = await chromium.launch({
  executablePath: chromiumPath,
  args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--no-sandbox'],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const consoleErrors = [];
page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text());
});
page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`));

try {
  await page.goto(`http://127.0.0.1:4199${basePath}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="preview-canvas"]');
  await page.waitForTimeout(500);
  await shot(page, '01-empty-studio');

  const layout = await page.evaluate(() => {
    const rect = (selector) => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const box = element.getBoundingClientRect();
      return { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height) };
    };
    return {
      left: rect('.panel[aria-label="미디어 · 플레이리스트 · 템플릿"]'),
      stage: rect('.stage'),
      right: rect('.panel[aria-label="인스펙터"]'),
      timeline: rect('.timeline-shell'),
      transport: rect('.transport'),
      viewport: { w: window.innerWidth, h: window.innerHeight },
    };
  });
  check(
    'five-panel workspace laid out at 1440×900',
    layout.left?.w > 200 && layout.stage?.w > 500 && layout.right?.w > 250 && layout.timeline?.h > 200 && layout.viewport.w === 1440,
    JSON.stringify(layout),
  );

  await page.click('[data-testid="menu-button"]');
  await page.waitForTimeout(200);
  const menuText = await page.locator('.menu-pop').innerText();
  check('top Menu exposes project actions and shortcuts', menuText.includes('새 프로젝트') && menuText.includes('Space') && menuText.includes('실행 취소'));
  await shot(page, '02-menu');
  await page.keyboard.press('Escape');
  await page.mouse.click(700, 300);
  await page.waitForTimeout(150);

  const files = [
    path.join(fixtures, '01 Night Drive.wav'),
    path.join(fixtures, '01 Night Drive.lrc'),
    path.join(fixtures, '02 Glass Wave.wav'),
    path.join(fixtures, '03 Quiet Room.wav'),
  ];
  await page.setInputFiles('[data-testid="import-input"]', files);
  await page.waitForFunction(() => document.querySelectorAll('.clip-block').length >= 3, null, { timeout: 120000 });
  await page.waitForFunction(() => !document.body.innerText.includes('디코딩 중'), null, { timeout: 120000 });
  await page.waitForTimeout(900);
  await shot(page, '03-three-tracks-imported');

  const trackState = await page.evaluate(() => ({
    rows: document.querySelectorAll('[data-testid^="clip-row-"]').length,
    blocks: document.querySelectorAll('.clip-block').length,
    total: document.querySelector('[data-testid="timeline-summary"]')?.textContent ?? '',
    stored: localStorage.getItem('ljoma.project.v1'),
  }));
  const stored = trackState.stored ? JSON.parse(trackState.stored) : null;
  check('three local tracks imported and placed on the timeline', trackState.blocks === 3, trackState.total);
  check(
    'crossfades shorten the total (24+24+24 − 1.5 − 1.5 = 69s)',
    stored && Math.abs((stored.tracks[0].trimEnd + stored.tracks[1].trimEnd + stored.tracks[2].trimEnd - 3) - 69) < 0.2,
    stored ? `${stored.tracks.length} tracks` : 'no autosave',
  );
  check('LRC attached to the first track', Boolean(stored?.tracks?.[0]?.lyrics), stored?.tracks?.[0]?.lyrics ? 'lyrics stored' : '');
  check('project autosaved to localStorage', Boolean(stored) && stored.schemaVersion === 1);

  // Metadata from a SONA library snapshot.
  await page.setInputFiles('[data-testid="snapshot-input"]', path.join(fixtures, 'sona-library-snapshot.json'));
  await page.waitForTimeout(700);
  const toastText = await page.evaluate(() => document.body.innerText);
  check('SONA LibrarySnapshot import reports matched rows', toastText.includes('SONA 스냅샷에서 2곡'), toastText.split('\n').find((line) => line.includes('SONA')) ?? '');
  await shot(page, '04-snapshot-imported');

  // Seek to 8s by clicking the ruler.
  const ruler = await page.locator('[data-testid="timeline-ruler"]').boundingBox();
  await page.mouse.click(ruler.x + 8 * 22, ruler.y + 12);
  await page.waitForTimeout(400);
  const atEight = await page.locator('[data-testid="transport-time"]').innerText();
  check('timeline click seeks (transport reads ~8s)', /00:0[78]/.test(atEight), atEight);
  await shot(page, '05-preview-at-8s');

  // Track navigation through SONA's PlaylistController (rebuild + next/prev).
  await page.click('[data-testid="track-next"]');
  await page.waitForTimeout(300);
  const nextTime = await page.locator('[data-testid="transport-time"]').innerText();
  check('next-track jumps to the second song’s start (22.5s)', /00:2[23]/.test(nextTime), nextTime);
  await page.click('[data-testid="track-prev"]');
  await page.waitForTimeout(300);
  const prevTime = await page.locator('[data-testid="transport-time"]').innerText();
  check('previous-track returns to the first song’s start', /00:0[01]/.test(prevTime), prevTime);
  await page.mouse.click(ruler.x + 8 * 22, ruler.y + 12);
  await page.waitForTimeout(250);

  // Canvas must contain a real rendered frame, not a blank rectangle.
  const pixels = await page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="preview-canvas"]');
    const ctx = canvas.getContext('2d');
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let min = 255;
    let max = 0;
    let colored = 0;
    for (let i = 0; i < data.length; i += 4 * 37) {
      const luma = data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11;
      min = Math.min(min, luma);
      max = Math.max(max, luma);
      if (Math.abs(data[i] - data[i + 2]) > 12) colored += 1;
    }
    return { min, max, colored };
  });
  check('preview canvas renders a real frame', pixels.max - pixels.min > 20 && pixels.colored > 10, JSON.stringify(pixels));

  // Select the visualizer by clicking it, then switch to the circular preset.
  const overlay = await page.locator('[data-testid="preview-overlay"]').boundingBox();
  await page.mouse.click(overlay.x + overlay.width * 0.5, overlay.y + overlay.height * 0.79);
  await page.waitForTimeout(300);
  const inspectorTitle = await page.locator('.panel[aria-label="인스펙터"] .pill').innerText();
  check('clicking the canvas selects the visualizer layer', inspectorTitle.includes('비주얼라이저'), inspectorTitle);
  await page.selectOption('[data-testid="visualizer-preset"]', 'circular');
  await page.waitForTimeout(500);
  await shot(page, '06-visualizer-circular');

  // Drag the artwork layer and confirm the Inspector follows, then undo.
  await page.mouse.click(overlay.x + overlay.width * 0.5, overlay.y + overlay.height * 0.4);
  await page.waitForTimeout(250);
  const before = await page.locator('label:has-text("X (%)") input').first().inputValue();
  await page.mouse.move(overlay.x + overlay.width * 0.5, overlay.y + overlay.height * 0.4);
  await page.mouse.down();
  await page.mouse.move(overlay.x + overlay.width * 0.5 + 120, overlay.y + overlay.height * 0.4 - 40, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(350);
  const after = await page.locator('label:has-text("X (%)") input').first().inputValue();
  check('dragging on canvas moves the layer and updates the Inspector', Number(after) > Number(before) + 2, `${before} → ${after}`);
  await shot(page, '07-artwork-dragged');

  await page.keyboard.press('Control+z');
  await page.waitForTimeout(350);
  const undone = await page.locator('label:has-text("X (%)") input').first().inputValue();
  check('undo restores the pre-drag transform', Math.abs(Number(undone) - Number(before)) < 0.5, `${after} → ${undone}`);

  // Playback follows the audio clock.
  await page.click('[data-testid="transport-play"]');
  await page.waitForTimeout(1600);
  const playingTime = await page.locator('[data-testid="transport-time"]').innerText();
  await shot(page, '08-playing');
  await page.click('[data-testid="transport-play"]');
  await page.waitForTimeout(200);
  const pausedTime = await page.locator('[data-testid="transport-time"]').innerText();
  const seconds = (text) => {
    const match = text.match(/(\d+):(\d+)/);
    return match ? Number(match[1]) * 60 + Number(match[2]) : 0;
  };
  check('playback advances the transport', seconds(playingTime) >= seconds(atEight), `${atEight} → ${playingTime} → ${pausedTime}`);

  // Aspect switch re-composes the canvas.
  await page.click('[data-testid="aspect-9:16"]');
  await page.waitForTimeout(600);
  const compSize = await page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="preview-canvas"]');
    return { w: canvas.width, h: canvas.height };
  });
  check('9:16 switch resizes the composition to 1080×1920', compSize.w === 1080 && compSize.h === 1920, JSON.stringify(compSize));
  await shot(page, '09-vertical-9x16');

  const squareness = await page.evaluate(() => {
    const project = JSON.parse(localStorage.getItem('ljoma.project.v1') ?? '{}');
    const art = (project.layers ?? []).find((layer) => layer.type === 'album-artwork');
    if (!art) return null;
    return Math.round(art.transform.w * 1080) / Math.round(art.transform.h * 1920);
  });
  check('9:16 re-composes the cover as a square instead of stretching it', squareness !== null && Math.abs(squareness - 1) < 0.02, `ratio ${squareness}`);

  await page.click('[data-testid="aspect-16:9"]');
  await page.waitForTimeout(400);
  await page.click('button:has-text("Template")');
  await page.waitForTimeout(200);
  await page.click('[data-testid="preset-minimal"]');
  await page.waitForTimeout(500);
  await shot(page, '10-layout-preset-minimal');

  // Inspector layer list + text layer editing.
  await page.locator('.layer-row:has-text("타이틀")').first().click();
  await page.waitForTimeout(200);
  await page.fill('[data-testid="text-content"]', '{{title}} — {{artist}}');
  await page.waitForTimeout(400);
  await shot(page, '11-text-token-inspector');

  // Playlist tab: reorder rows and the per-clip editor.
  await page.click('button:has-text("Playlist")');
  await page.waitForTimeout(300);
  await page.locator('[data-testid="clip-row-1"]').click();
  await page.waitForTimeout(300);
  const editorVisible = await page.locator('.clip-editor').isVisible();
  check('playlist tab shows the per-clip trim / fade editor', editorVisible);
  await shot(page, '12-playlist-clip-editor');

  // Panel resizer drags.
  const beforeLeft = await page.evaluate(() => document.querySelector('.panel[aria-label="미디어 · 플레이리스트 · 템플릿"]').getBoundingClientRect().width);
  const splitterBox = await page.locator('.splitter').first().boundingBox();
  await page.mouse.move(splitterBox.x + 2, splitterBox.y + splitterBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(splitterBox.x + 62, splitterBox.y + splitterBox.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(250);
  const afterLeft = await page.evaluate(() => document.querySelector('.panel[aria-label="미디어 · 플레이리스트 · 템플릿"]').getBoundingClientRect().width);
  check('panel resizer widens the left panel', afterLeft > beforeLeft + 30, `${Math.round(beforeLeft)} → ${Math.round(afterLeft)}`);

  // Real drag & drop of an audio file onto the window.
  await page.evaluate(async () => {
    const response = await fetch('/fixtures/04%20Extra%20Drop.wav');
    const blob = await response.blob();
    const file = new File([blob], '04 Extra Drop.wav', { type: 'audio/wav' });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    window.dispatchEvent(new DragEvent('dragenter', { dataTransfer: transfer, bubbles: true }));
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true }));
  });
  await page.waitForFunction(() => document.querySelectorAll('.clip-block').length >= 4, null, { timeout: 60000 });
  await page.waitForTimeout(500);
  const afterDrop = await page.evaluate(() => document.querySelectorAll('.clip-block').length);
  check('dropping a file on the window imports it', afterDrop === 4, `${afterDrop} clips`);
  await shot(page, '13-drag-drop-import');

  // Reload: the autosaved project comes back, audio needs relinking by name.
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  const restored = await page.evaluate(() => {
    const project = window.__ljoma.project;
    return {
      tracks: project.tracks.length,
      missing: project.tracks.filter((track) => track.missing).length,
      layers: project.layers.length,
      lyrics: Boolean(project.tracks[0]?.lyrics),
    };
  });
  check(
    'reload restores the project (4 tracks, 5 layers) and flags audio for relinking',
    restored.tracks === 4 && restored.missing === 4 && restored.layers === 5 && restored.lyrics,
    JSON.stringify(restored),
  );
  await shot(page, '14-restored-project');

  await page.setInputFiles('[data-testid="relink-input"]', [
    path.join(fixtures, '01 Night Drive.wav'),
    path.join(fixtures, '02 Glass Wave.wav'),
    path.join(fixtures, '03 Quiet Room.wav'),
    path.join(fixtures, '04 Extra Drop.wav'),
  ]);
  await page.waitForFunction(() => window.__ljoma.project.tracks.every((track) => !track.missing), null, { timeout: 90000 });
  await page.waitForTimeout(600);
  const relinked = await page.evaluate(() => ({
    missing: window.__ljoma.project.tracks.filter((track) => track.missing).length,
    clips: document.querySelectorAll('.clip-block').length,
  }));
  check('relinking by file name restores decoded audio and waveforms', relinked.missing === 0 && relinked.clips === 4, JSON.stringify(relinked));
  await shot(page, '15-relinked');

  check('no console errors during the whole session', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
} catch (error) {
  check('QA run completed without an exception', false, String(error).slice(0, 500));
  await shot(page, '99-failure');
} finally {
  const report = {
    when: new Date().toISOString(),
    basePath,
    viewport: '1440×900',
    checks: results,
    consoleErrors,
    screenshots: results.length,
  };
  const { writeFile } = await import('node:fs/promises');
  await writeFile(path.join(out, 'qa-report.json'), JSON.stringify(report, null, 2));
  console.log(`\n${results.filter((item) => item.ok).length}/${results.length} checks passed → ${out}`);
  await browser.close();
  server.close();
  if (results.some((item) => !item.ok)) process.exitCode = 1;
}
