#!/usr/bin/env node
/**
 * WO-10 — LJÓMA UI/UX final correction QA.
 *
 * Serves the built Studio, drives it with Chromium at every viewport the work
 * order names (320 / 375 / 390 / 430 portrait + landscape, 1440 desktop in both
 * themes), exercises the sample library, the quick start and the theme toggle,
 * measures the things the work order states as numbers, and writes the
 * screenshots + a machine-readable report to /workspace/downloads/ljoma-uiux-final-qa.
 *
 *   node tools/qa-uiux-final.mjs
 *   QA_OUT=/tmp/qa QA_ONLY=390 node tools/qa-uiux-final.mjs
 */

import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { ensureDir, exists, serveStatic } from './qa-lib.mjs';

const CHROME =
  process.env.CHROME_PATH ?? '/workspace/.cache/ms-playwright/chromium_headless_shell-1254/chrome-headless-shell-linux64/chrome-headless-shell';
const ROOT = process.cwd();
const PORT = Number(process.env.QA_PORT ?? 4190);
const OUT = process.env.QA_OUT ?? '/workspace/downloads/ljoma-uiux-final-qa';

const checks = [];
function check(name, ok, detail, extra) {
  const entry = { name, ok: Boolean(ok), detail: detail === undefined ? undefined : String(detail), ...(extra ?? {}) };
  checks.push(entry);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `  — ${detail}` : ''}`);
  return ok;
}

if (!exists(path.join(ROOT, 'dist', 'index.html'))) throw new Error('dist/ not found — run `npm run build` first.');
const shots = await ensureDir(OUT);

const server = await serveStatic(path.join(ROOT, 'dist'), PORT);
const base = `http://127.0.0.1:${PORT}/`;
const browser = await chromium.launch({
  executablePath: CHROME,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
});

const VIEWPORTS = [
  { id: '320', width: 320, height: 568 },
  { id: '375', width: 375, height: 812 },
  { id: '390', width: 390, height: 844 },
  { id: '430', width: 430, height: 932 },
].filter((viewport) => (process.env.QA_ONLY ? viewport.id === process.env.QA_ONLY : true));

async function newPage({ width, height, theme = 'dark', mobile = true }) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: mobile ? 2 : 1,
    isMobile: mobile,
    hasTouch: mobile,
  });
  await context.addInitScript(([mode]) => {
    try {
      if (!localStorage.getItem('ljoma.qa.seeded')) {
        localStorage.setItem('ljoma.theme', mode);
        localStorage.setItem('ljoma.qa.seeded', '1');
      }
    } catch {
      /* private mode */
    }
  }, [theme]);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
  return { context, page, errors };
}

async function openPanel(page, id = 'media') {
  const state = await page.evaluate(() => document.querySelector('.m-context')?.getAttribute('data-panel'));
  if (state !== id) {
    await page.getByTestId(`mnav-${id}`).click();
    await page.waitForTimeout(300);
  }
}

const measure = (page) =>
  page.evaluate(() => {
    const rect = (selector) => {
      const el = document.querySelector(selector);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom, top: r.top, left: r.left };
    };
    const transport = document.querySelector('.transport.compact');
    let rowSpread = null;
    if (transport) {
      const centers = [...transport.children]
        .map((child) => child.getBoundingClientRect())
        .filter((r) => r.width > 0 && r.height > 0)
        .map((r) => r.y + r.height / 2);
      rowSpread = centers.length ? Math.max(...centers) - Math.min(...centers) : 0;
    }
    const touchTargets = [...document.querySelectorAll('.m-topbar button, .transport.compact button, .m-nav-btn, .m-main .stage-toolbar button, .m-main .stage-toolbar select')]
      .map((button) => {
        const r = button.getBoundingClientRect();
        return { w: Math.round(r.width), h: Math.round(r.height), label: button.getAttribute('aria-label') ?? button.textContent?.trim().slice(0, 12) };
      })
      .filter((target) => target.w > 0 && target.h > 0);
    const scroller = document.scrollingElement;
    const drawer = document.querySelector('.m-context');
    const canvasRect = rect('.canvas-wrap');
    const bodyRect = rect('.stage-body');
    return {
      viewport: { w: window.innerWidth, h: window.innerHeight },
      doc: { scrollWidth: scroller.scrollWidth, scrollHeight: scroller.scrollHeight, clientWidth: scroller.clientWidth, clientHeight: scroller.clientHeight },
      body: { scrollWidth: document.body.scrollWidth, scrollHeight: document.body.scrollHeight },
      header: rect('.m-topbar'),
      nav: rect('.m-nav'),
      stage: rect('.stage'),
      stageBody: rect('.stage-body'),
      canvas: rect('.canvas-wrap'),
      transport: rect('.transport.compact'),
      transportRowSpread: rowSpread,
      panel: rect('.m-context'),
      panelScroll: drawer ? { scrollHeight: drawer.scrollHeight, clientHeight: drawer.clientHeight } : null,
      timelineScroll: (() => {
        const el = document.querySelector('.timeline-scroll');
        return el ? { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, scrollLeft: el.scrollLeft } : null;
      })(),
      theme: document.documentElement.dataset.theme,
      themeToggle: rect('[data-testid="theme-toggle"]'),
      touchTargets,
      layout: document.querySelector('.app')?.getAttribute('data-layout'),
      previewRatio: canvasRect && bodyRect && bodyRect.w ? canvasRect.w / bodyRect.w : null,
      canvasAspect: canvasRect && canvasRect.h ? canvasRect.w / canvasRect.h : null,
      overflow: [...document.querySelectorAll('body *')]
        .filter((el) => el.scrollWidth - el.clientWidth > 2 && getComputedStyle(el).overflowX === 'visible')
        .slice(0, 6)
        .map((el) => `${el.tagName}.${el.className}`.slice(0, 60)),
    };
  });

/** Pixel signature of the preview canvas, to prove the FFT actually moves it. */
const canvasSignature = (page) =>
  page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="preview-canvas"]');
    if (!canvas) return null;
    const ctx = canvas.getContext('2d');
    const data = ctx.getImageData(0, Math.floor(canvas.height * 0.55), canvas.width, Math.floor(canvas.height * 0.4)).data;
    let sum = 0;
    let lit = 0;
    for (let i = 0; i < data.length; i += 16) {
      const v = data[i] + data[i + 1] + data[i + 2];
      sum += v;
      if (v > 210) lit += 1;
    }
    return { sum, lit, samples: Math.floor(data.length / 16) };
  });

// ── phone viewports ────────────────────────────────────────────────────────

for (const viewport of VIEWPORTS) {
  for (const orientation of ['portrait', 'landscape']) {
    const size = orientation === 'portrait' ? viewport : { id: viewport.id, width: viewport.height, height: viewport.width };
    const { context, page, errors } = await newPage({ width: size.width, height: size.height, mobile: true });
    const tag = `${viewport.id}-${orientation}`;

    const before = await measure(page);
    await page.screenshot({ path: `${shots}/mobile-${tag}-empty.png` });

    check(`[${tag}] page scroll is 0 (x)`, before.doc.scrollWidth <= size.width + 1, `${before.doc.scrollWidth} / ${size.width}`);
    check(`[${tag}] page scroll is 0 (y)`, before.doc.scrollHeight <= size.height + 1, `${before.doc.scrollHeight} / ${size.height}`);
    check(`[${tag}] header fully on screen`, before.header && before.header.top >= -0.5 && before.header.bottom <= size.height + 0.5, before.header ? `top ${before.header.top.toFixed(1)}, bottom ${before.header.bottom.toFixed(1)}` : 'missing');
    check(
      `[${tag}] bottom nav fully on screen`,
      before.nav && before.nav.bottom <= size.height + 0.5 && before.nav.bottom >= size.height - 1.5,
      before.nav ? `bottom ${before.nav.bottom.toFixed(1)}` : 'missing',
    );
    check(`[${tag}] theme toggle is in the header`, Boolean(before.themeToggle && before.themeToggle.bottom <= (before.header?.bottom ?? 0) + 0.5), before.themeToggle ? `${Math.round(before.themeToggle.w)}×${Math.round(before.themeToggle.h)}` : 'missing');
    // Portrait: the 16:9 frame must use ≥95% of the width it is given.
    // Landscape: height is the limiting edge, so the frame must use ≥95% of the
    // dimension that actually constrains it (width or height).
    const fill = before.canvas && before.stageBody
      ? Math.max(before.canvas.w / before.stageBody.w, before.canvas.h / before.stageBody.h)
      : null;
    check(
      `[${tag}] preview fills ≥95% of its limiting edge`,
      fill !== null && fill >= 0.95,
      fill === null ? 'no canvas' : `${(fill * 100).toFixed(1)}% (w ${(before.canvas.w / before.stageBody.w * 100).toFixed(1)}% / h ${(before.canvas.h / before.stageBody.h * 100).toFixed(1)}%)`,
    );
    check(
      `[${tag}] preview keeps 16:9`,
      before.canvasAspect !== null && Math.abs(before.canvasAspect - 16 / 9) < 0.01,
      before.canvasAspect === null ? 'no canvas' : before.canvasAspect.toFixed(3),
    );
    check(
      `[${tag}] playback is one row`,
      before.transport !== null && before.transportRowSpread !== null && before.transportRowSpread < 8 && before.transport.h < 62,
      before.transport ? `height ${before.transport.h.toFixed(1)}px, spread ${before.transportRowSpread?.toFixed(1)}px` : 'missing',
    );
    const smallTargets = (before.touchTargets ?? []).filter((target) => Math.min(target.w, target.h) < 40);
    check(`[${tag}] touch targets ≥ 40px`, smallTargets.length === 0, smallTargets.length ? JSON.stringify(smallTargets.slice(0, 4)) : `${(before.touchTargets ?? []).length} controls`);

    // Fullscreen, direct manipulation and rotation (WO-04).
    await page.getByTestId('preview-fullscreen').click();
    await page.waitForTimeout(500);
    const fullscreen = await page.evaluate(() => document.fullscreenElement?.className ?? null);
    check(`[${tag}] fullscreen enters the preview`, typeof fullscreen === 'string' && fullscreen.includes('stage'), fullscreen ?? 'null');
    await page.evaluate(() => document.exitFullscreen().catch(() => undefined));
    await page.waitForTimeout(400);

    // Sample audio: lazy load + real playback + FFT reaction.
    await openPanel(page, 'media');
    const audioRows = await page.locator('[data-testid^="sample-audio-"]').count();
    check(`[${tag}] sample audio library shows 3 tracks`, audioRows === 3, `${audioRows} rows`);
    await page.getByTestId('sample-audio-dynamic').click();
    await page.waitForTimeout(3500);
    const afterAudio = await page.evaluate(() => {
      const c = window.__ljoma;
      const s = c.getSnapshot();
      return { tracks: s.project.tracks.length, title: s.project.tracks[0]?.title, duration: c.timeline().total, missing: s.project.tracks[0]?.missing };
    });
    check(`[${tag}] sample audio loads into the playlist`, afterAudio.tracks === 1 && afterAudio.duration > 20, JSON.stringify(afterAudio));

    await page.getByTestId('transport-play').click();
    await page.waitForTimeout(900);
    const sigA = await canvasSignature(page);
    await page.waitForTimeout(700);
    const sigB = await canvasSignature(page);
    const time = await page.evaluate(() => window.__ljoma.currentTime());
    check(`[${tag}] playback advances`, time > 0.3, `${time.toFixed(2)}s`);
    check(
      `[${tag}] visualizer reacts to the FFT`,
      sigA && sigB && (sigA.sum !== sigB.sum || sigA.lit !== sigB.lit) && sigB.lit > 0,
      sigA && sigB ? `Δsum ${sigB.sum - sigA.sum}, lit ${sigA.lit}→${sigB.lit}` : 'no canvas',
    );
    await page.screenshot({ path: `${shots}/mobile-${tag}-playing.png` });

    if (orientation === 'portrait') {
      const dragBox = await page.locator('[data-testid="preview-overlay"]').boundingBox();
      if (dragBox) {
        const before = await page.evaluate(() => {
          const layer = window.__ljoma.getSnapshot().project.layers.find((item) => item.type === 'visualizer');
          return { x: layer.transform.x, y: layer.transform.y };
        });
        const px = dragBox.x + dragBox.width * 0.5;
        const py = dragBox.y + dragBox.height * 0.76;
        await page.mouse.move(px, py);
        await page.mouse.down();
        await page.mouse.move(px + 24, py + 12, { steps: 8 });
        await page.mouse.up();
        await page.waitForTimeout(250);
        const after = await page.evaluate(() => {
          const layer = window.__ljoma.getSnapshot().project.layers.find((item) => item.type === 'visualizer');
          return { x: layer.transform.x, y: layer.transform.y };
        });
        check(
          `[${tag}] dragging on the canvas moves the selected layer`,
          Math.abs(after.x - before.x) > 0.005 || Math.abs(after.y - before.y) > 0.005,
          `${before.x.toFixed(3)},${before.y.toFixed(3)} → ${after.x.toFixed(3)},${after.y.toFixed(3)}`,
        );
        await page.evaluate(() => window.__ljoma.undo());
        await page.waitForTimeout(200);
      }

      await page.setViewportSize({ width: size.height, height: size.width });
      await page.waitForTimeout(700);
      const rotated = await measure(page);
      check(
        `[${tag}] rotation re-fits the preview`,
        rotated.canvasAspect !== null && Math.abs(rotated.canvasAspect - 16 / 9) < 0.02,
        rotated.canvasAspect === null ? 'no canvas' : rotated.canvasAspect.toFixed(3),
      );
      check(
        `[${tag}] rotation keeps the page scroll-less`,
        rotated.doc.scrollWidth <= size.height + 1 && rotated.doc.scrollHeight <= size.width + 1,
        `${rotated.doc.scrollWidth}×${rotated.doc.scrollHeight}`,
      );
      await page.setViewportSize({ width: size.width, height: size.height });
      await page.waitForTimeout(700);
      const restored = await measure(page);
      check(
        `[${tag}] rotation back restores the fit`,
        restored.previewRatio !== null && Math.max(restored.canvas.w / restored.stageBody.w, restored.canvas.h / restored.stageBody.h) >= 0.95,
        restored.previewRatio === null ? 'no canvas' : `${(restored.previewRatio * 100).toFixed(1)}%`,
      );
    }


    // Sample background → layer + relative path.
    await page.getByTestId('sample-bg-sunset-coast').click();
    await page.waitForTimeout(1200);
    const bg = await page.evaluate(() => {
      const layer = window.__ljoma.getSnapshot().project.layers.find((item) => item.type === 'background-image');
      return { url: layer?.data.imageUrl, fit: layer?.data.fit };
    });
    check(`[${tag}] sample background applies`, Boolean(bg.url && bg.url.includes('samples/backgrounds/sunset-coast.jpg')), JSON.stringify(bg));
    await page.screenshot({ path: `${shots}/mobile-${tag}-sample-bg.png` });

    // Context panel tabs: one panel at a time, timeline folds/unfolds.
    await page.getByTestId('mnav-timeline').click();
    await page.waitForTimeout(400);
    const tl = await page.evaluate(() => ({
      panels: document.querySelectorAll('.m-context-body > *').length,
      timelineVisible: Boolean(document.querySelector('.m-context-body .timeline-shell')),
      scroll: (() => {
        const el = document.querySelector('.timeline-scroll');
        return el ? { sw: el.scrollWidth, cw: el.clientWidth } : null;
      })(),
    }));
    check(`[${tag}] timeline tab shows only the timeline`, tl.panels === 1 && tl.timelineVisible, JSON.stringify(tl));
    await page.screenshot({ path: `${shots}/mobile-${tag}-timeline.png` });
    await page.getByTestId('timeline-collapse').click();
    await page.waitForTimeout(400);
    const expandedState = await page.evaluate(() => {
      const shell = document.querySelector('.m-context-body .timeline-shell');
      const scroll = document.querySelector('.timeline-scroll');
      return {
        height: shell ? shell.getBoundingClientRect().height : 0,
        scroll: scroll ? { sw: scroll.scrollWidth, cw: scroll.clientWidth, x: scroll.scrollLeft } : null,
        pageX: document.scrollingElement.scrollWidth,
      };
    });
    check(`[${tag}] timeline expands`, expandedState.height > 120, `${expandedState.height.toFixed(0)}px`);
    check(
      `[${tag}] timeline scrolls horizontally inside itself`,
      expandedState.scroll ? expandedState.scroll.sw > expandedState.scroll.cw : false,
      expandedState.scroll ? `${expandedState.scroll.sw} / ${expandedState.scroll.cw}` : 'missing',
    );
    check(`[${tag}] timeline scroll does not move the page`, expandedState.pageX <= size.width + 1, `${expandedState.pageX}`);
    await page.screenshot({ path: `${shots}/mobile-${tag}-timeline-expanded.png` });

    // No page scroll after the panel work, either.
    const after = await measure(page);
    check(`[${tag}] still no page scroll after interaction`, after.doc.scrollWidth <= size.width + 1 && after.doc.scrollHeight <= size.height + 1, `${after.doc.scrollWidth}×${after.doc.scrollHeight}`);

    // Theme toggle: switches, persists across a reload, and leaves the canvas alone.
    const sigBefore = await canvasSignature(page);
    await page.getByTestId('theme-toggle').click();
    await page.waitForTimeout(350);
    const light = await page.evaluate(() => ({ theme: document.documentElement.dataset.theme, stored: localStorage.getItem('ljoma.theme'), bg: getComputedStyle(document.body).backgroundColor }));
    check(`[${tag}] theme toggle switches to light`, light.theme === 'light' && light.stored === 'light', JSON.stringify(light));
    const sigAfter = await canvasSignature(page);
    check(
      `[${tag}] theme does not tint the preview canvas`,
      sigBefore && sigAfter && Math.abs(sigBefore.sum - sigAfter.sum) < sigBefore.sum * 0.05,
      sigBefore && sigAfter ? `${sigBefore.sum} → ${sigAfter.sum}` : 'no canvas',
    );
    await page.screenshot({ path: `${shots}/mobile-${tag}-light.png` });
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(600);
    const persisted = await page.evaluate(() => document.documentElement.dataset.theme);
    check(`[${tag}] theme survives a reload`, persisted === 'light', persisted);

    check(`[${tag}] no console errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
    await context.close();
  }
}

// ── quick start (Try Sample Project) ───────────────────────────────────────

{
  const { context, page, errors } = await newPage({ width: 390, height: 844, mobile: true });
  await page.getByTestId('sample-project-start').click();
  await page.waitForTimeout(4500);
  const state = await page.evaluate(() => {
    const s = window.__ljoma.getSnapshot();
    return {
      name: s.project.name,
      aspect: s.project.aspect,
      fps: s.project.fps,
      tracks: s.project.tracks.length,
      layers: s.project.layers.map((layer) => `${layer.type}:${layer.visible ? 'on' : 'off'}`),
      bg: s.project.layers.find((layer) => layer.type === 'background-image')?.data.imageUrl,
      visualizer: s.project.layers.find((layer) => layer.type === 'visualizer')?.data,
      total: window.__ljoma.timeline().total,
    };
  });
  check('[quickstart] one press builds the sample project', state.tracks === 1 && state.total > 20, JSON.stringify({ tracks: state.tracks, total: state.total }));
  check('[quickstart] 16:9 / 30fps', state.aspect === '16:9' && state.fps === 30, `${state.aspect} ${state.fps}`);
  check('[quickstart] lyrics and album art start hidden', state.layers.includes('lyrics:off') && state.layers.includes('album-artwork:off'), state.layers.join(','));
  check('[quickstart] sample background is applied', Boolean(state.bg && state.bg.includes('samples/backgrounds/')), state.bg);
  check('[quickstart] Visualizer V2 geometry is set', state.visualizer?.geometry === 'linear', state.visualizer?.geometry);
  await page.screenshot({ path: `${shots}/quickstart-390-sample-project.png` });

  // A second start (from the project menu, which is always reachable) must ask
  // before replacing the work that is already open.
  await page.getByTestId('mobile-menu-button').click();
  await page.waitForTimeout(400);
  await page.getByTestId('sample-project-menu').click();
  await page.waitForTimeout(300);
  const confirmShown = (await page.getByTestId('sample-project-confirm').count()) > 0;
  check('[quickstart] existing work is protected by a confirm strip', confirmShown, confirmShown ? 'confirm shown' : 'no confirm');
  if (confirmShown) await page.getByTestId('sample-project-cancel').click();
  await page.screenshot({ path: `${shots}/quickstart-390-confirm.png` });
  check('[quickstart] no console errors', errors.length === 0, errors.slice(0, 2).join(' | '));
  await context.close();
}

// ── desktop, both themes ───────────────────────────────────────────────────

for (const theme of ['dark', 'light']) {
  const { context, page, errors } = await newPage({ width: 1440, height: 900, mobile: false, theme });
  await page.screenshot({ path: `${shots}/desktop-1440-${theme}-empty.png` });
  await page.getByTestId('sample-project-start').first().click();
  await page.waitForTimeout(4500);
  await page.getByTestId('transport-play').click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${shots}/desktop-1440-${theme}.png` });

  const metrics = await page.evaluate(() => {
    const rect = (selector) => {
      const el = document.querySelector(selector);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height), bottom: Math.round(r.bottom) };
    };
    const logger = [...document.querySelectorAll('.toast')];
    return {
      theme: document.documentElement.dataset.theme,
      doc: { w: document.scrollingElement.scrollWidth, h: document.scrollingElement.scrollHeight },
      topbar: rect('.topbar'),
      transport: rect('.transport'),
      timeline: rect('.timeline-shell'),
      exportDialogOpen: Boolean(document.querySelector('.export-dialog')),
      toasts: logger.length,
      toastsRect: rect('.toasts'),
      toggle: rect('[data-testid="theme-toggle"]'),
      rowAlign: (() => {
        const heads = [...document.querySelectorAll('.panel-head .btn, .timeline-head .btn')].map((b) => Math.round(b.getBoundingClientRect().top + b.getBoundingClientRect().height / 2));
        return heads.length ? Math.max(...heads) - Math.min(...heads) : 0;
      })(),
    };
  });
  check(`[desktop-${theme}] no page scroll`, metrics.doc.w <= 1440 && metrics.doc.h <= 900, `${metrics.doc.w}×${metrics.doc.h}`);
  check(`[desktop-${theme}] transport is fully on screen`, metrics.transport && metrics.transport.bottom <= 900, metrics.transport ? `bottom ${metrics.transport.bottom}` : 'missing');
  check(`[desktop-${theme}] theme toggle in the top bar`, Boolean(metrics.toggle && metrics.toggle.h > 20), JSON.stringify(metrics.toggle));
  check(`[desktop-${theme}] toasts do not cover the inspector`, !metrics.toastsRect || metrics.toastsRect.bottom < 900, metrics.toastsRect ? `bottom ${metrics.toastsRect.bottom}` : 'none');
  check(`[desktop-${theme}] no console errors`, errors.length === 0, errors.slice(0, 2).join(' | '));

  // Export dialog still opens and plans a job for the untouched render pipeline.
  await page.getByTestId('export-button').click();
  await page.waitForTimeout(600);
  const dialog = await page.evaluate(() => {
    const el = document.querySelector('.export-dialog');
    return { open: Boolean(el), text: el ? el.textContent.slice(0, 400) : null, start: Boolean(document.querySelector('[data-testid="start-render"]')) };
  });
  check(`[desktop-${theme}] export dialog opens`, dialog.open, dialog.open ? 'ok' : 'missing');
  await page.screenshot({ path: `${shots}/desktop-1440-${theme}-export.png` });
  await context.close();
}

await browser.close();
server.close();

const passed = checks.filter((entry) => entry.ok).length;
const failed = checks.length - passed;
await writeFile(`${OUT}/qa-report.json`, JSON.stringify({ generatedAt: new Date().toISOString(), passed, failed, checks }, null, 2));
const lines = [
  '# LJÓMA UI/UX Final Correction — QA report',
  '',
  `Generated: ${new Date().toISOString()}`,
  '',
  `**${passed} passed / ${failed} failed** (${checks.length} checks)`,
  '',
  '| Check | Result | Detail |',
  '| --- | --- | --- |',
  ...checks.map((entry) => `| ${entry.name} | ${entry.ok ? 'PASS' : 'FAIL'} | ${(entry.detail ?? '').replace(/\|/g, '\\|')} |`),
  '',
];
await writeFile(`${OUT}/qa-report.md`, lines.join('\n'));
console.log(`\n${passed} passed, ${failed} failed — report: ${OUT}/qa-report.md`);
process.exit(failed ? 1 : 0);
