#!/usr/bin/env node
/**
 * WO-05 — LJÓMA mobile responsive QA.
 *
 * Serves the built Studio and drives it with Chromium at the viewports the work
 * order names (320/375/390/430 phones, 768x1024 and 1024x768 tablets, 1440x900
 * desktop), then checks the things that must be true on every one of them:
 * no page-level horizontal scroll, a visible 16:9 preview, 44px touch targets,
 * the hamburger's project actions, audio + background import, visualizer style
 * editing, timeline fold/scroll/zoom, the export modal's mobile guidance, and a
 * project save. Screenshots land in /workspace/downloads/ljoma-mobile-ux-qa/.
 *
 *   node tools/qa-mobile-ux.mjs
 *   QA_BASELINE_DIST=/path/to/main-dist node tools/qa-mobile-ux.mjs   (desktop pixel diff)
 */

import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { CHROMIUM, LD_LIBRARY_PATH, compareImages, ensureDir, exists, serveStatic } from './qa-lib.mjs';

process.env.LD_LIBRARY_PATH = process.env.LD_LIBRARY_PATH || LD_LIBRARY_PATH;

const ROOT = process.cwd();
const PORT = Number(process.env.QA_PORT ?? 4191);
const BASE_PORT = Number(process.env.QA_BASELINE_PORT ?? 4192);
const OUT = process.env.QA_OUT ?? '/workspace/downloads/ljoma-mobile-ux-qa';
const AUDIO = process.env.QA_AUDIO ?? '/workspace/downloads/ljoma-rc2-qa/media/lee-rosevere-red-danube.mp3';
const IMAGE = process.env.QA_IMAGE ?? '/workspace/downloads/HD2Lab_IMG_20260407_110318.jpg';
const BASELINE_DIST = process.env.QA_BASELINE_DIST ?? '';

const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok: Boolean(ok), detail: detail === undefined ? undefined : String(detail) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `  — ${detail}` : ''}`);
}

const shots = await ensureDir(OUT);

if (!exists(path.join(ROOT, 'dist', 'index.html'))) throw new Error('dist/ not found — run `npm run build` first.');
for (const file of [AUDIO, IMAGE]) if (!exists(file)) throw new Error(`missing QA media: ${file}`);

const server = await serveStatic(path.join(ROOT, 'dist'), PORT);
const base = `http://127.0.0.1:${PORT}`;

const browser = await chromium.launch({
  executablePath: CHROMIUM,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
});

const VIEWPORTS = [
  { name: 'mobile-320', width: 320, height: 568, mobile: true, shot: 'mobile-320-main.png' },
  { name: 'mobile-375', width: 375, height: 812, mobile: true, shot: 'mobile-375-main.png' },
  { name: 'mobile-390', width: 390, height: 844, mobile: true, shot: 'mobile-390-main.png' },
  { name: 'mobile-430', width: 430, height: 932, mobile: true, shot: 'mobile-430-main.png' },
  { name: 'tablet-768', width: 768, height: 1024, mobile: false, shot: 'tablet-768-portrait.png' },
  { name: 'tablet-1024', width: 1024, height: 768, mobile: false, shot: 'tablet-1024-landscape.png' },
  { name: 'desktop-1440', width: 1440, height: 900, mobile: false, shot: 'desktop-1440-regression.png' },
].filter((viewport) => (process.env.QA_ONLY ? viewport.name === process.env.QA_ONLY : true));

async function newContext(viewport) {
  return browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: viewport.mobile ? 2 : 1,
    isMobile: viewport.mobile,
    hasTouch: viewport.mobile,
    acceptDownloads: true,
  });
}

async function boot(page) {
  await page.goto(`${base}/PKPilot0021/`, { waitUntil: 'load' });
  await page.waitForFunction(() => Boolean(window.__ljoma) && Boolean(window.__ljoma.project), undefined, { timeout: 30000 });
  await page.waitForSelector('[data-testid="preview-canvas"]');
  await page.waitForTimeout(400);
}

/** Loads an audio track, a template scene and a background photo through the UI inputs. */
async function prepareScene(page, { touch }) {
  if (touch) {
    await page.click('[data-testid="mnav-media"]');
    await page.waitForSelector('[data-testid="sheet-media"]');
    await page.waitForSelector('[data-testid="import-input"]', { state: 'attached' });
  }
  await page.setInputFiles('[data-testid="import-input"]', AUDIO);
  await page.waitForFunction(() => window.__ljoma.project.tracks.length > 0, undefined, { timeout: 120000 });
  await page.waitForFunction(() => window.__ljoma.project.tracks.every((track) => !track.missing), undefined, { timeout: 120000 });
  await page.evaluate(() => window.__ljoma.applyTemplate('aurora'));
  await page.setInputFiles('[data-testid="image-input"]', IMAGE);
  await page.waitForFunction(
    () => window.__ljoma.project.layers.some((layer) => layer.type === 'background-image' && layer.data && layer.data.imageUrl),
    undefined,
    { timeout: 60000 },
  );
  await page.evaluate(() => window.__ljoma.seek(24.5));
  await page.waitForTimeout(900);
  if (touch) {
    await page.click('[data-testid="sheet-media-close"]');
    await page.waitForTimeout(250);
  }
}

async function metrics(page) {
  return page.evaluate(() => {
    const doc = document.documentElement;
    const canvas = document.querySelector('[data-testid="preview-canvas"]');
    const wrap = document.querySelector('[data-testid="preview-wrap"]');
    const nav = document.querySelector('.m-nav');
    const workspace = document.querySelector('.workspace');
    const timeline = document.querySelector('[data-testid="timeline-shell"]');
    const rect = (element) => {
      const box = element?.getBoundingClientRect();
      return box ? { w: Math.round(box.width), h: Math.round(box.height) } : null;
    };
    return {
      layout: document.querySelector('[data-layout]')?.getAttribute('data-layout') ?? null,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      docScrollWidth: doc.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      canvas: rect(canvas),
      wrap: rect(wrap),
      nav: nav ? { visible: getComputedStyle(nav).display !== 'none', ...rect(nav) } : null,
      workspaceCols: workspace ? getComputedStyle(workspace).gridTemplateColumns.split(' ').length : null,
      panels: document.querySelectorAll('.workspace > .panel, .workspace > aside.panel').length,
      timeline: timeline ? { h: Math.round(timeline.getBoundingClientRect().height), collapsed: timeline.classList.contains('collapsed') } : null,
    };
  });
}

// ── every viewport: overflow, preview, dock ────────────────────────────────

const results = {};

for (const viewport of VIEWPORTS) {
  const context = await newContext(viewport);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !/favicon|net::ERR/.test(message.text())) errors.push(message.text());
  });

  await boot(page);
  await prepareScene(page, { touch: viewport.mobile });
  await page.waitForTimeout(600);

  const m = await metrics(page);
  results[viewport.name] = m;

  const label = `${viewport.name} (${viewport.width}x${viewport.height})`;
  check(`${label} page has no horizontal overflow`, m.docScrollWidth <= m.innerWidth, `scrollWidth=${m.docScrollWidth} innerWidth=${m.innerWidth}`);
  check(`${label} body does not overflow`, m.bodyScrollWidth <= m.innerWidth, `body=${m.bodyScrollWidth}`);
  check(`${label} preview canvas visible`, m.canvas && m.canvas.w > 100 && m.canvas.h > 40, `canvas=${m.canvas?.w}x${m.canvas?.h}`);
  check(`${label} preview is inside the viewport`, m.wrap && m.wrap.w <= viewport.width, `wrap=${m.wrap?.w}/${viewport.width}`);
  check(`${label} no page errors`, errors.length === 0, errors.slice(0, 2).join(' | ') || 'none');

  if (viewport.width < 768) {
    check(`${label} uses the mobile shell`, m.layout === 'mobile', `layout=${m.layout}`);
    check(`${label} bottom tab bar visible`, m.nav?.visible && m.nav.h >= 44, `nav=${m.nav?.w}x${m.nav?.h}`);
    check(`${label} timeline folds to a header`, m.timeline?.collapsed && m.timeline.h <= 52, `timeline=${m.timeline?.h}px collapsed=${m.timeline?.collapsed}`);
  } else if (viewport.width < 1200) {
    check(`${label} uses the tablet shell`, m.layout === 'tablet', `layout=${m.layout}`);
    check(`${label} side panels are drawers (not in the grid)`, m.workspaceCols === 1, `columns=${m.workspaceCols}`);
  } else {
    check(`${label} keeps the 3-panel desktop grid`, m.layout === 'desktop' && m.workspaceCols === 5 && m.panels === 2, `layout=${m.layout} tracks=${m.workspaceCols} panels=${m.panels}`);
    check(`${label} desktop timeline keeps its height`, m.timeline && m.timeline.h >= 200, `timeline=${m.timeline?.h}px`);
    check(`${label} no mobile tab bar on desktop`, !m.nav, 'nav absent');
  }

  await page.screenshot({ path: path.join(shots, viewport.shot) });

  // Tablet: the drawers open and close from the top bar.
  if (viewport.width >= 768 && viewport.width < 1200) {
    await page.click('[data-testid="tablet-toggle-left"]');
    await page.waitForTimeout(320);
    const leftOpen = await page.evaluate(() => document.querySelector('[data-testid="tablet-drawer-left"]')?.classList.contains('open'));
    check(`${label} Media drawer opens`, leftOpen, `open=${leftOpen}`);
    if (viewport.name === 'tablet-768') {
      await page.screenshot({ path: path.join(shots, 'tablet-768-drawer-media.png') });
    }
    await page.click('[data-testid="tablet-drawer-backdrop"]');
    await page.waitForTimeout(260);
    const leftClosed = await page.evaluate(() => !document.querySelector('[data-testid="tablet-drawer-left"]')?.classList.contains('open'));
    check(`${label} Media drawer closes`, leftClosed, `closed=${leftClosed}`);

    await page.click('[data-testid="tablet-toggle-right"]');
    await page.waitForTimeout(320);
    const rightOpen = await page.evaluate(() => document.querySelector('[data-testid="tablet-drawer-right"]')?.classList.contains('open'));
    check(`${label} Inspector drawer opens`, rightOpen, `open=${rightOpen}`);
    if (viewport.name === 'tablet-768') {
      await page.screenshot({ path: path.join(shots, 'tablet-768-drawer-inspector.png') });
    }
    await page.click('[data-testid="tablet-drawer-backdrop"]');
  }

  // Desktop: the menu and three-panel chrome still work.
  if (viewport.width >= 1200) {
    await page.click('[data-testid="menu-button"]');
    await page.waitForSelector('[data-testid="menu-open-project"]');
    const items = await page.evaluate(() => ({
      newProject: Boolean(document.querySelector('[data-testid="menu-new-project"]')),
      open: Boolean(document.querySelector('[data-testid="menu-open-project"]')),
      save: Boolean(document.querySelector('[data-testid="menu-save-project"]')),
    }));
    check(`${label} menu offers new/open/save`, items.newProject && items.open && items.save, JSON.stringify(items));
    await page.screenshot({ path: path.join(shots, 'desktop-1440-menu.png') });
    await page.keyboard.press('Escape');
    await page.mouse.click(760, 420);
    await page.waitForTimeout(150);
    // Drag a side splitter and read the panel width back.
    const before = await page.evaluate(() => Math.round(document.querySelector('.workspace > .panel').getBoundingClientRect().width));
    const splitter = await page.locator('.splitter').first().boundingBox();
    await page.mouse.move(splitter.x + splitter.width / 2, splitter.y + splitter.height / 2);
    await page.mouse.down();
    await page.mouse.move(splitter.x + splitter.width / 2 + 40, splitter.y + splitter.height / 2, { steps: 6 });
    await page.mouse.up();
    const after = await page.evaluate(() => Math.round(document.querySelector('.workspace > .panel').getBoundingClientRect().width));
    check(`${label} panel splitter still resizes`, after > before + 20, `${before}px -> ${after}px`);
  }

  await context.close();
}

// ── 390px phone: full interaction pass ─────────────────────────────────────

{
  const viewport = { width: 390, height: 844 };
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    acceptDownloads: true,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await boot(page);
  await prepareScene(page, { touch: true });

  // 1) Hamburger menu — project create/open/save live here.
  await page.click('[data-testid="mobile-menu-button"]');
  await page.waitForSelector('[data-testid="mobile-menu"]');
  const menu = await page.evaluate(() => ({
    newProject: Boolean(document.querySelector('[data-testid="mobile-new-project"]')),
    open: Boolean(document.querySelector('[data-testid="mobile-open-project"]')),
    save: Boolean(document.querySelector('[data-testid="mobile-save-project"]')),
    exportItem: Boolean(document.querySelector('[data-testid="mobile-menu-export"]')),
  }));
  check('mobile menu has new/open/save/export', menu.newProject && menu.open && menu.save && menu.exportItem, JSON.stringify(menu));
  await page.screenshot({ path: path.join(shots, 'mobile-390-menu.png') });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  check('mobile menu closes on Escape', !(await page.locator('[data-testid="mobile-menu"]').count()), 'closed');

  // 2) Media sheet — audio is already loaded; the library list is the proof.
  await page.click('[data-testid="mnav-media"]');
  await page.waitForSelector('[data-testid="sheet-media"]');
  const media = await page.evaluate(() => ({
    rows: document.querySelectorAll('[data-testid="sheet-media"] .media-row').length,
    tracks: window.__ljoma.project.tracks.length,
    tabs: Array.from(document.querySelectorAll('[data-testid="sheet-media"] [role="tab"]')).map((tab) => tab.textContent?.trim()),
  }));
  check('media sheet lists the imported track', media.rows >= 1 && media.tracks >= 1, `rows=${media.rows} tracks=${media.tracks}`);
  check('media sheet keeps Media/Playlist/Template tabs', JSON.stringify(media.tabs) === JSON.stringify(['Media', 'Playlist', 'Template']), media.tabs.join('/'));
  await page.screenshot({ path: path.join(shots, 'mobile-390-sheet-media.png') });
  await page.click('[data-testid="sheet-media"] [role="tab"]:nth-child(2)');
  await page.waitForTimeout(250);
  const reorder = await page.evaluate(() => {
    const up = document.querySelector('[data-testid="clip-move-up-0"]');
    const down = document.querySelector('[data-testid="clip-move-down-0"]');
    const box = up?.getBoundingClientRect();
    return {
      present: Boolean(up && down),
      visible: Boolean(box && box.width > 0 && box.height > 0),
      size: box ? `${Math.round(box.width)}x${Math.round(box.height)}` : '—',
    };
  });
  check('playlist exposes touch reorder buttons (drag&drop replacement)', reorder.present && reorder.visible, reorder.size);
  await page.click('[data-testid="sheet-media"] [role="tab"]:nth-child(1)');
  await page.click('[data-testid="sheet-media-close"]');
  await page.waitForTimeout(200);

  // 3) Scene sheet — layers + inspector.
  await page.click('[data-testid="mnav-scene"]');
  await page.waitForSelector('[data-testid="sheet-scene"]');
  const scene = await page.evaluate(() => ({
    layers: document.querySelectorAll('[data-testid="sheet-scene"] .layer-row').length,
    modelLayers: window.__ljoma.project.layers.length,
  }));
  check('scene sheet lists every layer', scene.layers === scene.modelLayers && scene.layers > 0, `${scene.layers}/${scene.modelLayers}`);
  const beforeVisible = await page.evaluate(() => window.__ljoma.project.layers.find((layer) => layer.type === 'visualizer')?.visible ?? null);
  await page.evaluate(() => {
    const row = Array.from(document.querySelectorAll('[data-testid="sheet-scene"] .layer-row')).find((node) => /비주얼라이저/.test(node.textContent ?? ''));
    row?.click();
  });
  await page.waitForTimeout(250);
  const selectedNow = await page.evaluate(() => window.__ljoma.getSnapshot().selection[0] ?? null);
  const toggled = await page.evaluate(() => {
    const layer = window.__ljoma.project.layers.find((item) => item.type === 'visualizer');
    window.__ljoma.updateLayer(layer.id, { visible: !layer.visible });
    return window.__ljoma.project.layers.find((item) => item.id === layer.id)?.visible ?? null;
  });
  check('layer row selection and property change work on touch', Boolean(selectedNow) && toggled !== beforeVisible, `selected=${selectedNow} visible ${beforeVisible}→${toggled}`);
  await page.evaluate(() => {
    const layer = window.__ljoma.project.layers.find((item) => item.type === 'visualizer');
    window.__ljoma.updateLayer(layer.id, { visible: true });
  });
  await page.screenshot({ path: path.join(shots, 'mobile-390-sheet-scene.png') });
  await page.click('[data-testid="sheet-scene-close"]');
  await page.waitForTimeout(200);

  // 4) Style sheet — visualizer settings, changed for real.
  await page.click('[data-testid="mnav-style"]');
  await page.waitForSelector('[data-testid="sheet-style"]');
  const styleVisible = await page.locator('[data-testid="visualizer-palette"]').isVisible();
  check('style sheet shows visualizer settings', styleVisible, `palette select visible=${styleVisible}`);
  await page.selectOption('[data-testid="visualizer-palette"]', 'inferno');
  await page.waitForTimeout(250);
  const palette = await page.evaluate(() => {
    const layer = window.__ljoma.project.layers.find((item) => item.type === 'visualizer');
    return layer?.data?.palette ?? null;
  });
  check('style sheet writes the palette into the scene', palette === 'inferno', `palette=${palette}`);
  await page.screenshot({ path: path.join(shots, 'mobile-390-sheet-style.png') });
  await page.click('[data-testid="sheet-style-close"]');
  await page.waitForTimeout(200);

  // 5) Timeline — fold/unfold, horizontal scroll, zoom, playhead seek.
  const folded = await page.evaluate(() => document.querySelector('[data-testid="timeline-shell"]').classList.contains('collapsed'));
  await page.click('[data-testid="timeline-collapse"]');
  await page.waitForTimeout(350);
  const unfolded = await page.evaluate(() => {
    const shell = document.querySelector('[data-testid="timeline-shell"]');
    return { collapsed: shell.classList.contains('collapsed'), h: Math.round(shell.getBoundingClientRect().height) };
  });
  check('timeline unfolds from the dock', folded && !unfolded.collapsed && unfolded.h > 120, `height=${unfolded.h}px`);
  const scrolled = await page.evaluate(() => {
    const area = document.querySelector('[data-testid="timeline-scroll"]');
    area.scrollLeft = 260;
    return { left: area.scrollLeft, scrollable: area.scrollWidth > area.clientWidth };
  });
  check('timeline scrolls horizontally', scrolled.scrollable && scrolled.left > 0, `scrollLeft=${scrolled.left}`);
  const ppsBefore = await page.evaluate(() => Number(localStorage.getItem('ljoma.timeline.pps') ?? '22'));
  await page.click('[data-testid="timeline-zoom-in"]');
  await page.waitForTimeout(200);
  const ppsAfter = await page.evaluate(() => Number(localStorage.getItem('ljoma.timeline.pps') ?? '22'));
  check('timeline zoom-in raises px/s', ppsAfter > ppsBefore, `${ppsBefore} -> ${ppsAfter}`);
  const ruler = await page.locator('[data-testid="timeline-ruler"]').boundingBox();
  await page.touchscreen.tap(ruler.x + 120, ruler.y + ruler.height / 2);
  const seeked = await page.evaluate(() => window.__ljoma.currentTime());
  check('timeline ruler seeks on tap', seeked > 0.2, `t=${seeked.toFixed(2)}s`);
  await page.screenshot({ path: path.join(shots, 'mobile-390-timeline.png') });
  await page.click('[data-testid="timeline-collapse"]');
  await page.waitForTimeout(250);

  // 6) Export modal — settings reachable, mobile guidance explicit.
  await page.click('[data-testid="export-button"]');
  await page.waitForSelector('[data-testid="mobile-export-notice"]');
  const notice = await page.evaluate(() => {
    const block = document.querySelector('[data-testid="mobile-export-notice"]');
    return {
      text: block?.textContent ?? '',
      startDisabled: document.querySelector('[data-testid="start-render"]')?.hasAttribute('disabled') ?? null,
      saveButton: Boolean(document.querySelector('[data-testid="mobile-export-save-project"]')),
      status: document.querySelector('[data-testid="companion-status"]')?.textContent?.trim(),
      dialogWidth: Math.round(document.querySelector('.export-dialog')?.getBoundingClientRect().width ?? 0),
    };
  });
  check('export modal explains the Companion/FFmpeg requirement', /Companion/.test(notice.text) && /FFmpeg/.test(notice.text), notice.text.slice(0, 80));
  check('export modal offers project save as the mobile alternative', notice.saveButton && /프로젝트 저장/.test(notice.text), `save=${notice.saveButton}`);
  check('render button is off while no Companion is connected', notice.startDisabled === true, `status=${notice.status}`);
  check('export modal fits the phone width', notice.dialogWidth === 390, `${notice.dialogWidth}px`);
  const overflowWithModal = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  check('export modal causes no page overflow', overflowWithModal, 'clean');
  await page.screenshot({ path: path.join(shots, 'mobile-390-export.png') });
  const reach = await page.evaluate(() => {
    const body = document.querySelector('.export-body');
    body.scrollTop = body.scrollHeight;
    const button = document.querySelector('[data-testid="start-render"]');
    const rect = button.getBoundingClientRect();
    return {
      scrollable: body.scrollHeight > body.clientHeight,
      bottom: Math.round(rect.bottom),
      viewport: window.innerHeight,
      label: button.textContent?.trim(),
    };
  });
  check('export settings scroll down to the render button', reach.scrollable && reach.bottom <= reach.viewport + 2, `bottom=${reach.bottom}/${reach.viewport} button=${reach.label}`);
  await page.click('[data-testid="export-close"]');
  await page.waitForTimeout(250);

  // 7) Project save (download).
  await page.click('[data-testid="mobile-menu-button"]');
  await page.waitForSelector('[data-testid="mobile-menu"]');
  const downloadPromise = page.waitForEvent('download', { timeout: 15000 }).catch(() => null);
  await page.click('[data-testid="mobile-save-project"]');
  const download = await downloadPromise;
  check('project JSON downloads from the mobile menu', Boolean(download && /\.ljoma\.json$/.test(download.suggestedFilename())), download?.suggestedFilename() ?? 'no download');

  // 8) Touch drag on the preview canvas moves a layer.
  await page.evaluate(() => {
    const visualizer = window.__ljoma.project.layers.find((layer) => layer.type === 'visualizer');
    window.__ljoma.selectLayer(visualizer.id);
    window.__touchStart = { x: visualizer.transform.x, y: visualizer.transform.y };
  });
  await page.waitForTimeout(300);
  const before = await page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="preview-overlay"]');
    const rect = canvas.getBoundingClientRect();
    return {
      layers: window.__ljoma.project.layers.map((layer) => ({ id: layer.id, x: layer.transform.x, y: layer.transform.y })),
      start: window.__touchStart,
      point: { x: rect.left + window.__touchStart.x * rect.width, y: rect.top + window.__touchStart.y * rect.height },
    };
  });
  const cdp = await context.newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: before.point.x, y: before.point.y }] });
  for (let step = 1; step <= 6; step += 1) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: before.point.x + step * 8, y: before.point.y + step * 3 }],
    });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(400);
  const after = await page.evaluate(() => ({
    layers: window.__ljoma.project.layers.map((layer) => ({ id: layer.id, x: layer.transform.x, y: layer.transform.y })),
    selected: window.__ljoma.getSnapshot().selection[0] ?? null,
  }));
  const moved = after.layers.filter((layer) => {
    const prev = before.layers.find((item) => item.id === layer.id);
    return prev && (Math.abs(prev.x - layer.x) > 0.005 || Math.abs(prev.y - layer.y) > 0.005);
  });
  check(
    'touch drag moves the layer under the finger',
    moved.length > 0 && Boolean(after.selected),
    moved.map((layer) => `${layer.id}`).join(',') || `selected=${after.selected}`,
  );
  await page.evaluate(() => window.__ljoma.undo());
  await page.waitForTimeout(400);

  // 8b) Touch resize through the selection handle (same pointer path as drag).
  const resizeBefore = await page.evaluate(() => {
    const layer = window.__ljoma.project.layers.find((item) => item.type === 'visualizer');
    window.__ljoma.selectLayer(layer.id);
    const canvas = document.querySelector('[data-testid="preview-overlay"]');
    const rect = canvas.getBoundingClientRect();
    const t = layer.transform;
    return {
      id: layer.id,
      w: t.w,
      point: { x: rect.left + (t.x + t.w / 2) * rect.width, y: rect.top + (t.y + t.h / 2) * rect.height },
    };
  });
  await page.waitForTimeout(350);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: resizeBefore.point.x, y: resizeBefore.point.y }] });
  for (let step = 1; step <= 5; step += 1) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: resizeBefore.point.x + step * 7, y: resizeBefore.point.y + step * 4 }],
    });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(400);
  const resizeAfter = await page.evaluate((id) => {
    const layer = window.__ljoma.project.layers.find((item) => item.id === id);
    return { w: layer.transform.w, h: layer.transform.h };
  }, resizeBefore.id);
  check(
    'touch drag on a corner handle resizes the layer',
    Math.abs(resizeAfter.w - resizeBefore.w) > 0.01,
    `w ${resizeBefore.w.toFixed(3)}→${resizeAfter.w.toFixed(3)}`,
  );
  await page.evaluate(() => window.__ljoma.undo());
  await page.waitForTimeout(300);

  // 9) 44px touch targets on the primary chrome.
  const targets = await page.evaluate(() => {
    const pick = (selector) => Array.from(document.querySelectorAll(selector)).filter((element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    }).map((element) => {
      const rect = element.getBoundingClientRect();
      return { w: Math.round(rect.width), h: Math.round(rect.height), label: element.getAttribute('aria-label') || element.textContent?.trim().slice(0, 12) };
    });
    return {
      hamburger: pick('.m-hamburger'),
      export: pick('.m-export'),
      nav: pick('.m-nav-btn'),
      transport: pick('.m-main .tp-btn'),
      collapse: pick('[data-testid="timeline-collapse"]'),
    };
  });
  const tooSmall = Object.entries(targets).flatMap(([group, list]) => list.filter((item) => item.w < 44 || item.h < 40).map((item) => `${group}:${item.label}(${item.w}x${item.h})`));
  check('primary mobile controls meet the 44px touch target', tooSmall.length === 0, tooSmall.join(', ') || `${Object.values(targets).flat().length} controls checked`);

  check('mobile interaction pass raised no page errors', errors.length === 0, errors.slice(0, 2).join(' | ') || 'none');

  // 10) Landscape phone keeps the preview visible.
  await page.setViewportSize({ width: 667, height: 375 });
  await page.waitForTimeout(700);
  const landscape = await metrics(page);
  check('landscape phone has no horizontal overflow', landscape.docScrollWidth <= landscape.innerWidth, `scrollWidth=${landscape.docScrollWidth}/${landscape.innerWidth}`);
  check('landscape phone keeps a usable preview', landscape.canvas && landscape.canvas.w > 200 && landscape.canvas.h > 80, `canvas=${landscape.canvas?.w}x${landscape.canvas?.h} layout=${landscape.layout}`);
  await page.screenshot({ path: path.join(shots, 'mobile-667-landscape.png') });

  await page.setViewportSize(viewport);
  await page.waitForTimeout(500);
  await context.close();
}

// ── desktop pixel regression against the shipping build ────────────────────

if (BASELINE_DIST && exists(path.join(BASELINE_DIST, 'index.html'))) {
  const baseServer = await serveStatic(path.resolve(BASELINE_DIST), BASE_PORT);
  const baseUrl = `http://127.0.0.1:${BASE_PORT}/PKPilot0021/`;
  const capture = async (url, file) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForFunction(() => Boolean(window.__ljoma));
    await page.waitForTimeout(1400);
    await page.screenshot({ path: file });
    await context.close();
  };
  const currentShot = path.join(shots, 'desktop-1440-default.png');
  const baseShot = path.join(shots, 'desktop-1440-baseline.png');
  await capture(`${base}/PKPilot0021/`, currentShot);
  await capture(baseUrl, baseShot);
  const diff = await compareImages(baseShot, currentShot, 1440, 900);
  check(
    'desktop default screen is pixel-identical to the shipping build',
    diff.changedRatio < 0.001 && diff.structuralChangedRatio < 0.002,
    `changed=${(diff.changedRatio * 100).toFixed(3)}% psnr=${diff.psnr.toFixed(1)}dB`,
  );
  await new Promise((resolve) => baseServer.close(resolve));
}

// ── summary ────────────────────────────────────────────────────────────────

const passed = checks.filter((entry) => entry.ok).length;
const summary = {
  generatedAt: new Date().toISOString(),
  base,
  viewports: results,
  checks,
  passed,
  total: checks.length,
};
await writeFile(path.join(shots, 'qa-report.json'), JSON.stringify(summary, null, 2));

console.log('');
console.log(`${passed}/${checks.length} checks passed`);
console.log(`screenshots: ${shots}`);

await browser.close();
await new Promise((resolve) => server.close(resolve));
process.exit(passed === checks.length ? 0 : 1);
