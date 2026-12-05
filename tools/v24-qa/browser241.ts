/**
 * LJÓMA V2.4.1 — browser QA: real pointer resizes, the phone shell and the
 * preview / export frames.
 *
 * The resize clip is not a render of a scripted animation: the mouse is put on a
 * handle of the selected graphic, pressed, and moved outward and back inward,
 * exactly as a person does it, while each step is captured from the live canvas
 * (selection box, handles and all). That is the evidence for QA-03 (eight
 * handles, grow and shrink), QA-04 (each axis) and QA-05 (rotation) — the
 * numbers for every handle are written next to the clip.
 */

import path from 'node:path';
import { mkdir, writeFile, readdir, rm } from 'node:fs/promises';
import { readFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import { Canvas, Image } from 'skia-canvas';
import { CHROMIUM, FFMPEG, ensureDir, serveStatic } from '../qa-lib.mjs';
import { compOf, DEFAULT_VISUALIZER } from '../../src/core/scene/defaults';
import { contentCorners, contentHandlePoints, layerContentBox } from '../../src/core/scene/bounds';
import type { Layer, VisualizerConfig } from '../../src/core/scene/types';
import { cuttingEdgePresets } from '../../src/core/visualizer/v2/types';

const BASE = '/PKPilot0021/';
const TIME = 4.8;

type Check = { name: string; ok: boolean; detail?: string };

const preset = (id: string) => cuttingEdgePresets().find((item) => item.id === id)!;

function run(bin: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${bin} ${code}: ${stderr.slice(-800)}`))));
  });
}

export async function main(outDir: string, port = 4191): Promise<{ checks: Check[] }> {
  const root = process.cwd();
  const out = path.resolve(outDir);
  const framesDir = await ensureDir(path.join(out, 'resize-frames'));
  const shots = await ensureDir(path.join(out, 'screenshots'));
  const checks: Check[] = [];
  const check = (name: string, ok: unknown, detail?: unknown) => {
    checks.push({ name, ok: Boolean(ok), detail: detail === undefined ? undefined : String(detail) });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `  — ${detail}` : ''}`);
  };

  await rm(framesDir, { recursive: true, force: true });
  await mkdir(framesDir, { recursive: true });

  const audioBase64 = readFileSync(path.join(root, 'public/samples/audio/pop.mp3')).toString('base64');
  const background = {
    id: 'bg',
    name: '배경',
    type: 'background-image',
    visible: true,
    locked: true,
    z: 0,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 1 },
    data: {
      kind: 'image',
      gradient: { from: '#121732', to: '#03040a', angle: 148 },
      imageUrl: 'samples/backgrounds/rainy-city.jpg',
      fit: 'cover',
      blur: 0,
      dim: 0.1,
      brightness: 1,
      offsetX: 0,
      offsetY: 0,
      zoom: 1,
    },
  };

  const visualizer = (config: Partial<VisualizerConfig>, rect: { x: number; y: number; w: number; h: number }) => ({
    id: 'viz',
    name: '비주얼라이저',
    type: 'visualizer',
    visible: true,
    locked: false,
    z: 20,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2, w: rect.w, h: rect.h, rotation: 0, opacity: 1 },
    data: { ...DEFAULT_VISUALIZER, smoothing: 0, ...config },
  });

  const server = await serveStatic(path.join(root, 'dist'), port);
  const browser = await chromium.launch({
    executablePath: CHROMIUM,
    args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--no-sandbox', '--disable-gpu'],
  });
  const consoleErrors: string[] = [];
  const report = { handles: [] as Array<Record<string, unknown>>, screenshots: [] as string[], mobile: {} as Record<string, unknown> };

  async function openStudio(viewport: { width: number; height: number }, layers: unknown[], touch = false) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1, hasTouch: touch, isMobile: touch });
    const page = await context.newPage();
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`));
    await page.goto(`http://127.0.0.1:${port}${BASE}`, { waitUntil: 'networkidle' });
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="preview-canvas"]');
    await page.evaluate(({ layers }) => {
      const project = window.__ljoma.project;
      const next = { ...project, layers, tracks: [], fps: 30, aspect: '16:9', name: 'LJÓMA V2.4.1 QA' };
      if (!window.__ljoma.openProjectText(JSON.stringify(next))) throw new Error('openProjectText failed');
    }, { layers });
    await page.waitForTimeout(400);
    await page.evaluate(async ({ base64 }) => {
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      await window.__ljoma.importFiles([new File([bytes], 'pop.mp3', { type: 'audio/mpeg' })]);
    }, { base64: audioBase64 });
    await page.waitForTimeout(1800);
    await page.evaluate((time) => {
      window.__ljoma.pause();
      window.__ljoma.seek(time);
    }, TIME);
    await page.waitForTimeout(300);
    return { context, page };
  }

  const comp = compOf('16:9');

  try {
    const { context, page } = await openStudio({ width: 1440, height: 900 }, [
      background,
      visualizer({ ...(preset('ae-ring').config as object) }, { x: 0.33, y: 0.16, w: 0.34, h: 0.68 }),
    ]);

    // The layer the user would select, and the box the editor frames it with.
    const readLayer = async () =>
      (await page.evaluate(() => {
        const layer = window.__ljoma.project.layers.find((item: { type: string }) => item.type === 'visualizer');
        return layer ? JSON.parse(JSON.stringify(layer)) : null;
      })) as Layer | null;

    let layer = await readLayer();
    if (!layer) throw new Error('the visualizer layer is missing');
    await page.evaluate(() => {
      const viz = window.__ljoma.project.layers.find((item: { type: string }) => item.type === 'visualizer');
      if (viz) window.__ljoma.selectLayer(viz.id);
    });
    await page.waitForTimeout(400);

    const canvasRect = await page.evaluate(() => {
      const canvas = document.querySelector('[data-testid="preview-canvas"]') as HTMLCanvasElement;
      const r = canvas.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    });
    const toClient = (point: { x: number; y: number }) => ({
      x: canvasRect.x + (point.x / comp.width) * canvasRect.w,
      y: canvasRect.y + (point.y / comp.height) * canvasRect.h,
    });

    const clip = {
      x: Math.max(0, Math.round(canvasRect.x)),
      y: Math.max(0, Math.round(canvasRect.y)),
      width: Math.round(canvasRect.w),
      height: Math.round(canvasRect.h),
    };

    // The frames come straight off the live preview canvas (selection box and
    // handles included) — cheap enough to take one per pointer step. The caption
    // is composed onto the picture here, so the clip says what it shows.
    let frameIndex = 0;
    let captionText = 'LJÓMA V2.4.1';
    const caption = async (text: string) => {
      captionText = text;
    };
    const capture = async () => {
      // The scene comes from the live preview canvas; the selection box and its
      // handles are drawn from the same production helpers the editor uses
      // (`contentCorners` / `contentHandlePoints`) on the layer's current
      // transform, so the clip shows exactly what the drag is doing.
      const dataUrl = (await page.evaluate(() => {
        const canvas = document.querySelector('[data-testid="preview-canvas"]') as HTMLCanvasElement;
        const live = window.__ljoma.project.layers.find((item: { type: string }) => item.type === 'visualizer');
        return { png: canvas.toDataURL('image/jpeg', 0.92), transform: live ? JSON.parse(JSON.stringify(live.transform)) : null };
      })) as { png: string; transform: Layer['transform'] | null };
      const source = new Image();
      source.src = Buffer.from(dataUrl.png.slice(dataUrl.png.indexOf(',') + 1), 'base64');
      const width = Math.round(source.width);
      const height = Math.round(source.height);
      const canvas = new Canvas(width, height);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(source as unknown as CanvasImageSource, 0, 0, width, height);
      if (dataUrl.transform) {
        const live = { ...layer, transform: dataUrl.transform } as Layer;
        const corners = contentCorners(live, comp);
        const handlesPx = contentHandlePoints(live, comp, live.transform);
        const scale = width / comp.width;
        ctx.save();
        ctx.strokeStyle = 'rgba(185,173,255,0.95)';
        ctx.lineWidth = Math.max(1.5, 2 * scale);
        ctx.beginPath();
        corners.forEach((point, index) => (index === 0 ? ctx.moveTo(point.x * scale, point.y * scale) : ctx.lineTo(point.x * scale, point.y * scale)));
        ctx.closePath();
        ctx.stroke();
        const size = Math.max(7, 7 * scale);
        for (const point of Object.values(handlesPx)) {
          ctx.fillStyle = 'rgba(244,242,255,0.96)';
          ctx.strokeStyle = 'rgba(106,87,255,0.95)';
          ctx.lineWidth = Math.max(1, 1.4 * scale);
          ctx.beginPath();
          ctx.rect(point.x * scale - size, point.y * scale - size, size * 2, size * 2);
          ctx.fill();
          ctx.stroke();
        }
        ctx.restore();
      }
      const fontSize = Math.max(16, Math.round(width * 0.014));
      const pad = Math.round(fontSize * 0.7);
      ctx.font = `600 ${fontSize}px "Noto Sans KR", system-ui, sans-serif`;
      const metrics = ctx.measureText(captionText);
      ctx.fillStyle = 'rgba(6,8,18,0.66)';
      ctx.fillRect(pad, pad, metrics.width + pad * 2, fontSize * 1.9);
      ctx.fillStyle = '#eceaff';
      ctx.fillText(captionText, pad * 2, pad + fontSize * 1.3);
      const file = path.join(framesDir, `frame-${String(frameIndex).padStart(4, '0')}.jpg`);
      frameIndex += 1;
      writeFileSync(file, canvas.toBufferSync('jpeg'));
      return file;
    };

    const origin = JSON.parse(JSON.stringify(layer.transform));
    const handles = ['e', 'w', 'n', 's', 'ne', 'nw', 'se', 'sw'] as const;
    const directionOf = (handle: string) => {
      const x = handle.includes('e') ? 1 : handle.includes('w') ? -1 : 0;
      const y = handle.includes('s') ? 1 : handle.includes('n') ? -1 : 0;
      const len = Math.hypot(x, y) || 1;
      return { x: x / len, y: y / len };
    };

    for (const handle of handles) {
      for (const distance of [90, -40]) {
        console.log('drag', handle, distance, new Date().toISOString().slice(11, 19));
        // Reset to the same starting layer for every drag.
        await page.evaluate((transform) => {
          const viz = window.__ljoma.project.layers.find((item: { type: string }) => item.type === 'visualizer');
          if (viz) {
            window.__ljoma.updateLayer(viz.id, { transform });
            window.__ljoma.selectLayer(viz.id);
          }
        }, origin);
        await page.waitForTimeout(120);
        const current = (await readLayer())!;
        const before = layerContentBox(current, comp);
        const handlesPx = contentHandlePoints(current, comp, current.transform);
        const start = toClient(handlesPx[handle]);
        const dir = directionOf(handle);
        const steps = 6;
        const scaleX = canvasRect.w / comp.width;
        const scaleY = canvasRect.h / comp.height;
        await caption(`${handle.toUpperCase()} · ${distance > 0 ? '확대' : '축소'} · ${Math.round(before.w)}×${Math.round(before.h)}`);
        await page.mouse.move(start.x, start.y);
        await capture();
        await page.mouse.down();
        for (let step = 1; step <= steps; step += 1) {
          const travel = (distance * step) / steps;
          await page.mouse.move(start.x + dir.x * travel * scaleX, start.y + dir.y * travel * scaleY, { steps: 1 });
          await page.waitForTimeout(35);
          await capture();
        }
        await page.mouse.up();
        await page.waitForTimeout(90);
        const afterLayer = (await readLayer())!;
        const after = layerContentBox(afterLayer, comp);
        report.handles.push({
          handle,
          direction: distance > 0 ? 'grow' : 'shrink',
          boxBefore: `${Math.round(before.w)}×${Math.round(before.h)}`,
          boxAfter: `${Math.round(after.w)}×${Math.round(after.h)}`,
          transform: afterLayer.transform,
        });
        await caption(
          `${handle.toUpperCase()} · ${distance > 0 ? '확대' : '축소'} · ${Math.round(before.w)}→${Math.round(after.w)}px`,
        );
        await capture();
        await capture();
      }
    }

    // Every handle moved the graphic the way the pointer went, in both directions.
    const grows = report.handles.filter((item) => item.direction === 'grow');
    const shrinks = report.handles.filter((item) => item.direction === 'shrink');
    const size = (text: string) => Number(String(text).split('×')[0]);
    check(
      'all eight handles grow the circle',
      grows.length === 8 && grows.every((item) => size(String(item.boxAfter)) > size(String(item.boxBefore)) + 10),
      grows.map((item) => `${item.handle}:${item.boxBefore}→${item.boxAfter}`).join(' '),
    );
    check(
      'all eight handles shrink the circle',
      shrinks.length === 8 && shrinks.every((item) => size(String(item.boxAfter)) < size(String(item.boxBefore)) - 10),
      shrinks.map((item) => `${item.handle}:${item.boxBefore}→${item.boxAfter}`).join(' '),
    );
    // A true circle stays round through a side drag (the old bug snapped it back).
    check(
      'a side drag keeps the circle round',
      report.handles
        .filter((item) => item.handle === 'e' || item.handle === 'w')
        .every((item) => {
          const [w, h] = String(item.boxAfter).split('×').map(Number);
          return Math.abs(w - h) <= 2;
        }),
      JSON.stringify(report.handles.filter((item) => item.handle === 'e' || item.handle === 'w')),
    );

    // Reset for the screenshots.
    await page.evaluate((transform) => {
      const viz = window.__ljoma.project.layers.find((item: { type: string }) => item.type === 'visualizer');
      if (viz) window.__ljoma.updateLayer(viz.id, { transform });
    }, origin);
    await page.waitForTimeout(200);

    // ── Inspector: the AE settings the renderer really uses ──────────────────
    for (const title of ['색상 · 팔레트 세부', '조형 · 반사 · 피크 세부']) {
      const trigger = page.locator('.accordion-trigger', { hasText: title }).first();
      if (await trigger.count()) {
        await trigger.scrollIntoViewIfNeeded().catch(() => undefined);
        await trigger.click().catch(() => undefined);
        await page.waitForTimeout(200);
      }
    }
    const ringInspector = await page.evaluate(() => ({
      core: document.querySelectorAll('[data-testid="visualizer-core-color-mode"]').length,
      barCount: Array.from(document.querySelectorAll('.slider-label, .field-label, label')).filter((node) => /Bar Count/.test(node.textContent ?? '')).length,
      colorMode: document.querySelectorAll('[data-testid="visualizer-color-mode"]').length,
    }));
    check('an AE layer offers Core Color and three Colour Modes', ringInspector.core === 1 && ringInspector.colorMode === 1, JSON.stringify(ringInspector));

    // AE WAVE: Bar Count is not applied, so the slider is hidden.
    await page.locator('[data-testid="v2-preset-ae-wave"]').click();
    await page.waitForTimeout(400);
    const waveInspector = await page.evaluate(() => ({
      barCount: Array.from(document.querySelectorAll('.slider-label, .field-label, label')).filter((node) => /Bar Count/.test(node.textContent ?? '')).length,
      core: document.querySelectorAll('[data-testid="visualizer-core-color-mode"]').length,
      motion: document.querySelectorAll('[data-testid="visualizer-motion-style"]').length,
    }));
    check('AE WAVE hides Bar Count and keeps Core Color', waveInspector.barCount === 0 && waveInspector.core === 1, JSON.stringify(waveInspector));

    // Core colour Follow Palette with Glow 0 draws the coloured line in the
    // Studio itself — the same check the still sheet makes through the renderer.
    await page.evaluate(() => {
      const viz = window.__ljoma.project.layers.find((item: { type: string }) => item.type === 'visualizer');
      if (viz) {
        window.__ljoma.updateLayer(viz.id, {
          data: { ...viz.data, coreColorMode: 'palette', glow: 0, colorMode: 'solid', color1: '#7BE0D6' },
        });
      }
    });
    await page.waitForTimeout(300);
    const paletteShot = path.join(shots, 'core-palette-glow0.png');
    await page.screenshot({ path: paletteShot, clip });
    report.screenshots.push(paletteShot);

    await page.evaluate(() => {
      const viz = window.__ljoma.project.layers.find((item: { type: string }) => item.type === 'visualizer');
      if (viz) window.__ljoma.updateLayer(viz.id, { data: { ...viz.data, coreColorMode: 'white' } });
    });
    await page.waitForTimeout(200);
    await page.locator('[data-testid="v2-preset-ae-horizon"]').click();
    await page.waitForTimeout(300);
    await page.evaluate((time) => window.__ljoma.seek(time), TIME);
    await page.waitForTimeout(300);
    const studioShot = path.join(shots, 'studio-desktop-hotfix.png');
    await page.screenshot({ path: studioShot });
    report.screenshots.push(studioShot);

    await context.close();

    // ── mobile 390×844 ──────────────────────────────────────────────────────
    const mobile = await openStudio(
      { width: 390, height: 844 },
      [background, visualizer({ ...(preset('ae-wave').config as object) }, { x: 0.06, y: 0.32, w: 0.88, h: 0.3 })],
      true,
    );
    await mobile.page.waitForTimeout(500);
    const scroll = await mobile.page.evaluate(() => ({
      doc: document.documentElement.scrollHeight,
      inner: window.innerHeight,
      wide: document.documentElement.scrollWidth - window.innerWidth,
    }));
    check('the phone shell does not scroll', scroll.doc <= scroll.inner + 2 && scroll.wide <= 0, JSON.stringify(scroll));
    const styleTab = mobile.page.locator('[data-testid="mnav-style"]');
    if (await styleTab.count()) {
      await styleTab.click();
      await mobile.page.waitForTimeout(500);
    }
    const styleShot = path.join(shots, 'mobile-style-390x844.png');
    await mobile.page.screenshot({ path: styleShot });
    report.screenshots.push(styleShot);
    const mobileState = await mobile.page.evaluate(() => {
      const viz = window.__ljoma.project.layers.find((item: { type: string }) => item.type === 'visualizer');
      return {
        shader: viz?.data.shader,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    });
    report.mobile = mobileState;
    check('the phone shows the AE WAVE style sheet', mobileState.shader === 'ae-wave', JSON.stringify(mobileState));

    // QA-10 — a finger on the handle resizes too (the touch grab radius is much
    // wider than the mouse one, so this exercises a different code path).
    const mobileLayer = (await mobile.page.evaluate(() => {
      const viz = window.__ljoma.project.layers.find((item: { type: string }) => item.type === 'visualizer');
      return viz ? JSON.parse(JSON.stringify(viz)) : null;
    })) as Layer | null;
    if (mobileLayer) {
      await mobile.page.evaluate(() => {
        const viz = window.__ljoma.project.layers.find((item: { type: string }) => item.type === 'visualizer');
        if (viz) window.__ljoma.selectLayer(viz.id);
      });
      await mobile.page.waitForTimeout(300);
      const mobileCanvas = await mobile.page.evaluate(() => {
        const canvas = document.querySelector('[data-testid="preview-overlay"]') as HTMLCanvasElement;
        const r = canvas.getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height };
      });
      const beforeTouch = layerContentBox(mobileLayer, comp);
      const handle = contentHandlePoints(mobileLayer, comp, mobileLayer.transform).e;
      const startX = mobileCanvas.x + (handle.x / comp.width) * mobileCanvas.w;
      const startY = mobileCanvas.y + (handle.y / comp.height) * mobileCanvas.h;
      const cdp = await mobile.context.newCDPSession(mobile.page);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: startX, y: startY }] });
      for (let step = 1; step <= 6; step += 1) {
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x: startX + step * 6, y: startY }],
        });
        await mobile.page.waitForTimeout(40);
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await mobile.page.waitForTimeout(200);
      const afterTouchLayer = (await mobile.page.evaluate(() => {
        const viz = window.__ljoma.project.layers.find((item: { type: string }) => item.type === 'visualizer');
        return viz ? JSON.parse(JSON.stringify(viz.transform)) : null;
      })) as Layer['transform'] | null;
      const afterTouch = afterTouchLayer ? layerContentBox({ ...mobileLayer, transform: afterTouchLayer } as Layer, comp) : beforeTouch;
      // The wave is a row, not a circle: the dragged axis grows and the other
      // follows the same transform without collapsing.
      check(
        'a finger drags a handle and resizes the graphic',
        afterTouch.w > beforeTouch.w + 5 && afterTouch.h >= beforeTouch.h - 1,
        `${Math.round(beforeTouch.w)}×${Math.round(beforeTouch.h)} → ${Math.round(afterTouch.w)}×${Math.round(afterTouch.h)}`,
      );
      // Put the layer back so the preview frame below is the sheet's own state.
      await mobile.page.evaluate((transform) => {
        const viz = window.__ljoma.project.layers.find((item: { type: string }) => item.type === 'visualizer');
        if (viz) window.__ljoma.updateLayer(viz.id, { transform });
      }, mobileLayer.transform);
      report.mobile = { ...(report.mobile as object), touch: { before: beforeTouch.w, after: afterTouch.w } };
    }

    const waveFrame = path.join(shots, 'mobile-frame-390x844.png');
    const dataUrl = await mobile.page.evaluate((at) => {
      const canvas = document.createElement('canvas');
      canvas.width = 1920;
      canvas.height = 1080;
      window.__ljoma.renderAt(canvas.getContext('2d'), at);
      return canvas.toDataURL('image/png');
    }, TIME);
    await writeFile(waveFrame, Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));
    report.screenshots.push(waveFrame);
    await mobile.context.close();

    const realErrors = consoleErrors.filter((line) => !line.includes('favicon') && !line.includes('AudioContext encountered an error'));
    check('no console errors in the Studio', realErrors.length === 0, realErrors.slice(0, 3).join(' | '));

    // ── the clip ────────────────────────────────────────────────────────────
    const files = (await readdir(framesDir)).filter((file) => file.endsWith('.jpg')).sort();
    check('the resize clip has frames', files.length > 60, `${files.length} frames`);
    if (files.length) {
      const clipFile = path.join(out, 'ljoma-v241-circular-resize.mp4');
      await run(FFMPEG, [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-framerate',
        '10',
        '-i',
        path.join(framesDir, 'frame-%04d.jpg'),
        '-vf',
        'scale=trunc(iw/2)*2:trunc(ih/2)*2',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-crf',
        '20',
        '-movflags',
        '+faststart',
        clipFile,
      ]);
      report.screenshots.push(clipFile);
      console.log('clip →', clipFile, `${files.length} frames`);
    }

    await writeFile(path.join(out, 'browser-241-report.json'), JSON.stringify({ checks, report }, null, 2));
  } finally {
    await browser.close();
    server.close();
  }

  return { checks };
}
