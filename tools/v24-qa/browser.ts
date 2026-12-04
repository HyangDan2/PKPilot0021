/**
 * LJÓMA V2.4 — browser QA (desktop + mobile).
 *
 * Drives the shipped `dist/` build in Chromium: opens a project with the QA
 * picture, imports the bundled track through the app's own importer, clicks the
 * AE presets in the Inspector and captures what the Studio draws. The mobile
 * context is the phone shell at 390×844, where the whole point is that nothing
 * scrolls.
 */

import path from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { CHROMIUM, ensureDir, serveStatic } from '../qa-lib.mjs';
import { cuttingEdgePresets } from '../../src/core/visualizer/v2/types';
import { DEFAULT_VISUALIZER } from '../../src/core/scene/defaults';

const BASE = '/PKPilot0021/';
const TIME = 6.1;

export async function main(outDir: string, port = 4189): Promise<{ checks: Array<{ name: string; ok: boolean; detail?: string }> }> {
  const root = process.cwd();
  const out = path.resolve(outDir, 'browser');
  const shots = await ensureDir(path.join(out, 'screenshots'));
  const frames = await ensureDir(path.join(out, 'frames'));
  const checks: Array<{ name: string; ok: boolean; detail?: string }> = [];
  const check = (name: string, ok: unknown, detail?: unknown) => {
    checks.push({ name, ok: Boolean(ok), detail: detail === undefined ? undefined : String(detail) });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `  — ${detail}` : ''}`);
  };

  const audioPath = path.join(root, 'public/samples/audio/pop.mp3');
  const audioBase64 = (await readFile(audioPath)).toString('base64');
  const photoPath = path.join(root, 'public/samples/backgrounds/rainy-city.jpg');
  const photoBase64 = (await readFile(photoPath)).toString('base64');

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
      dim: 0,
      brightness: 1,
      offsetX: 0,
      offsetY: 0,
      zoom: 1,
    },
  }; 

  const visualizer = (config: Record<string, unknown>, rect: { x: number; y: number; w: number; h: number }) => ({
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

  const title = {
    id: 'title',
    name: '타이틀',
    type: 'text',
    visible: true,
    locked: false,
    z: 30,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: { x: 0.5, y: 0.9, w: 0.8, h: 0.08, rotation: 0, opacity: 0.95 },
    data: {
      content: 'AE SPECTRUM · LJÓMA V2.4',
      family: 'Georgia, "Noto Serif KR", serif',
      size: 34,
      weight: 500,
      align: 'center',
      color: 'rgba(238,242,255,0.92)',
      letterSpacing: 3,
      lineHeight: 1.2,
      shadow: false,
      outline: false,
      outlineColor: 'rgba(0,0,0,0.7)',
      box: false,
      boxColor: '#05060d',
      boxOpacity: 0.4,
      boxPadding: 14,
      boxRadius: 12,
      uppercase: true,
    },
  };

  const server = await serveStatic(path.join(root, 'dist'), port);
  const browser = await chromium.launch({
    executablePath: CHROMIUM,
    args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--no-sandbox', '--disable-gpu'],
  });
  const consoleErrors: string[] = [];

  async function openStudio(viewport: { width: number; height: number }, projectLayers: unknown[]) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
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
      const next = { ...project, layers, tracks: [], fps: 30, aspect: '16:9', name: 'LJÓMA V2.4 QA' };
      if (!window.__ljoma.openProjectText(JSON.stringify(next))) throw new Error('openProjectText failed');
    }, { layers: projectLayers });
    await page.waitForTimeout(400);
    await page.evaluate(async ({ base64 }) => {
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      await window.__ljoma.importFiles([new File([bytes], 'pop.mp3', { type: 'audio/mpeg' })]);
    }, { base64: audioBase64 });
    await page.waitForTimeout(1800);
    await page.evaluate((time) => window.__ljoma.seek(time), TIME);
    await page.waitForTimeout(300);
    return { context, page };
  }

  async function captureCanvas(page: any, file: string, time = TIME) {
    const dataUrl = await page.evaluate(
      ({ width, height, at }) => {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        window.__ljoma.pause();
        window.__ljoma.seek(at);
        window.__ljoma.renderAt(ctx, at);
        return canvas.toDataURL('image/png');
      },
      { width: 1920, height: 1080, at: time },
    );
    await writeFile(file, Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));
  }

  try {
    // ── desktop: one frame per AE preset through the Inspector ──────────────
    const preset0 = cuttingEdgePresets()[0];
    const { context, page } = await openStudio({ width: 1440, height: 900 }, [
      background,
      visualizer(preset0.config as never, { x: 0.06, y: 0.34, w: 0.88, h: 0.36 }),
      title,
    ]);

    const imported = await page.evaluate(() => {
      const project = window.__ljoma.project;
      const clip = project.tracks[0];
      return { tracks: project.tracks.length, duration: clip ? clip.duration : 0, hasMedia: clip ? window.__ljoma.hasMedia(clip.id) : false };
    });
    check('the Studio imported the QA track', imported.tracks === 1 && imported.duration > 30 && imported.hasMedia, `${imported.duration?.toFixed?.(1)}s`);

    await page.evaluate(() => {
      const layer = window.__ljoma.project.layers.find((item: { type: string }) => item.type === 'visualizer');
      if (layer) window.__ljoma.selectLayer(layer.id);
    });
    await page.waitForTimeout(400);

    // Open the detail accordions so the controls inside them are mounted.
    for (const title of ['색상 · 팔레트 세부', '조형 · 반사 · 피크 세부']) {
      const trigger = page.locator('.accordion-trigger', { hasText: title }).first();
      if (await trigger.count()) {
        await trigger.scrollIntoViewIfNeeded().catch(() => undefined);
        await trigger.click().catch(() => undefined);
        await page.waitForTimeout(200);
      }
    }
    // An AE layer hides the geometric-only controls; a V2.1 preset brings them back.
    const aeInspector = await page.evaluate(() => ({
      geometry: document.querySelectorAll('[data-testid="visualizer-geometry"]').length,
      renderStyle: document.querySelectorAll('[data-testid="visualizer-render-style"]').length,
      spectrumMap: document.querySelectorAll('[data-testid="visualizer-spectrum-map"]').length,
      motion: document.querySelectorAll('[data-testid="visualizer-motion-style"]').length,
      colorMode: document.querySelectorAll('[data-testid="visualizer-color-mode"]').length,
    }));
    check(
      'the AE Inspector shows only the settings the AE renderer uses',
      aeInspector.geometry === 0 && aeInspector.renderStyle === 0 && aeInspector.spectrumMap === 1 && aeInspector.motion === 1 && aeInspector.colorMode === 1,
      JSON.stringify(aeInspector),
    );

    for (const preset of cuttingEdgePresets()) {
      const button = page.locator(`[data-testid="v2-preset-${preset.id}"]`);
      await button.scrollIntoViewIfNeeded().catch(() => undefined);
      await button.click();
      await page.waitForTimeout(350);
      const ring = preset.id === 'ae-ring' || preset.id === 'ae-eclipse';
      if (ring) {
        await page.evaluate(() => {
          const project = window.__ljoma.project;
          const layer = project.layers.find((item: { type: string }) => item.type === 'visualizer');
          if (layer) {
            window.__ljoma.updateLayer(layer.id, {
              transform: { ...layer.transform, x: 0.5, y: 0.5, w: 0.34, h: 0.68 },
            });
          }
        });
        await page.waitForTimeout(200);
      }
      const applied = await page.evaluate(() => {
        const layer = window.__ljoma.project.layers.find((item: { type: string }) => item.type === 'visualizer');
        return layer ? { shader: layer.data.shader, intensity: layer.data.intensity, radius: layer.data.radius } : null;
      });
      check(`preset ${preset.name} applied`, applied?.shader === preset.id, JSON.stringify(applied));
      await captureCanvas(page, path.join(frames, `${preset.id}.png`), preset.id === 'ae-ring' || preset.id === 'ae-eclipse' ? 4.8 : TIME);
      await page.evaluate((time) => window.__ljoma.seek(time), TIME);
      await page.waitForTimeout(250);
      if (ring) {
        await page.evaluate(() => {
          const project = window.__ljoma.project;
          const layer = project.layers.find((item: { type: string }) => item.type === 'visualizer');
          if (layer) window.__ljoma.updateLayer(layer.id, { transform: { ...layer.transform, x: 0.5, y: 0.52, w: 1, h: 0.34 } });
        });
        await page.waitForTimeout(150);
      }
    }

    // Back to HORIZON for the Studio screenshots, with the layer selected so the
    // selection box and handles are visible next to the graphic.
    await page.locator('[data-testid="v2-preset-ae-horizon"]').click();
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      const layer = window.__ljoma.project.layers.find((item: { type: string }) => item.type === 'visualizer');
      if (layer) window.__ljoma.selectLayer(layer.id);
    });
    await page.evaluate((time) => window.__ljoma.seek(time), TIME);
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(shots, 'studio-desktop.png') });

    // A ring selection too: the box must sit on the circle, not on a wide layer.
    await page.locator('[data-testid="v2-preset-ae-ring"]').click();
    await page.evaluate(() => {
      const layer = window.__ljoma.project.layers.find((item: { type: string }) => item.type === 'visualizer');
      if (layer) {
        window.__ljoma.updateLayer(layer.id, { transform: { ...layer.transform, x: 0.5, y: 0.5, w: 0.34, h: 0.68 } });
        window.__ljoma.selectLayer(layer.id);
      }
    });
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(shots, 'studio-desktop-ring.png') });

    // ── background replacement ──────────────────────────────────────────────
    await page.evaluate(async ({ base64 }) => {
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      await window.__ljoma.addBackgroundImage(new File([bytes], 'sakura.jpg', { type: 'image/jpeg' }));
    }, { base64: photoBase64 });
    await page.waitForTimeout(900);
    const bg = await page.evaluate(() => {
      const layer = window.__ljoma.project.layers.find((item: { type: string }) => item.type === 'background-image');
      return layer ? { kind: layer.data.kind, fit: layer.data.fit, dim: layer.data.dim, blur: layer.data.blur, locked: layer.locked, z: layer.z, w: layer.transform.w, h: layer.transform.h } : null;
    });
    check(
      'a replaced picture fills the canvas unmodified and stays locked at the bottom',
      bg?.kind === 'image' && bg.fit === 'cover' && bg.dim === 0 && bg.blur === 0 && bg.locked === true && bg.w === 1 && bg.h === 1,
      JSON.stringify(bg),
    );
    await page.evaluate((time) => window.__ljoma.seek(time), TIME);
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(shots, 'studio-desktop-background.png') });

    // ── sample project (QA-10) ──────────────────────────────────────────────
    const sample = await page.evaluate(async () => {
      const ok = await window.__ljoma.createSampleProject();
      return {
        ok,
        tracks: window.__ljoma.project.tracks.length,
        duration: window.__ljoma.timeline().clips.reduce((sum: number, clip: { end: number; start: number }) => sum + (clip.end - clip.start), 0),
        layers: window.__ljoma.project.layers.length,
      };
    });
    await page.waitForTimeout(1400);
    await page.evaluate(() => window.__ljoma.seek(4));
    await page.waitForTimeout(400);
    const sampleViz = await page.evaluate(() => {
      const layer = window.__ljoma.project.layers.find((item: { type: string }) => item.type === 'visualizer');
      return layer ? { shader: layer.data.shader, geometry: layer.data.geometry, barCount: layer.data.barCount } : null;
    });
    check(
      'the sample project opens and plays with its AE visualizer',
      sample.ok && sample.tracks === 1 && sample.duration > 10 && Boolean(sampleViz?.shader),
      JSON.stringify({ ...sample, ...sampleViz }),
    );
    await captureCanvas(page, path.join(frames, 'sample-project.png'), 4);
    await page.screenshot({ path: path.join(shots, 'studio-desktop-sample.png') });

    // ── mobile ──────────────────────────────────────────────────────────────
    await context.close();
    const mobile = await openStudio({ width: 390, height: 844 }, [
      background,
      visualizer(cuttingEdgePresets()[0].config as never, { x: 0.06, y: 0.34, w: 0.88, h: 0.36 }),
      title,
    ]);
    await mobile.page.waitForTimeout(600);
    const scroll = await mobile.page.evaluate(() => ({
      docScroll: document.documentElement.scrollHeight,
      inner: window.innerHeight,
      bodyScroll: document.body.scrollHeight,
    }));
    check('the phone shell does not scroll', scroll.docScroll <= scroll.inner + 2 && scroll.bodyScroll <= scroll.inner + 2, JSON.stringify(scroll));
    await mobile.page.screenshot({ path: path.join(shots, 'studio-mobile.png') });
    // The style sheet on a phone: the same AE controls, reachable by tap.
    const styleTab = mobile.page.locator('[data-testid="mobile-tab-style"]');
    if (await styleTab.count()) {
      await styleTab.click();
      await mobile.page.waitForTimeout(500);
      await mobile.page.screenshot({ path: path.join(shots, 'studio-mobile-style.png') });
    }
    await captureCanvas(mobile.page, path.join(frames, 'mobile-frame.png'), TIME).catch(() => undefined);
    await mobile.context.close();

    // Headless Chromium has no audio device; the WebAudio device error it logs is
    // the environment, not the Studio.
    const realErrors = consoleErrors.filter(
      (line) => !line.includes('favicon') && !line.includes('AudioContext encountered an error'),
    );
    check('no console errors in the Studio', realErrors.length === 0, realErrors.slice(0, 3).join(' | '));
  } finally {
    await browser.close();
    server.close();
  }
  return { checks };
}
