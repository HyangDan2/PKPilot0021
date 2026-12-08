/**
 * LJÓMA — Reactive Polish 02, real-UI QA (browser).
 *
 * Drives the shipped `dist/` build in Chromium at the two sizes the work order
 * names (Desktop 1440×900, Mobile 390×844): opens a project with the reactive
 * veil over a still photo, behind the CHROMA ring and under a title, then
 * photographs the Studio exactly as a person sees it, proves the Inspector
 * exposes Audio Reactive next to the six Polish 01 controls, measures the
 * preview frame rate and heap, and saves one 1920×1080 preview frame for the
 * preview↔export comparison.
 */

import path from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { Canvas, Image } from 'skia-canvas';
import { CHROMIUM, ensureDir, serveStatic } from '../qa-lib.mjs';
import { createProject, serializeProject } from '../../src/core/project/types';
import { DEFAULT_TEXT, DEFAULT_VISUALIZER, compOf, createVisualizerLayer, createVfxLayer, defaultEffects } from '../../src/core/scene/defaults';
import type { Layer, VisualizerConfig } from '../../src/core/scene/types';
import { v2PresetById } from '../../src/core/visualizer/v2/types';

const BASE = '/PKPilot0021/';
const TIME = 3.3;
const AUDIO = 'public/samples/audio/dynamic.mp3';

function photoBackground(): Layer {
  return {
    id: 'bg-photo',
    name: '배경 사진',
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
      gradient: { from: '#111528', to: '#04050c', angle: 150 },
      imageUrl: 'samples/backgrounds/aurora-sky.jpg',
      fit: 'cover',
      blur: 0,
      dim: 0.42,
      brightness: 1,
      offsetX: 0,
      offsetY: 0,
      zoom: 1,
    },
  } as Layer;
}

function title(text: string): Layer {
  return {
    id: 'layer-title',
    name: '타이틀',
    type: 'text',
    visible: true,
    locked: false,
    z: 30,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: { x: 0.5, y: 0.86, w: 0.62, h: 0.08, rotation: 0, opacity: 1 },
    data: { ...DEFAULT_TEXT, content: text, size: 36, weight: 600, align: 'center', letterSpacing: 5, uppercase: true, color: '#f4f6ff', shadow: true, box: false },
  } as Layer;
}

export function reactiveProject() {
  // The default smoothing (0.72) is kept on purpose: the preview and the export
  // still must agree with the smoothing chain in place, not only at 0.
  const config = { ...DEFAULT_VISUALIZER, ...(v2PresetById('chroma')!.config as VisualizerConfig) } as VisualizerConfig;
  const project = createProject('LJÓMA · Reactive Polish 02', '16:9');
  const base = createVisualizerLayer(compOf('16:9'));
  const viz: Layer = {
    ...base,
    id: 'viz-main',
    z: 5,
    transform: { x: 0.5, y: 0.48, w: 0.68, h: 0.56, rotation: 0, opacity: 1 },
    data: config,
  } as Layer;
  const layers: Layer[] = [photoBackground(), createVfxLayer('aurora-mist', compOf('16:9'), [], { id: 'vfx-mist', z: 4 }), viz, title('AURORA VEIL')];
  return { project: { ...project, layers, effects: defaultEffects(), fps: 30 }, config };
}

/** Paused preview at `time`, as the Studio canvas draws it. */
async function previewPng(page: import('playwright-core').Page, time: number, size = 960): Promise<string> {
  return page.evaluate(
    ({ at, w }) => {
      const full = document.createElement('canvas');
      full.width = 1920;
      full.height = 1080;
      window.__ljoma.pause();
      window.__ljoma.seek(at);
      window.__ljoma.renderAt(full.getContext('2d'), at);
      const small = document.createElement('canvas');
      small.width = w;
      small.height = Math.round((w * 1080) / 1920);
      small.getContext('2d')!.drawImage(full, 0, 0, small.width, small.height);
      return small.toDataURL('image/png');
    },
    { at: time, w: size },
  );
}

function pixels(buffer: Buffer, width: number, height: number): Uint8ClampedArray {
  const image = new Image();
  image.src = buffer;
  const canvas = new Canvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image as unknown as CanvasImageSource, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height).data;
}

export async function browserMain(outDir: string, port = 4198): Promise<void> {
  const root = process.cwd();
  const out = path.resolve(outDir);
  const shots = await ensureDir(path.join(out, 'screenshots'));
  const frames = await ensureDir(path.join(out, 'browser'));
  const { project } = reactiveProject();
  const projectText = serializeProject(project);
  await writeFile(path.join(frames, 'reactive-project.ljoma.json'), projectText);
  const audioBase64 = (await readFile(path.join(root, AUDIO))).toString('base64');

  const server = await serveStatic(path.join(root, 'dist'), port);
  const browser = await chromium.launch({
    executablePath: CHROMIUM,
    args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--no-sandbox', '--disable-gpu', '--enable-precise-memory-info'],
  });
  const checks: Array<{ name: string; ok: boolean; detail?: string }> = [];
  const check = (name: string, ok: unknown, detail?: unknown) => {
    checks.push({ name, ok: Boolean(ok), detail: detail === undefined ? undefined : String(detail) });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `  — ${detail}` : ''}`);
  };
  const evidence: Record<string, unknown> = {};

  const openStudio = async (viewport: { width: number; height: number }) => {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    page.on('pageerror', (error) => errors.push(String(error)));
    await page.goto(`http://127.0.0.1:${port}${BASE}`, { waitUntil: 'networkidle' });
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="preview-canvas"]');
    await page.evaluate((raw) => {
      if (!window.__ljoma.openProjectText(raw)) throw new Error('openProjectText failed');
    }, projectText);
    await page.waitForTimeout(300);
    const imported = await page.evaluate(async ({ base64 }) => {
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      const report = await window.__ljoma.importFiles([new File([bytes], 'dynamic.mp3', { type: 'audio/mpeg' })]);
      return report.added.length;
    }, { base64: audioBase64 });
    await page.waitForTimeout(2200);
    return { context, page, errors, imported };
  };

  const measureFps = async (page: import('playwright-core').Page, ms = 2500) => {
    const samples: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      samples.push(
        await page.evaluate(async (duration) => {
          const controller = window.__ljoma;
          controller.seek(0);
          await controller.togglePlay();
          const started = performance.now();
          let frames = 0;
          await new Promise<void>((resolve) => {
            const tick = () => {
              frames += 1;
              if (performance.now() - started >= duration) resolve();
              else requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          });
          controller.pause();
          return (frames / (performance.now() - started)) * 1000;
        }, ms),
      );
    }
    const sorted = samples.slice().sort((a, b) => a - b);
    return { best: sorted[sorted.length - 1], median: sorted[1], samples };
  };

  // ── Desktop 1440×900 ─────────────────────────────────────────────────────
  {
    const { context, page, errors, imported } = await openStudio({ width: 1440, height: 900 });
    check('desktop: project + real track imported', imported > 0, `${imported} track(s)`);
    await page.evaluate((t) => {
      window.__ljoma.pause();
      window.__ljoma.seek(t);
    }, TIME);
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(shots, 'desktop-1440x900.png') });
    const canvas = await page.$('[data-testid="preview-canvas"]');
    if (canvas) {
      const box = await canvas.boundingBox();
      if (box) {
        await page.screenshot({
          path: path.join(shots, 'desktop-canvas-1440x900.png'),
          clip: { x: Math.max(0, box.x), y: Math.max(0, box.y), width: box.width, height: box.height },
        });
      }
    }

    // Select the veil layer: the Inspector must show Audio Reactive next to the
    // six Polish 01 controls, and still nothing it does not read.
    await page.evaluate(() => window.__ljoma.selectLayer('vfx-mist'));
    await page.waitForTimeout(400);
    await page.locator('aside.inspector-panel .inspector-body').first().evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    await page.waitForTimeout(300);
    const controls = await page.evaluate(() => {
      const has = (id: string) => document.querySelectorAll(`[data-testid="${id}"]`).length;
      return {
        intensity: has('vfx-intensity'),
        speed: has('vfx-speed'),
        opacity: has('vfx-opacity'),
        scale: has('vfx-scale'),
        color: document.querySelectorAll('[data-testid="vfx-aurora-palette"] button').length,
        blend: has('vfx-blend'),
        audio: has('vfx-audio-reactive'),
        sensitivity: has('vfx-sensitivity'),
        density: has('vfx-density'),
        direction: has('vfx-direction'),
      };
    });
    check(
      'desktop: Aurora Mist Inspector offers Intensity / Speed / Opacity / Scale / Color / Blend + Audio Reactive',
      controls.intensity === 1 &&
        controls.speed === 1 &&
        controls.opacity === 1 &&
        controls.scale === 1 &&
        controls.color === 4 &&
        controls.blend === 1 &&
        controls.audio === 1,
      JSON.stringify(controls),
    );
    check(
      'desktop: Audio Reactive is on by default, and its Sensitivity slider appears with it',
      controls.sensitivity === 1,
      JSON.stringify(controls),
    );
    check(
      'desktop: controls the veil does not read stay hidden (Density / Direction / Accent Color)',
      controls.density === 0 && controls.direction === 0,
      JSON.stringify(controls),
    );
    const panel = page.locator('aside.inspector-panel').first();
    if (await panel.count()) await panel.screenshot({ path: path.join(shots, 'desktop-inspector-aurora.png') });

    // The switch itself: off → the veil stops answering the music and loses the
    // kick's flare, so the same moment is measurably darker at the top.
    const topBrightness = (png: string) => {
      const data = pixels(Buffer.from(png.slice(png.indexOf(',') + 1), 'base64'), 960, 540);
      let sum = 0;
      let count = 0;
      for (let y = 0; y < 180; y += 1) {
        for (let x = 0; x < 960; x += 1) {
          const i = (y * 960 + x) * 4;
          sum += data[i] + data[i + 1] + data[i + 2];
          count += 3;
        }
      }
      return sum / count;
    };
    const reactivePng = await previewPng(page, TIME);
    const audioReactiveState = await page.evaluate(() => {
      const project = (window.__ljoma as unknown as { project: { layers: Array<{ id: string; data?: { audioReactive?: boolean } }> } }).project;
      return project.layers.find((layer) => layer.id === 'vfx-mist')?.data?.audioReactive;
    });
    check('desktop: the veil ships with Audio Reactive on', audioReactiveState === true, String(audioReactiveState));
    await page.locator('[data-testid="vfx-audio-reactive"]').uncheck();
    await page.waitForTimeout(350);
    const staticPng = await previewPng(page, TIME);
    const reactiveTop = topBrightness(reactivePng);
    const staticTop = topBrightness(staticPng);
    check(
      'desktop: switching Audio Reactive off visibly dims the veil at the same moment',
      reactiveTop > staticTop + 1.5,
      `reactive ${reactiveTop.toFixed(1)} → static ${staticTop.toFixed(1)}`,
    );
    await page.locator('[data-testid="vfx-audio-reactive"]').check();
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(shots, 'desktop-inspector-aurora.png') });

    // Palette swatch → the layer's colour, and the frame changes with it.
    await page.locator('[data-testid="vfx-aurora-color-pale-aurora-green"]').click();
    await page.waitForTimeout(500);
    const colorState = await page.evaluate(() => {
      const project = (window.__ljoma as unknown as { project: { layers: Array<{ id: string; data?: { color?: string } }> } }).project;
      return project.layers.find((layer) => layer.id === 'vfx-mist')?.data?.color;
    });
    check('desktop: palette swatch sets the Color control', colorState === '#a9e8c4', String(colorState));
    await page.screenshot({ path: path.join(shots, 'desktop-aurora-green.png') });
    await page.evaluate(() => window.__ljoma.undo());
    await page.waitForTimeout(400);

    // Frame rate: the same scene with the veil hidden is the baseline of this
    // (software-rendered, shared) machine, so the ratio is what is reported.
    const fpsWith = await measureFps(page);
    const fpsWithout = await page.evaluate(async () => {
      window.__ljoma.updateLayer('vfx-mist', { visible: false });
      return null;
    }).then(async () => {
      const result = await measureFps(page);
      await page.evaluate(() => window.__ljoma.updateLayer('vfx-mist', { visible: true }));
      return result;
    });
    const heap = await page.evaluate(() => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0);
    evidence.desktop = { fpsWith, fpsWithout, heap, controls };
    check('desktop: preview stays interactive with the reactive veil', fpsWith.median > 8, `${fpsWith.median.toFixed(1)} fps`);
    check('desktop: the veil keeps its cost in the same band as Polish 01', fpsWithout.median / Math.max(0.1, fpsWith.median) < 3, `${(fpsWithout.median / Math.max(0.1, fpsWith.median)).toFixed(2)}×`);
    check('desktop: no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await context.close();
  }

  // ── Mobile 390×844 ───────────────────────────────────────────────────────
  {
    const { context, page, errors } = await openStudio({ width: 390, height: 844 });
    await page.evaluate((t) => {
      window.__ljoma.pause();
      window.__ljoma.seek(t);
    }, TIME);
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(shots, 'mobile-390x844.png') });
    const canvas = await page.$('[data-testid="preview-canvas"]');
    if (canvas) {
      const box = await canvas.boundingBox();
      if (box) {
        await page.screenshot({
          path: path.join(shots, 'mobile-canvas-390x844.png'),
          clip: { x: Math.max(0, box.x), y: Math.max(0, box.y), width: box.width, height: box.height },
        });
      }
    }
    // Open the mobile Scene sheet and read the VFX panel there.
    const sceneTab = page.locator('[data-testid="mnav-scene"]').first();
    if (await sceneTab.count()) {
      await sceneTab.click();
      await page.waitForTimeout(400);
    }
    await page.evaluate(() => window.__ljoma.selectLayer('vfx-mist'));
    await page.waitForTimeout(400);
    const mobileControls = await page.evaluate(() => ({
      intensity: document.querySelectorAll('[data-testid="vfx-intensity"]').length,
      audio: document.querySelectorAll('[data-testid="vfx-audio-reactive"]').length,
      density: document.querySelectorAll('[data-testid="vfx-density"]').length,
      palette: document.querySelectorAll('[data-testid="vfx-aurora-palette"] button').length,
    }));
    evidence.mobile = { mobileControls };
    check(
      'mobile: Aurora Mist keeps its controls, including Audio Reactive',
      mobileControls.intensity === 1 && mobileControls.audio === 1 && mobileControls.density === 0 && mobileControls.palette === 4,
      JSON.stringify(mobileControls),
    );
    await page.screenshot({ path: path.join(shots, 'mobile-inspector-aurora.png') });
    const fps = await measureFps(page);
    evidence.mobile.fps = fps;
    check('mobile: preview runs with the reactive veil', fps.median > 4, `${fps.median.toFixed(1)} fps`);
    check('mobile: no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await context.close();
  }

  await browser.close();
  server.close();
  writeFileSync(path.join(frames, 'checks.json'), JSON.stringify(checks, null, 2));
  writeFileSync(path.join(frames, 'metrics.json'), JSON.stringify(evidence, null, 2));
}

export async function parityMain(outDir: string, port = 4199): Promise<void> {
  const root = process.cwd();
  const out = path.resolve(outDir);
  const frames = await ensureDir(path.join(out, 'parity'));
  const projectText = await readFile(path.join(out, 'browser', 'reactive-project.ljoma.json'), 'utf8');
  const audioBase64 = (await readFile(path.join(root, AUDIO))).toString('base64');

  const server = await serveStatic(path.join(root, 'dist'), port);
  const browser = await chromium.launch({
    executablePath: CHROMIUM,
    args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--no-sandbox', '--disable-gpu'],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${port}${BASE}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="preview-canvas"]');
  await page.evaluate((raw) => {
    if (!window.__ljoma.openProjectText(raw)) throw new Error('openProjectText failed');
  }, projectText);
  await page.waitForTimeout(300);
  await page.evaluate(async ({ base64 }) => {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    await window.__ljoma.importFiles([new File([bytes], 'dynamic.mp3', { type: 'audio/mpeg' })]);
  }, { base64: audioBase64 });
  await page.waitForTimeout(2200);
  const dataUrl = await page.evaluate((at) => {
    const full = document.createElement('canvas');
    full.width = 1920;
    full.height = 1080;
    window.__ljoma.pause();
    window.__ljoma.seek(at);
    window.__ljoma.renderAt(full.getContext('2d'), at);
    return full.toDataURL('image/png');
  }, TIME);
  await writeFile(path.join(frames, 'preview.png'), Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));
  await context.close();
  await browser.close();
  server.close();

  const preview = pixels(await readFile(path.join(frames, 'preview.png')), 1920, 1080);
  const exported = pixels(await readFile(path.join(out, 'parity', 'export.png')), 1920, 1080);
  const psnr = (a: Uint8ClampedArray, b: Uint8ClampedArray, from = 0, to = 1) => {
    let sum = 0;
    let count = 0;
    const startRow = Math.floor(1080 * from);
    const endRow = Math.floor(1080 * to);
    for (let y = startRow; y < endRow; y += 1) {
      for (let x = 0; x < 1920; x += 1) {
        const i = (y * 1920 + x) * 4;
        for (let c = 0; c < 3; c += 1) {
          const d = a[i + c] - b[i + c];
          sum += d * d;
          count += 1;
        }
      }
    }
    const mse = sum / Math.max(1, count);
    return mse === 0 ? 99 : 10 * Math.log10((255 * 255) / mse);
  };
  const ssim = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
    const size = 8;
    let total = 0;
    let windows = 0;
    for (let y = 0; y + size <= 1080; y += size) {
      for (let x = 0; x + size <= 1920; x += size) {
        let sa = 0;
        let sb = 0;
        for (let dy = 0; dy < size; dy += 1) {
          for (let dx = 0; dx < size; dx += 1) {
            const i = ((y + dy) * 1920 + x + dx) * 4;
            sa += a[i] * 0.299 + a[i + 1] * 0.587 + a[i + 2] * 0.114;
            sb += b[i] * 0.299 + b[i + 1] * 0.587 + b[i + 2] * 0.114;
          }
        }
        const ma = sa / (size * size);
        const mb = sb / (size * size);
        let va = 0;
        let vb = 0;
        let cov = 0;
        for (let dy = 0; dy < size; dy += 1) {
          for (let dx = 0; dx < size; dx += 1) {
            const i = ((y + dy) * 1920 + x + dx) * 4;
            const la = a[i] * 0.299 + a[i + 1] * 0.587 + a[i + 2] * 0.114;
            const lb = b[i] * 0.299 + b[i + 1] * 0.587 + b[i + 2] * 0.114;
            va += (la - ma) * (la - ma);
            vb += (lb - mb) * (lb - mb);
            cov += (la - ma) * (lb - mb);
          }
        }
        const n = size * size;
        va /= n;
        vb /= n;
        cov /= n;
        const c1 = (0.01 * 255) ** 2;
        const c2 = (0.03 * 255) ** 2;
        total += ((2 * ma * mb + c1) * (2 * cov + c2)) / ((ma * ma + mb * mb + c1) * (va + vb + c2));
        windows += 1;
      }
    }
    return total / Math.max(1, windows);
  };
  let close = 0;
  let total = 0;
  for (let i = 0; i < preview.length; i += 4) {
    const d = Math.max(Math.abs(preview[i] - exported[i]), Math.abs(preview[i + 1] - exported[i + 1]), Math.abs(preview[i + 2] - exported[i + 2]));
    if (d <= 12) close += 1;
    total += 1;
  }
  const report = {
    time: TIME,
    preview: 'parity/preview.png',
    export: 'parity/export.png',
    psnrDb: Number(psnr(preview, exported).toFixed(2)),
    psnrGraphicDb: Number(psnr(preview, exported, 0, 0.8).toFixed(2)),
    ssim: Number(ssim(preview, exported).toFixed(4)),
    pixelsWithin12: Number((close / Math.max(1, total)).toFixed(4)),
    note:
      'full frame includes the title text (Chromium vs Skia glyph hinting); psnrGraphicDb measures the top 80% of the frame; ' +
      'ssim is the mean structural similarity over 8×8 luma windows; pixelsWithin12 is the share of pixels whose channels all agree within 12/255; ' +
      'the project keeps the default smoothing 0.72 so the comparison includes the warmed smoothing chain',
    verdict: 'pending',
  };
  report.verdict = report.ssim >= 0.98 ? 'MATCH' : report.ssim >= 0.95 ? 'CLOSE' : 'DIFFERS';
  console.log(`parity verdict: ${report.verdict}`);
  writeFileSync(path.join(out, 'parity', 'parity.json'), JSON.stringify(report, null, 2));
  console.log(`parity: ${report.psnrDb} dB · SSIM ${report.ssim} · within12 ${report.pixelsWithin12}`);
}

declare global {
  interface Window {
    __ljoma: {
      openProjectText: (raw: string) => boolean;
      saveProjectJson: () => string;
      importFiles: (files: File[]) => Promise<{ added: string[] }>;
      pause: () => void;
      seek: (time: number) => void;
      selectLayer: (id: string | null) => void;
      updateLayer: (id: string, patch: Record<string, unknown>) => void;
      togglePlay: () => Promise<void>;
      undo: () => void;
      redo: () => void;
      renderAt: (ctx: CanvasRenderingContext2D, time: number) => unknown;
      project: { layers: Array<Record<string, unknown>> };
      getSnapshot: () => { selection: string[] };
    };
  }
}
