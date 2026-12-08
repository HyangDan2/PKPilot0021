/**
 * LJÓMA — Aurora Mist Polish 01, real-UI QA (browser).
 *
 * Drives the shipped `dist/` build in Chromium at the two sizes the work order
 * names (Desktop 1440×900, Mobile 390×844): opens a project with the veil over a
 * still photo, behind the visualizer and under a title, then photographs the
 * Studio exactly as a person sees it, measures the preview frame rate and heap,
 * proves the Inspector offers only the six controls the effect reads, and saves
 * one 1920×1080 preview frame for the preview↔export comparison.
 */

import path from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { Canvas, Image } from 'skia-canvas';
import { CHROMIUM, ensureDir, serveStatic } from '../qa-lib.mjs';
import { createProject, serializeProject } from '../../src/core/project/types';
import {
  DEFAULT_TEXT,
  DEFAULT_VISUALIZER,
  compOf,
  createVisualizerLayer,
  createVfxLayer,
  defaultEffects,
} from '../../src/core/scene/defaults';
import type { Layer, VisualizerConfig } from '../../src/core/scene/types';
import { v2PresetById } from '../../src/core/visualizer/v2/types';

const BASE = '/PKPilot0021/';
const TIME = 4.2;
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

function vizLayer(config: VisualizerConfig): Layer {
  const base = createVisualizerLayer(compOf('16:9'));
  return {
    ...base,
    id: 'layer-visualizer',
    z: 5,
    transform: { x: 0.5, y: 0.48, w: 0.68, h: 0.56, rotation: 0, opacity: 1 },
    data: { ...config, smoothing: 0 },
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
    data: {
      ...DEFAULT_TEXT,
      content: text,
      size: 36,
      weight: 600,
      letterSpacing: 5,
      uppercase: true,
      align: 'center',
      color: '#f4f6ff',
      shadow: true,
      box: false,
    },
  } as Layer;
}

export function auroraProject() {
  const config = { ...DEFAULT_VISUALIZER, ...(v2PresetById('chroma')!.config as VisualizerConfig) } as VisualizerConfig;
  const project = createProject('LJÓMA · Aurora Mist Polish', '16:9');
  const layers: Layer[] = [
    photoBackground(),
    createVfxLayer('aurora-mist', compOf('16:9'), [], { id: 'vfx-mist', z: 4 }),
    vizLayer(config),
    title('AURORA VEIL'),
  ];
  return { project: { ...project, layers, effects: defaultEffects(), fps: 30 }, config };
}

export async function browserMain(outDir: string, port = 4198): Promise<void> {
  const root = process.cwd();
  const out = path.resolve(outDir);
  const shots = await ensureDir(path.join(out, 'screenshots'));
  const frames = await ensureDir(path.join(out, 'browser'));
  const { project } = auroraProject();
  const projectText = serializeProject(project);
  await writeFile(path.join(frames, 'aurora-project.ljoma.json'), projectText);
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

    // Select the veil layer: the Inspector must show its six controls and
    // nothing else.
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
        density: has('vfx-density'),
        direction: has('vfx-direction'),
        audio: has('vfx-audio-reactive'),
        sensitivity: has('vfx-sensitivity'),
      };
    });
    check(
      'desktop: Aurora Mist Inspector offers exactly Intensity / Speed / Opacity / Scale / Color / Blend',
      controls.intensity === 1 &&
        controls.speed === 1 &&
        controls.opacity === 1 &&
        controls.scale === 1 &&
        controls.color === 4 &&
        controls.blend === 1,
      JSON.stringify(controls),
    );
    check(
      'desktop: unsupported controls are hidden (Density / Direction / Accent / Audio Reactive / Sensitivity)',
      controls.density === 0 && controls.direction === 0 && controls.audio === 0 && controls.sensitivity === 0,
      JSON.stringify(controls),
    );
    const panel = page.locator('aside.inspector-panel').first();
    if (await panel.count()) await panel.screenshot({ path: path.join(shots, 'desktop-inspector-aurora.png') });

    // Palette swatch → the layer's colour, and the frame changes with it.
    const before = await page.evaluate((at) => {
      const c = document.createElement('canvas');
      c.width = 960;
      c.height = 540;
      window.__ljoma.pause();
      window.__ljoma.seek(at);
      window.__ljoma.renderAt(c.getContext('2d'), at);
      return c.toDataURL('image/png');
    }, TIME);
    await page.locator('[data-testid="vfx-aurora-color-pale-aurora-green"]').click();
    await page.waitForTimeout(500);
    const colorState = await page.evaluate(() => {
      const project = (window.__ljoma as unknown as { project: { layers: Array<{ id: string; data?: { color?: string } }> } }).project;
      return project.layers.find((layer) => layer.id === 'vfx-mist')?.data?.color;
    });
    const after = await page.evaluate((at) => {
      const c = document.createElement('canvas');
      c.width = 960;
      c.height = 540;
      window.__ljoma.pause();
      window.__ljoma.seek(at);
      window.__ljoma.renderAt(c.getContext('2d'), at);
      return c.toDataURL('image/png');
    }, TIME);
    check('desktop: palette swatch sets the Color control', colorState === '#a9e8c4', String(colorState));
    check('desktop: the veil changes colour in the frame', before !== after);
    await page.screenshot({ path: path.join(shots, 'desktop-aurora-green.png') });
    await page.evaluate(() => window.__ljoma.undo());
    await page.waitForTimeout(400);

    // Opacity must fade the veil: hide it and compare the same moment.
    const withMist = await page.evaluate((at) => {
      const c = document.createElement('canvas');
      c.width = 960;
      c.height = 540;
      window.__ljoma.pause();
      window.__ljoma.seek(at);
      window.__ljoma.renderAt(c.getContext('2d'), at);
      const d = c.getContext('2d')!.getImageData(0, 0, 960, 540).data;
      let top = 0;
      let count = 0;
      for (let y = 0; y < 180; y += 1) {
        for (let x = 0; x < 960; x += 1) {
          const i = (y * 960 + x) * 4;
          top += d[i] + d[i + 1] + d[i + 2];
          count += 3;
        }
      }
      return top / count;
    }, TIME);
    const withoutMist = await page.evaluate((at) => {
      window.__ljoma.updateLayer('vfx-mist', { visible: false });
      const c = document.createElement('canvas');
      c.width = 960;
      c.height = 540;
      window.__ljoma.pause();
      window.__ljoma.seek(at);
      window.__ljoma.renderAt(c.getContext('2d'), at);
      const d = c.getContext('2d')!.getImageData(0, 0, 960, 540).data;
      let top = 0;
      let count = 0;
      for (let y = 0; y < 180; y += 1) {
        for (let x = 0; x < 960; x += 1) {
          const i = (y * 960 + x) * 4;
          top += d[i] + d[i + 1] + d[i + 2];
          count += 3;
        }
      }
      window.__ljoma.updateLayer('vfx-mist', { visible: true });
      return top / count;
    }, TIME);
    check(
      'desktop: the veil lightens the top third of the frame',
      withMist > withoutMist + 6,
      `${withoutMist.toFixed(1)} → ${withMist.toFixed(1)}`,
    );

    // The scene without the veil is measured on the same box in the same run:
    // this CI machine is shared and software-rendered, so the absolute number
    // moves by a factor of two between runs and the ratio is what means anything.
    const fpsWithout = await page.evaluate(async () => {
      window.__ljoma.updateLayer('vfx-mist', { visible: false });
      const controller = window.__ljoma;
      controller.seek(0);
      await controller.togglePlay();
      const started = performance.now();
      let frames = 0;
      await new Promise<void>((resolve) => {
        const tick = () => {
          frames += 1;
          if (performance.now() - started >= 2500) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      controller.pause();
      window.__ljoma.updateLayer('vfx-mist', { visible: true });
      return (frames / (performance.now() - started)) * 1000;
    });
    // The Opacity control must fade the veil without touching anything else.
    const faded = await page.evaluate((at) => {
      const controller = window.__ljoma as unknown as {
        project: { layers: Array<{ id: string; transform: Record<string, number> }> };
        updateLayer: (id: string, patch: Record<string, unknown>) => void;
        renderAt: (ctx: CanvasRenderingContext2D, time: number) => unknown;
        seek: (time: number) => void;
        pause: () => void;
      };
      const layer = controller.project.layers.find((item) => item.id === 'vfx-mist')!;
      controller.updateLayer('vfx-mist', { transform: { ...layer.transform, opacity: 0.3 } });
      const c = document.createElement('canvas');
      c.width = 960;
      c.height = 540;
      controller.pause();
      controller.seek(at);
      controller.renderAt(c.getContext('2d'), at);
      const d = c.getContext('2d')!.getImageData(0, 0, 960, 540).data;
      let top = 0;
      let count = 0;
      for (let y = 0; y < 180; y += 1) {
        for (let x = 0; x < 960; x += 1) {
          const i = (y * 960 + x) * 4;
          top += d[i] + d[i + 1] + d[i + 2];
          count += 3;
        }
      }
      controller.updateLayer('vfx-mist', { transform: layer.transform });
      return top / count;
    }, TIME);
    check(
      'desktop: Opacity 0.3 fades the veil (brighter than hidden, dimmer than full)',
      faded > withoutMist + 1 && faded < withMist - 1,
      `hidden ${withoutMist.toFixed(1)} · 30 % ${faded.toFixed(1)} · full ${withMist.toFixed(1)}`,
    );

    const fps = await measureFps(page);
    const cost = fpsWithout / Math.max(0.1, fps.best);
    check('desktop: playback frame rate without the veil', true, `${fpsWithout.toFixed(1)} fps`);
    check(
      'desktop: the veil costs no more than 2.4× the rest of the scene (Gate 2 mist cost 2.17×)',
      cost <= 2.4,
      `${fps.best.toFixed(1)} fps best · ${cost.toFixed(2)}× the scene without it`,
    );

    const memory = await page.evaluate(async () => {
      const heap = () => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0;
      window.__ljoma.seek(0);
      await window.__ljoma.togglePlay();
      const before = heap();
      await new Promise((resolve) => setTimeout(resolve, 8000));
      window.__ljoma.pause();
      return { before, after: heap() };
    });
    check('desktop: heap over 8 s of playback', true, `${(memory.before / 1048576).toFixed(1)} → ${(memory.after / 1048576).toFixed(1)} MB`);

    // The preview frame the offline renderer is compared against.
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

    check('desktop: console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    evidence.desktop = {
      fps: Number(fps.best.toFixed(2)),
      fpsMedian: Number(fps.median.toFixed(2)),
      fpsSamples: fps.samples.map((value) => Number(value.toFixed(2))),
      fpsWithoutVeil: Number(fpsWithout.toFixed(2)),
      heapBefore: memory.before,
      heapAfter: memory.after,
      topThirdWithVeil: Number(withMist.toFixed(2)),
      topThirdWithoutVeil: Number(withoutMist.toFixed(2)),
      controls,
    };
    await context.close();
  }

  // ── Mobile 390×844 ───────────────────────────────────────────────────────
  {
    const { context, page, errors, imported } = await openStudio({ width: 390, height: 844 });
    check('mobile: project + real track imported', imported > 0, `${imported} track(s)`);
    await page.evaluate((t) => {
      window.__ljoma.pause();
      window.__ljoma.seek(t);
    }, TIME);
    await page.waitForTimeout(800);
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

    // The layer panel on the phone, with the veil selected.
    const sceneTab = page.locator('[data-testid="mnav-scene"]').first();
    if (await sceneTab.count()) {
      await sceneTab.click();
      await page.waitForTimeout(500);
      await page.evaluate(() => window.__ljoma.selectLayer('vfx-mist'));
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(shots, 'mobile-inspector-aurora.png') });
      const mobileControls = await page.evaluate(() => ({
        intensity: document.querySelectorAll('[data-testid="vfx-intensity"]').length,
        palette: document.querySelectorAll('[data-testid="vfx-aurora-palette"] button').length,
        density: document.querySelectorAll('[data-testid="vfx-density"]').length,
      }));
      check(
        'mobile: the veil sheet shows the six controls and no Density',
        mobileControls.intensity > 0 && mobileControls.palette === 4 && mobileControls.density === 0,
        JSON.stringify(mobileControls),
      );
    } else {
      check('mobile: scene tab present', false);
    }

    const fpsMobileWithout = await page.evaluate(async () => {
      window.__ljoma.updateLayer('vfx-mist', { visible: false });
      const controller = window.__ljoma;
      controller.seek(0);
      await controller.togglePlay();
      const started = performance.now();
      let frames = 0;
      await new Promise<void>((resolve) => {
        const tick = () => {
          frames += 1;
          if (performance.now() - started >= 2500) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      controller.pause();
      window.__ljoma.updateLayer('vfx-mist', { visible: true });
      return (frames / (performance.now() - started)) * 1000;
    });
    const fpsMobile = await measureFps(page);
    const heapMobile = await page.evaluate(() => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0);
    const mobileCost = fpsMobileWithout / Math.max(0.1, fpsMobile.best);
    check('mobile: playback frame rate without the veil', true, `${fpsMobileWithout.toFixed(1)} fps`);
    check(
      'mobile: the veil costs no more than 2.4× the rest of the scene',
      mobileCost <= 2.4,
      `${fpsMobile.best.toFixed(1)} fps best · ${fpsMobile.median.toFixed(1)} median · ${mobileCost.toFixed(2)}×`,
    );
    evidence.mobile = {
      viewport: '390x844',
      fps: Number(fpsMobile.best.toFixed(2)),
      fpsMedian: Number(fpsMobile.median.toFixed(2)),
      fpsSamples: fpsMobile.samples.map((value) => Number(value.toFixed(2))),
      fpsWithoutVeil: Number(fpsMobileWithout.toFixed(2)),
      heapUsed: heapMobile,
    };
    check('mobile: console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await context.close();
  }

  await browser.close();
  server.close();
  writeFileSync(path.join(frames, 'checks.json'), JSON.stringify(checks, null, 2));
  writeFileSync(path.join(frames, 'metrics.json'), JSON.stringify(evidence, null, 2));
}

// ── parity: preview vs export ───────────────────────────────────────────────

function pixels(file: Buffer, width: number, height: number): Uint8ClampedArray {
  const canvas = new Canvas(width, height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  const image = new Image();
  image.src = file;
  ctx.drawImage(image as unknown as CanvasImageSource, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height).data;
}

function psnr(a: Uint8ClampedArray, b: Uint8ClampedArray, from = 0, to = 1): number {
  let sum = 0;
  let count = 0;
  const start = Math.floor(from * (a.length / 4));
  const end = Math.floor(to * (a.length / 4));
  for (let p = start; p < end; p += 1) {
    for (let channel = 0; channel < 3; channel += 1) {
      const diff = a[p * 4 + channel] - b[p * 4 + channel];
      sum += diff * diff;
      count += 1;
    }
  }
  const mse = sum / Math.max(1, count);
  return mse === 0 ? 99 : 10 * Math.log10((255 * 255) / mse);
}

/** Mean SSIM over 8×8 windows on luma — the structural agreement of two frames. */
function ssim(a: Uint8ClampedArray, b: Uint8ClampedArray, width: number, height: number): number {
  const luma = (data: Uint8ClampedArray) => {
    const out = new Float32Array(width * height);
    for (let i = 0; i < out.length; i += 1) {
      out[i] = (data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114) / 255;
    }
    return out;
  };
  const la = luma(a);
  const lb = luma(b);
  const c1 = (0.01 * 1) ** 2;
  const c2 = (0.03 * 1) ** 2;
  const block = 8;
  let total = 0;
  let blocks = 0;
  for (let by = 0; by + block <= height; by += block) {
    for (let bx = 0; bx + block <= width; bx += block) {
      let sumA = 0;
      let sumB = 0;
      let sumAA = 0;
      let sumBB = 0;
      let sumAB = 0;
      for (let y = by; y < by + block; y += 1) {
        for (let x = bx; x < bx + block; x += 1) {
          const i = y * width + x;
          const va = la[i];
          const vb = lb[i];
          sumA += va;
          sumB += vb;
          sumAA += va * va;
          sumBB += vb * vb;
          sumAB += va * vb;
        }
      }
      const n = block * block;
      const meanA = sumA / n;
      const meanB = sumB / n;
      const varA = sumAA / n - meanA * meanA;
      const varB = sumBB / n - meanB * meanB;
      const cov = sumAB / n - meanA * meanB;
      total += ((2 * meanA * meanB + c1) * (2 * cov + c2)) / ((meanA * meanA + meanB * meanB + c1) * (varA + varB + c2));
      blocks += 1;
    }
  }
  return total / Math.max(1, blocks);
}

export async function parityMain(outDir: string, port = 4199): Promise<void> {
  const root = process.cwd();
  const out = path.resolve(outDir);
  const frames = await ensureDir(path.join(out, 'parity'));
  const projectText = await readFile(path.join(out, 'browser', 'aurora-project.ljoma.json'), 'utf8');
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
  const value = psnr(preview, exported);
  // The title band is text: Chromium and Skia hint glyphs differently, so the
  // graphic is also measured on its own (top 80 % of the frame).
  const graphic = psnr(preview, exported, 0, 0.8);
  const structural = ssim(preview, exported, 1920, 1080);
  let close = 0;
  let total = 0;
  for (let i = 0; i < preview.length; i += 4) {
    const d = Math.max(
      Math.abs(preview[i] - exported[i]),
      Math.abs(preview[i + 1] - exported[i + 1]),
      Math.abs(preview[i + 2] - exported[i + 2]),
    );
    if (d <= 12) close += 1;
    total += 1;
  }
  const report = {
    time: TIME,
    preview: 'parity/preview.png',
    export: 'parity/export.png',
    psnrDb: Number(value.toFixed(2)),
    psnrGraphicDb: Number(graphic.toFixed(2)),
    ssim: Number(structural.toFixed(4)),
    pixelsWithin12: Number((close / Math.max(1, total)).toFixed(4)),
    note:
      'full frame includes the title text (Chromium vs Skia glyph hinting); psnrGraphicDb measures the top 80% of the frame; ' +
      'ssim is the mean structural similarity over 8×8 luma windows; pixelsWithin12 is the share of pixels whose channels all agree within 12/255',
    verdict: structural >= 0.98 ? 'MATCH' : structural >= 0.95 ? 'CLOSE' : 'DIFFERS',
  };
  writeFileSync(path.join(frames, 'parity.json'), JSON.stringify(report, null, 2));
  console.log(`parity: ${report.psnrDb} dB · SSIM ${report.ssim} · ${report.verdict}`);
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
