/**
 * LJÓMA V3 Gate 1 — FIX-07 on the real UI (Chromium, the shipped `dist/`).
 *
 * The old Gate 1 check logged "desktop: playback frame rate" with a hard-coded
 * PASS; this replaces it. Every row here is measured in the Studio's own
 * preview loop and compared with the project's frame budget, and the row says
 * FAIL when the budget is missed. Measurements:
 *
 *   · Canvas render cost per frame (P50 / P95 / worst) around `controller.renderAt`
 *     with a pixel read-back, which forces the raster to finish
 *   · presented frame rate during playback (requestAnimationFrame)
 *   · dropped frames against the project's own 30 fps
 *   · JS heap before/after, with GC when the browser exposes it
 *   · a 10-minute preview run (18 000 frames of timeline) for leak/stability
 *
 * Desktop (1440×900) and mobile (390×844, DPR 2, touch) emulation, same audio,
 * same project, so the two columns describe the same work on two displays.
 */

import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { CHROMIUM, ensureDir, serveStatic } from '../qa-lib.mjs';
import { createProject, serializeProject } from '../../src/core/project/types';
import { DEFAULT_VISUALIZER, compOf, createVisualizerLayer, createVfxLayer, defaultEffects } from '../../src/core/scene/defaults';
import type { Layer, VisualizerConfig, VfxKind } from '../../src/core/scene/types';
import { classicPresets, v2PresetById } from '../../src/core/visualizer/v2/types';

const BASE = '/PKPilot0021/';
const AUDIO = 'public/samples/audio/dynamic.mp3';
const BUDGET_30 = 1000 / 30;

function gradientBackground(from = '#101531', to = '#04050c'): Layer {
  return {
    id: 'bg-gradient',
    name: '배경',
    type: 'background-image',
    visible: true,
    locked: true,
    z: 0,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 1 },
    data: { kind: 'gradient', gradient: { from, to, angle: 152 }, imageUrl: null, fit: 'cover', blur: 0, dim: 0 },
  } as Layer;
}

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
    data: { kind: 'image', gradient: { from: '#111528', to: '#04050c', angle: 150 }, imageUrl: 'samples/backgrounds/aurora-sky.jpg', fit: 'cover', blur: 0, dim: 0.32, brightness: 1, offsetX: 0, offsetY: 0, zoom: 1 },
  } as Layer;
}

function vizLayer(config: VisualizerConfig): Layer {
  const base = createVisualizerLayer(compOf('16:9'));
  return {
    ...base,
    id: 'viz-main',
    z: 5,
    transform: { x: 0.5, y: 0.48, w: 0.68, h: 0.56, rotation: 0, opacity: 1 },
    data: { ...config, smoothing: 0 },
  } as Layer;
}

function vfxLayer(id: string, kind: VfxKind, z: number): Layer {
  const layer = createVfxLayer(kind, compOf('16:9'), [], { id });
  return { ...layer, id, z } as Layer;
}

function projectOf(layers: Layer[]) {
  const project = createProject('LJÓMA V3 FPS', '16:9');
  return { ...project, layers, effects: defaultEffects(), fps: 30 };
}

const chroma = (): VisualizerConfig =>
  ({ ...DEFAULT_VISUALIZER, ...(v2PresetById('chroma')!.config as VisualizerConfig), barCount: 168, smoothing: 0 }) as VisualizerConfig;
const baseline = (): VisualizerConfig =>
  ({ ...DEFAULT_VISUALIZER, ...(classicPresets()[0].config as VisualizerConfig), smoothing: 0 }) as VisualizerConfig;

interface ScenarioDef {
  id: string;
  label: string;
  project: ReturnType<typeof projectOf>;
}

function scenarios(): ScenarioDef[] {
  const withVfx3 = projectOf([
    gradientBackground(),
    vfxLayer('mist', 'aurora-mist', 4),
    vizLayer(chroma()),
    vfxLayer('dust', 'stardust', 20),
    vfxLayer('flare', 'lens-flare', 22),
  ]);
  return [
    { id: 'v241-baseline', label: 'V2.4.1 baseline', project: projectOf([gradientBackground(), vizLayer(baseline())]) },
    { id: 'visualizer-only', label: 'CHROMA (V3)', project: projectOf([gradientBackground(), vizLayer(chroma())]) },
    { id: 'visualizer-vfx-1', label: 'CHROMA + Stardust', project: projectOf([gradientBackground(), vizLayer(chroma()), vfxLayer('dust', 'stardust', 20)]) },
    { id: 'visualizer-vfx-3', label: 'CHROMA + 3 VFX', project: withVfx3 },
    {
      id: 'visualizer-vfx-3-still',
      label: 'CHROMA + 3 VFX + still background',
      project: projectOf([photoBackground(), vfxLayer('mist', 'aurora-mist', 4), vizLayer(chroma()), vfxLayer('dust', 'stardust', 20), vfxLayer('flare', 'lens-flare', 22)]),
    },
  ];
}

export interface FpsOptions {
  /** Run the 10-minute preview pass (slow; normally requested on its own). */
  long?: boolean;
  /** Restrict to one viewport id (desktop | mobile). */
  views?: string[];
  /** Frames of the long pass. */
  longFrames?: number;
  /** Which scenario the long pass renders (default: the stacked scene). */
  longScene?: string;
  /** Skip the per-scenario matrix (the long pass on its own). */
  matrix?: boolean;
}

export async function fpsMain(outDir: string, port = 4195, options: FpsOptions = {}): Promise<void> {
  const root = process.cwd();
  const out = path.resolve(outDir);
  const dir = await ensureDir(path.join(out, 'browser'));
  const audioBase64 = (await readFile(path.join(root, AUDIO))).toString('base64');
  const server = await serveStatic(path.join(root, 'dist'), port);
  const browser = await chromium.launch({
    executablePath: CHROMIUM,
    args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--no-sandbox', '--js-flags=--expose-gc'],
  });

  const allViewports = [
    { id: 'desktop', label: 'Desktop 1440×900', viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, hasTouch: false, isMobile: false },
    { id: 'mobile', label: 'Mobile 390×844 (DPR 2)', viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
  ];
  const viewports = options.views?.length ? allViewports.filter((view) => options.views!.includes(view.id)) : allViewports;
  const longFrames = options.longFrames ?? 18000;

  // Merge with a previous partial run so the desktop and mobile columns can be
  // measured in separate calls (the 10-minute pass is slow) without losing one.
  let previous: Record<string, unknown> = {};
  try {
    previous = JSON.parse(await readFile(path.join(dir, 'browser-fps.json'), 'utf8')) as Record<string, unknown>;
  } catch {
    previous = {};
  }
  const report: Record<string, unknown> = {
    measuredAt: new Date().toISOString(),
    renderer: 'Chromium preview canvas (Canvas 2D)',
    chromium: browser.version(),
    projectFps: 30,
    budget30Ms: Number(BUDGET_30.toFixed(2)),
    note: 'GPU timing is not available in this headless environment; the renderer string below is the actual raster backend.',
  };
  const results: Record<string, unknown> = {};

  for (const view of viewports) {
    const context = await browser.newContext({
      viewport: view.viewport,
      deviceScaleFactor: view.deviceScaleFactor,
      hasTouch: view.hasTouch,
      isMobile: view.isMobile,
    });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    await page.goto(`http://127.0.0.1:${port}${BASE}`, { waitUntil: 'networkidle' });
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="preview-canvas"]');

    const gpu = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
      if (!gl) return 'no WebGL context';
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      return info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
    });

    // Opening a project replaces its track list, so the real audio is imported
    // into every scenario after the project is loaded — otherwise the visualizer
    // has no spectrum to draw and every number below would measure an empty stage.
    const importAudio = () =>
      page.evaluate(async ({ base64 }) => {
        const binary = atob(base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
        const report = await window.__ljoma.importFiles([new File([bytes], 'dynamic.mp3', { type: 'audio/mpeg' })]);
        return report.added.length;
      }, { base64: audioBase64 });
    const audio = (await importAudio()) as number;

    const rows: Record<string, unknown> = {};
    for (const scenario of (options.matrix === false ? [] : scenarios())) {
      await page.evaluate((raw) => {
        if (!window.__ljoma.openProjectText(raw)) throw new Error('openProjectText failed');
      }, serializeProject(scenario.project));
      await importAudio();
      await page.waitForTimeout(1800);
      rows[scenario.id] = await page.evaluate(async (budget) => {
        const controller = window.__ljoma;
        const canvas = document.querySelector('[data-testid="preview-canvas"]') as HTMLCanvasElement;
        const ctx = canvas.getContext('2d')!;
        const heap = () => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0;
        const gc = (globalThis as unknown as { gc?: () => void }).gc;
        controller.pause();
        // Warm-up. `renderAt` takes the time explicitly, so no playhead move is
        // needed — the measurement is the picture, not React's state updates.
        for (let i = 0; i < 20; i += 1) controller.renderAt(ctx, 1 + i / 30);
        gc?.();
        const heapBefore = heap();
        const times: number[] = [];
        for (let i = 0; i < 120; i += 1) {
          const at = 1 + i / 30;
          const started = performance.now();
          controller.renderAt(ctx, at);
          // Force the raster to complete so the number is the picture, not a queue.
          ctx.getImageData(0, 0, 1, 1);
          times.push(performance.now() - started);
        }
        gc?.();
        const heapAfter = heap();
        const sorted = times.slice().sort((a, b) => a - b);
        const pick = (p: number) => sorted[Math.min(sorted.length - 1, Math.round((sorted.length - 1) * p))];
        const mean = times.reduce((sum, value) => sum + value, 0) / times.length;

        // Presented frames during 3 s of playback.
        controller.seek(0);
        await controller.togglePlay();
        let frames = 0;
        let longFrames = 0;
        let last = performance.now();
        const started = last;
        await new Promise<void>((resolve) => {
          const tick = () => {
            const now = performance.now();
            if (now - last > budget * 1.5) longFrames += 1;
            last = now;
            frames += 1;
            if (now - started >= 3000) resolve();
            else requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        });
        controller.pause();
        const elapsed = (performance.now() - started) / 1000;
        const presentedFps = frames / elapsed;
        const expected = Math.round(elapsed * 30);
        return {
          renderMeanMs: Number(mean.toFixed(2)),
          renderP50Ms: Number(pick(0.5).toFixed(2)),
          renderP95Ms: Number(pick(0.95).toFixed(2)),
          renderWorstMs: Number(sorted[sorted.length - 1].toFixed(2)),
          presentedFps: Number(presentedFps.toFixed(1)),
          renderedFrames: frames,
          expectedFrames30: expected,
          droppedFrames30: Math.max(0, expected - frames),
          longFrames,
          heapBefore,
          heapAfter,
          heapDelta: heapAfter - heapBefore,
          // A row is PASS only when the 30 fps budget is met with headroom on the
          // 95th percentile — the exact number is in the report either way.
          verdict: pick(0.95) <= budget ? 'PASS' : 'FAIL',
        };
      }, BUDGET_30);
      const row = rows[scenario.id] as Record<string, unknown>;
      console.log(`${view.id} ${scenario.id}: P50 ${row.renderP50Ms} ms · P95 ${row.renderP95Ms} ms · presented ${row.presentedFps} fps · dropped ${row.droppedFrames30} → ${row.verdict}`);
    }

    // 10-minute preview: 18 000 frames of timeline (10 minutes at 30 fps)
    // through the studio's own render path, heap sampled every minute. This is
    // stability, not wall-clock playback (a headless tab cannot hold 10 minutes
    // of rAF), so it is opt-in and reported with its own wall time.
    let longRun: Record<string, unknown> | null = null;
    if (options.long) {
    await page.evaluate((raw) => {
      window.__ljoma.openProjectText(raw);
    }, serializeProject(scenarios().find((item) => item.id === (options.longScene ?? 'visualizer-vfx-3-still'))!.project));
    await importAudio();
    await page.waitForTimeout(1800);
    longRun = (await page.evaluate(async (total) => {
      const controller = window.__ljoma;
      const canvas = document.querySelector('[data-testid="preview-canvas"]') as HTMLCanvasElement;
      const ctx = canvas.getContext('2d')!;
      const heap = () => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0;
      const samples: Array<{ frame: number; heap: number }> = [];
      const started = performance.now();
      for (let i = 0; i < total; i += 1) {
        const at = i / 30;
        controller.renderAt(ctx, at);
        if (i % 1800 === 0) samples.push({ frame: i, heap: heap() });
      }
      const elapsed = (performance.now() - started) / 1000;
      samples.push({ frame: total, heap: heap() });
      const first = samples[0].heap;
      const lastHeap = samples[samples.length - 1].heap;
      return {
        frames: total,
        wallSeconds: Number(elapsed.toFixed(1)),
        renderFps: Number((total / elapsed).toFixed(1)),
        heapFirst: first,
        heapLast: lastHeap,
        heapGrowthBytes: lastHeap - first,
        samples,
        verdict: lastHeap - first < 48 * 1024 * 1024 ? 'PASS' : 'FAIL',
        minutes: total / 30 / 60,
      };
    }, longFrames)) as Record<string, unknown>;
    console.log(`${view.id} 10-min preview: ${longRun.frames} frames in ${longRun.wallSeconds}s (${longRun.renderFps} fps), heap ${(longRun.heapFirst / 1048576).toFixed(1)} → ${(longRun.heapLast / 1048576).toFixed(1)} MB ${longRun.verdict}`);
    }

    results[view.id] = { viewport: view, gpu, importedTracks: audio, rows, longRun, consoleErrors: errors.slice(0, 5) };
    await context.close();
  }

  await browser.close();
  server.close();
  // Field-level merge: a matrix-only run must not drop a previously measured
  // 10-minute pass, and a long-only run must not blank the matrix rows.
  const previousResults = (previous.results ?? {}) as Record<string, Record<string, unknown>>;
  const merged: Record<string, unknown> = { ...previousResults };
  for (const [view, entry] of Object.entries(results as Record<string, Record<string, unknown>>)) {
    const before = previousResults[view] ?? {};
    merged[view] = {
      ...before,
      ...entry,
      rows: { ...((before.rows ?? {}) as Record<string, unknown>), ...((entry.rows ?? {}) as Record<string, unknown>) },
      longRun: entry.longRun ?? before.longRun ?? null,
    };
  }
  report.results = merged;
  writeFileSync(path.join(dir, 'browser-fps.json'), JSON.stringify(report, null, 2));
  console.log(`fps → ${path.join(dir, 'browser-fps.json')}`);
}

declare global {
  interface Window {
    __ljoma: {
      openProjectText: (raw: string) => boolean;
      importFiles: (files: File[]) => Promise<{ added: string[] }>;
      pause: () => void;
      seek: (time: number) => void;
      currentTime: () => number;
      togglePlay: () => Promise<void>;
      renderAt: (ctx: CanvasRenderingContext2D, time: number) => unknown;
    };
  }
}
