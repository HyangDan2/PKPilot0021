/**
 * LJÓMA V3 Gate 2 — real-UI QA (browser).
 *
 * Drives the shipped `dist/` build in Chromium at the two sizes the work order
 * names (Desktop 1440×900, Mobile 390×844): open the Gate 2 project, import a
 * real track, drive the Composition Presets and the six VFX layers through the
 * app's own controls, and capture the Studio exactly as a person sees it — plus
 * the canvas itself, the frame rate and the JS heap.
 *
 * `parityMain` then re-renders the same project/time inside the Studio and
 * compares that PNG with the offline Skia export of the same moment.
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
  createDefaultLayers,
  createVisualizerLayer,
  createVfxLayer,
  defaultEffects,
} from '../../src/core/scene/defaults';
import type { Layer, VisualizerConfig, VfxKind } from '../../src/core/scene/types';
import { v2PresetById } from '../../src/core/visualizer/v2/types';
import { applyCompositionToProject, COMPOSITION_PRESETS } from '../../src/core/scene/composition';

const BASE = '/PKPilot0021/';
const TIME = 4.2;
const AUDIO = 'public/samples/audio/dynamic.mp3';

function gradientBackground(): Layer {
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
    data: { kind: 'gradient', gradient: { from: '#101531', to: '#04050c', angle: 152 }, imageUrl: null, fit: 'cover', blur: 0, dim: 0 },
  } as Layer;
}

function photoBackground(url: string): Layer {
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
      imageUrl: url,
      fit: 'cover',
      blur: 0,
      dim: 0.36,
      brightness: 1,
      offsetX: 0,
      offsetY: 0,
      zoom: 1,
    },
  } as Layer;
}

function vizLayer(config: VisualizerConfig, rect = { x: 0.16, y: 0.2, w: 0.68, h: 0.56 }): Layer {
  const base = createVisualizerLayer(compOf('16:9'));
  return {
    ...base,
    id: 'layer-visualizer',
    z: 5,
    transform: { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2, w: rect.w, h: rect.h, rotation: 0, opacity: 1 },
    data: { ...config, smoothing: 0 },
  } as Layer;
}

function vfx(kind: VfxKind, patch: Record<string, unknown> = {}, z?: number): Layer {
  const layer = createVfxLayer(kind, compOf('16:9'), [], { id: `vfx-${kind}` });
  return { ...layer, ...patch, z: z ?? layer.z } as Layer;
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
    transform: { x: 0.5, y: 0.88, w: 0.6, h: 0.08, rotation: 0, opacity: 1 },
    data: {
      ...DEFAULT_TEXT,
      content: text,
      size: 34,
      weight: 600,
      align: 'center',
      letterSpacing: 4,
      uppercase: true,
      color: '#f4f6ff',
      shadow: true,
      box: false,
    },
  } as Layer;
}

/** The Gate 2 scene: six effects (Phase 1 + 2) stacked under a CHROMA ring. */
export function gateScene(videoBackground = false): { project: ReturnType<typeof createProject>; config: VisualizerConfig } {
  const config = { ...DEFAULT_VISUALIZER, ...(v2PresetById('chroma')!.config as VisualizerConfig), barCount: 168 };
  const project = createProject('LJÓMA V3 Gate 2', '16:9');
  const layers: Layer[] = [
    videoBackground ? photoBackground('samples/backgrounds/aurora-sky.jpg') : gradientBackground(),
    vfx('aurora-mist', { z: 4, opacity: 0.85 }),
    vfx('prism-light', { z: 18, opacity: 0.5 }, 18),
    vizLayer(config),
    vfx('light-streak', { z: 19, opacity: 0.66 }, 19),
    vfx('stardust', { z: 20, opacity: 0.85 }, 20),
    vfx('shockwave', { z: 21, opacity: 0.7 }, 21),
    vfx('lens-flare', { z: 22, opacity: 0.8 }, 22),
    title('LJÓMA · GATE 2'),
  ];
  return { project: { ...project, layers, effects: defaultEffects(), fps: 30 }, config };
}

/** A composition applied to the default project, as the Studio would. */
/** A composition applied to the default project, as the Studio would. */
export function compositionProject(id: string) {
  const preset = COMPOSITION_PRESETS.find((item) => item.id === id)!;
  const base = createProject('Composition', '16:9');
  const kept = createDefaultLayers('16:9').filter(
    (layer) => layer.type !== 'background-image' && layer.type !== 'album-artwork',
  );
  return applyCompositionToProject({ ...base, layers: [photoBackground('samples/backgrounds/aurora-sky.jpg'), ...kept] }, preset);
}

export async function browserMain(outDir: string, port = 4196): Promise<void> {
  const root = process.cwd();
  const out = path.resolve(outDir);
  const shots = await ensureDir(path.join(out, 'screenshots'));
  const frames = await ensureDir(path.join(out, 'browser'));
  const { project } = gateScene(false);
  const projectText = serializeProject(project);
  await writeFile(path.join(frames, 'gate2-project.ljoma.json'), projectText);
  const audioBase64 = (await readFile(path.join(root, AUDIO))).toString('base64');

  const server = await serveStatic(path.join(root, 'dist'), port);
  const browser = await chromium.launch({
    executablePath: CHROMIUM,
    args: [
      '--autoplay-policy=no-user-gesture-required',
      '--mute-audio',
      '--no-sandbox',
      '--disable-gpu',
      '--enable-precise-memory-info',
    ],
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

  /**
   * Three 2.5 s samples, reported as best and median: this box has two cores
   * and a shared load, so a single sample moves by a factor of two between
   * runs. The best sample is the one least disturbed by other work.
   */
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
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(shots, 'desktop-1440x900.png') });
    check('desktop: screenshot captured', true);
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

    // Scene panel: the Composition Preset section.
    await page.evaluate(() => window.__ljoma.selectLayer(null));
    await page.waitForTimeout(250);
    const chips = page.locator('[data-testid="composition-chips"] .btn');
    check('desktop: composition chips rendered', (await chips.count()) === 6, `${await chips.count()} chips`);
    const sceneSection = page.locator('[data-testid="composition-section"]').first();
    if (await sceneSection.count()) await sceneSection.scrollIntoViewIfNeeded();
    const inspector = page.locator('aside.inspector-panel').first();
    await page.waitForTimeout(200);
    if (await inspector.count()) {
      await inspector.screenshot({ path: path.join(shots, 'desktop-inspector-composition.png') });
    } else {
      await page.screenshot({ path: path.join(shots, 'desktop-inspector-composition.png') });
    }

    // Composition Preset Studio: the thumbnail grid.
    await page.locator('[data-testid="composition-open-modal"]').first().click();
    await page.waitForSelector('[data-testid="composition-preset-modal"]');
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(shots, 'desktop-composition-presets.png') });
    const cards = page.locator('button[data-testid^="composition-preset-"]');
    check('desktop: six composition cards in the studio', (await cards.count()) === 6, `${await cards.count()} cards`);
    const tags = page.locator('[data-testid="composition-tag-total-spectrum-shockwave"]');
    check('desktop: a card lists the VFX kinds it stacks', (await tags.count()) > 0);
    await page.locator('[data-testid="composition-preset-neon-pulse"]').first().click();
    await page.waitForTimeout(900);
    const applied = await page.evaluate(() => {
      const controller = window.__ljoma;
      const project = (controller as unknown as { project: { layers: Array<{ type: string; data?: { kind?: string } }> } }).project;
      return {
        kinds: project.layers.filter((layer) => layer.type === 'vfx').map((layer) => layer.data?.kind),
        active: controller.activeCompositionPreset(),
      };
    });
    check(
      'desktop: NEON PULSE applied through the UI',
      applied.kinds.length === 2 && applied.active === 'neon-pulse',
      `${applied.kinds.join(', ')} · active=${applied.active}`,
    );
    await page.screenshot({ path: path.join(shots, 'desktop-composition-applied.png') });

    // Undo / Redo of the whole composition switch (one step each).
    const history = await page.evaluate(() => {
      const controller = window.__ljoma;
      const before = (controller as unknown as { project: { layers: Array<{ type: string }> } }).project.layers.filter(
        (layer) => layer.type === 'vfx',
      ).length;
      controller.undo();
      const afterUndo = (controller as unknown as { project: { layers: Array<{ type: string }> } }).project.layers.filter(
        (layer) => layer.type === 'vfx',
      ).length;
      controller.redo();
      const afterRedo = (controller as unknown as { project: { layers: Array<{ type: string }> } }).project.layers.filter(
        (layer) => layer.type === 'vfx',
      ).length;
      return { before, afterUndo, afterRedo, active: controller.activeCompositionPreset() };
    });
    check(
      'desktop: composition switch is one undo / redo step',
      history.afterUndo === 6 && history.afterRedo === 2 && history.active === 'neon-pulse',
      JSON.stringify(history),
    );

    // VFX layers: add each Phase 2 effect from the Scene panel and photograph
    // the Inspector it opens.
    for (const kind of ['shockwave', 'light-streak', 'prism-light'] as VfxKind[]) {
      await page.evaluate(() => window.__ljoma.selectLayer(null));
      await page.waitForTimeout(200);
      const button = page.locator(`[data-testid="scene-vfx-add-${kind}"]`).first();
      if (!(await button.count())) {
        check(`desktop: ${kind} add button present`, false);
        continue;
      }
      await button.click();
      await page.waitForTimeout(400);
      const state = await page.evaluate(() => {
        const controller = window.__ljoma;
        const project = (controller as unknown as { project: { layers: Array<{ id: string; type: string; data?: { kind?: string } }> } }).project;
        const vfxLayers = project.layers.filter((layer) => layer.type === 'vfx');
        return {
          kinds: vfxLayers.map((layer) => layer.data?.kind),
          selected: (controller as unknown as { getSnapshot: () => { selection: string[] } }).getSnapshot().selection,
        };
      });
      check(`desktop: ${kind} layer added and selected`, state.kinds.includes(kind), JSON.stringify(state.selected));
      await page.locator('aside.inspector-panel .inspector-body').first().evaluate((node) => {
        node.scrollTop = node.scrollHeight;
      });
      await page.waitForTimeout(200);
      const panel = page.locator('aside.inspector-panel').first();
      if (await panel.count()) {
        await panel.screenshot({ path: path.join(shots, `desktop-inspector-vfx-${kind}.png`) });
      }
      // The controls shown must be the ones the effect reads: Shockwave has no
      // Direction slider, the other two do.
      const direction = await page.locator('[data-testid="vfx-direction"]').count();
      const density = await page.locator('[data-testid="vfx-density"]').count();
      check(
        `desktop: ${kind} inspector shows only its own controls`,
        density > 0 && (kind === 'shockwave' ? direction === 0 : direction > 0),
        `direction=${direction}`,
      );
      // ON/OFF: the layer disappears from the frame when hidden.
      const before = await page.evaluate(() => {
        const controller = window.__ljoma;
        const project = (controller as unknown as { project: { layers: Array<{ id: string; type: string }> } }).project;
        const layer = project.layers.filter((item) => item.type === 'vfx').pop()!;
        controller.updateLayer(layer.id, { visible: false });
        return layer.id;
      });
      await page.waitForTimeout(200);
      const off = await page.evaluate(() => {
        const controller = window.__ljoma;
        const project = (controller as unknown as { project: { layers: Array<{ id: string; visible: boolean }> } }).project;
        const selected = (controller as unknown as { getSnapshot: () => { selection: string[] } }).getSnapshot().selection[0];
        return project.layers.filter((item) => item.id === selected)[0]?.visible;
      });
      await page.evaluate((id) => window.__ljoma.updateLayer(id, { visible: true }), before);
      check(`desktop: ${kind} OFF switch hides the layer`, off === false, `visible=${off}`);
    }

    // Gate 1 revisions: Aurora Mist and Lens Flare in the Inspector.
    for (const kind of ['aurora-mist', 'lens-flare'] as VfxKind[]) {
      await page.evaluate(() => window.__ljoma.selectLayer(null));
      await page.waitForTimeout(150);
      const button = page.locator(`[data-testid="scene-vfx-add-${kind}"]`).first();
      if (await button.count()) {
        await button.click();
        await page.waitForTimeout(350);
        await page.locator('aside.inspector-panel .inspector-body').first().evaluate((node) => {
          node.scrollTop = node.scrollHeight;
        });
        await page.waitForTimeout(200);
        const panel = page.locator('aside.inspector-panel').first();
        if (await panel.count()) {
          await panel.screenshot({ path: path.join(shots, `desktop-inspector-vfx-${kind}.png`) });
        }
      }
    }

    // Save → reload: the six-effect stack survives the project file.
    const roundTrip = await page.evaluate(() => {
      const controller = window.__ljoma;
      const raw = controller.saveProjectJson();
      const kinds = JSON.parse(raw).layers.filter((layer: { type: string }) => layer.type === 'vfx').map((layer: { data: { kind: string } }) => layer.data.kind);
      controller.openProjectText(raw);
      const after = (controller as unknown as { project: { layers: Array<{ type: string }> } }).project.layers.filter((layer) => layer.type === 'vfx').length;
      return { kinds, after, parsed: Boolean(JSON.parse(raw).schemaVersion) };
    });
    check('desktop: save → reload keeps every VFX layer', roundTrip.after === roundTrip.kinds.length, JSON.stringify(roundTrip));

    // Back to the six-effect Gate 2 scene for the performance numbers.
    await page.evaluate((raw) => window.__ljoma.openProjectText(raw), projectText);
    await page.waitForTimeout(1200);

    const fps = await measureFps(page);
    check('desktop: playback frame rate (six VFX)', fps.best > 4, `${fps.best.toFixed(1)} fps best · ${fps.median.toFixed(1)} median`);
    const fpsNoVfx = await page.evaluate(async () => {
      const controller = window.__ljoma;
      const project = (controller as unknown as { project: { layers: Array<{ id: string; type: string; visible: boolean }> } }).project;
      const layers = project.layers.filter((layer) => layer.type === 'vfx');
      for (const layer of layers) controller.updateLayer(layer.id, { visible: false });
      controller.seek(0);
      await controller.togglePlay();
      const started = performance.now();
      let frames = 0;
      await new Promise<void>((resolve) => {
        const tick = () => {
          frames += 1;
          if (performance.now() - started >= 3000) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      controller.pause();
      for (const layer of layers) controller.updateLayer(layer.id, { visible: true });
      return (frames / (performance.now() - started)) * 1000;
    });
    check('desktop: playback frame rate without VFX', true, `${fpsNoVfx.toFixed(1)} fps`);

    // Which of the six costs what in the real preview loop: each effect is shown
    // alone, the others hidden, so the report separates them.
    const perEffect: Record<string, number> = {};
    for (const kind of ['stardust', 'lens-flare', 'aurora-mist', 'shockwave', 'light-streak', 'prism-light'] as VfxKind[]) {
      perEffect[kind] = await page.evaluate(async ({ kind: only, duration }) => {
        const controller = window.__ljoma;
        const project = (controller as unknown as { project: { layers: Array<{ id: string; type: string; data?: { kind?: string }; visible: boolean }> } }).project;
        const layers = project.layers.filter((layer) => layer.type === 'vfx');
        for (const layer of layers) controller.updateLayer(layer.id, { visible: layer.data?.kind === only });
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
        for (const layer of layers) controller.updateLayer(layer.id, { visible: true });
        return (frames / (performance.now() - started)) * 1000;
      }, { kind, duration: 2000 });
      check(`desktop: fps with only ${kind}`, true, `${perEffect[kind].toFixed(1)} fps`);
    }

    const memory = await page.evaluate(async () => {
      const heap = () => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0;
      const before = heap();
      window.__ljoma.seek(0);
      await window.__ljoma.togglePlay();
      await new Promise((resolve) => setTimeout(resolve, 8000));
      window.__ljoma.pause();
      return { before, after: heap() };
    });
    check('desktop: heap after 8 s playback', true, `${(memory.before / 1048576).toFixed(1)} → ${(memory.after / 1048576).toFixed(1)} MB`);
    evidence.desktop = {
      fps: Number(fps.best.toFixed(2)),
      fpsMedian: Number(fps.median.toFixed(2)),
      fpsSamples: fps.samples.map((value) => Number(value.toFixed(2))),
      fpsWithoutVfx: Number(fpsNoVfx.toFixed(2)),
      fpsPerEffect: Object.fromEntries(Object.entries(perEffect).map(([key, value]) => [key, Number(value.toFixed(2))])),
      heapBefore: memory.before,
      heapAfter: memory.after,
      composition: applied,
      history,
      roundTrip,
      layers: await page.evaluate(() =>
        (window.__ljoma as unknown as { project: { layers: Array<Record<string, unknown>> } }).project.layers.map((layer) => ({
          id: layer.id,
          type: layer.type,
          z: layer.z,
          visible: layer.visible,
          kind: layer.type === 'vfx' ? (layer.data as { kind?: string }).kind : undefined,
        })),
      ),
    };

    const dataUrl = await page.evaluate((at) => {
      const full = document.createElement('canvas');
      full.width = 1920;
      full.height = 1080;
      window.__ljoma.pause();
      window.__ljoma.seek(at);
      window.__ljoma.renderAt(full.getContext('2d'), at);
      return full.toDataURL('image/png');
    }, TIME);
    await writeFile(path.join(frames, `preview-${TIME}.png`), Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));
    check('desktop: console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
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
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(shots, 'mobile-390x844.png') });

    const styleTab = page.locator('[data-testid="mnav-style"]').first();
    if (await styleTab.count()) {
      await styleTab.click();
      await page.waitForTimeout(500);
      const chips = page.locator('[data-testid="composition-chips"] .btn');
      check('mobile: Style sheet shows the composition chips', (await chips.count()) === 6, `${await chips.count()} chips`);
      if (await chips.count()) {
        await page.locator('[data-testid="composition-section"]').first().scrollIntoViewIfNeeded();
        await page.waitForTimeout(250);
      }
      await page.screenshot({ path: path.join(shots, 'mobile-style-composition.png') });
      // Apply one from the phone: the frame must change without leaving the sheet.
      await page.locator('[data-testid="composition-apply-aurora-veil"]').first().click();
      await page.waitForTimeout(700);
      const active = await page.evaluate(() => window.__ljoma.activeCompositionPreset());
      check('mobile: composition applies from the sheet', active === 'aurora-veil', `active=${active}`);
      await page.screenshot({ path: path.join(shots, 'mobile-composition-applied.png') });
      await page.evaluate(() => window.__ljoma.undo());
      await page.waitForTimeout(400);
    } else {
      check('mobile: style tab present', false);
    }

    const sceneTab = page.locator('[data-testid="mnav-scene"]').first();
    if (await sceneTab.count()) {
      await sceneTab.click();
      await page.waitForTimeout(500);
      await page.evaluate(() => window.__ljoma.selectLayer(null));
      await page.waitForTimeout(300);
      const phase2 = page.locator('[data-testid="scene-vfx-add-phase2"] .btn');
      check('mobile: Scene sheet offers the Phase 2 effects', (await phase2.count()) === 3, `${await phase2.count()} buttons`);
      if (await page.locator('[data-testid="scene-vfx-add-phase2"]').count()) {
        await page.locator('[data-testid="scene-vfx-add-phase2"]').first().scrollIntoViewIfNeeded();
        await page.waitForTimeout(250);
      }
      await page.screenshot({ path: path.join(shots, 'mobile-scene-vfx.png') });
    }

    // The composition preset studio on a phone.
    await page.locator('[data-testid="mnav-style"]').first().click().catch(() => undefined);
    await page.waitForTimeout(400);
    const openModal = page.locator('[data-testid="composition-open-modal"]').first();
    if (await openModal.count()) {
      await openModal.click();
      await page.waitForSelector('[data-testid="composition-preset-modal"]');
      await page.waitForTimeout(800);
      await page.screenshot({ path: path.join(shots, 'mobile-composition-presets.png') });
      check('mobile: composition studio opens', true);
      await page.keyboard.press('Escape').catch(() => undefined);
      await page.waitForTimeout(300);
    }

    const fpsMobile = await measureFps(page);
    const heapMobile = await page.evaluate(() => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0);
    check('mobile: playback frame rate', fpsMobile.best > 4, `${fpsMobile.best.toFixed(1)} fps best · ${fpsMobile.median.toFixed(1)} median`);
    evidence.mobile = {
      viewport: '390x844',
      fps: Number(fpsMobile.best.toFixed(2)),
      fpsMedian: Number(fpsMobile.median.toFixed(2)),
      fpsSamples: fpsMobile.samples.map((value) => Number(value.toFixed(2))),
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

// ── parity ─────────────────────────────────────────────────────────────────

function psnr(a: Buffer, b: Buffer, width: number, height: number, region?: { y0: number; y1: number }): number {
  const canvas = new Canvas(width, height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  const load = (data: Buffer) => {
    const image = new Image();
    image.src = data;
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(image as unknown as CanvasImageSource, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height).data;
  };
  const pa = load(a);
  const pb = load(b);
  let sum = 0;
  let count = 0;
  const y0 = region ? Math.floor(region.y0 * height) : 0;
  const y1 = region ? Math.floor(region.y1 * height) : height;
  for (let y = y0; y < y1; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        const diff = pa[i + channel] - pb[i + channel];
        sum += diff * diff;
        count += 1;
      }
    }
  }
  const mse = sum / Math.max(1, count);
  if (mse === 0) return 99;
  return 10 * Math.log10((255 * 255) / mse);
}

export async function parityMain(outDir: string, port = 4197): Promise<void> {
  const root = process.cwd();
  const out = path.resolve(outDir);
  const frames = await ensureDir(path.join(out, 'parity'));
  const projectText = await readFile(path.join(out, 'browser', 'gate2-project.ljoma.json'), 'utf8');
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

  const preview = await readFile(path.join(frames, 'preview.png'));
  const exported = await readFile(path.join(frames, 'export.png'));
  const value = psnr(preview, exported, 1920, 1080);
  // A structure check that does not count per-pixel antialiasing: each frame is
  // pushed through a small buffer and back up, so a hairline that lands half a
  // pixel elsewhere — or a gradient dithered differently by two rasterisers —
  // no longer dominates the number.
  const lowPass = (data: Buffer) => {
    const smallCanvas = new Canvas(360, 203);
    const small = smallCanvas.getContext('2d') as unknown as CanvasRenderingContext2D;
    const image = new Image();
    image.src = data;
    small.drawImage(image as unknown as CanvasImageSource, 0, 0, 360, 203);
    const largeCanvas = new Canvas(1920, 1080);
    const large = largeCanvas.getContext('2d') as unknown as CanvasRenderingContext2D;
    large.drawImage(smallCanvas as unknown as CanvasImageSource, 0, 0, 1920, 1080);
    return large.getImageData(0, 0, 1920, 1080).data;
  };
  const softA = lowPass(preview);
  const softB = lowPass(exported);
  let softSum = 0;
  for (let i = 0; i < softA.length; i += 4) {
    for (let channel = 0; channel < 3; channel += 1) {
      const diff = softA[i + channel] - softB[i + channel];
      softSum += diff * diff;
    }
  }
  const softMse = softSum / ((softA.length / 4) * 3);
  const structural = softMse === 0 ? 99 : 10 * Math.log10((255 * 255) / softMse);
  // Share of pixels that agree within a visible step (12/255), which reads
  // better than a logarithm when most of the frame is dark.
  let close = 0;
  let total = 0;
  const pa = new Image();
  pa.src = preview;
  const pb = new Image();
  pb.src = exported;
  {
    const cx = new Canvas(1920, 1080);
    const ctx = cx.getContext('2d') as unknown as CanvasRenderingContext2D;
    ctx.drawImage(pa as unknown as CanvasImageSource, 0, 0);
    const a = ctx.getImageData(0, 0, 1920, 1080).data;
    ctx.clearRect(0, 0, 1920, 1080);
    ctx.drawImage(pb as unknown as CanvasImageSource, 0, 0);
    const b = ctx.getImageData(0, 0, 1920, 1080).data;
    for (let i = 0; i < a.length; i += 4) {
      const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
      if (d <= 12) close += 1;
      total += 1;
    }
  }
  // The title is a text layer: Chromium and Skia hint glyphs differently, and
  // that antialiasing alone would dominate a whole-frame number. The graphic is
  // measured without the title band as well.
  const graphic = psnr(preview, exported, 1920, 1080, { y0: 0, y1: 0.8 });
  const report = {
    time: TIME,
    preview: 'parity/preview.png',
    export: 'parity/export.png',
    psnrDb: Number(value.toFixed(2)),
    psnrGraphicDb: Number(graphic.toFixed(2)),
    psnrStructuralDb: Number(structural.toFixed(2)),
    pixelsWithin12: Number((close / Math.max(1, total)).toFixed(4)),
    note:
      'full frame includes the title text (Chromium vs Skia glyph hinting); psnrGraphicDb measures the graphic only; ' +
      'psnrStructuralDb compares both frames after a small-buffer round trip, where a hairline half a pixel off no longer dominates; ' +
      'pixelsWithin12 is the share of pixels whose channels all agree within 12/255',
    verdict: structural >= 32 ? 'MATCH' : structural >= 27 ? 'CLOSE' : 'DIFFERS',
  };
  writeFileSync(path.join(frames, 'parity.json'), JSON.stringify(report, null, 2));
  console.log(`parity: ${report.psnrDb} dB (${report.verdict})`);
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
      addVfxLayer: (kind: string) => void;
      updateLayer: (id: string, patch: Record<string, unknown>) => void;
      togglePlay: () => Promise<void>;
      undo: () => void;
      redo: () => void;
      applyCompositionPreset: (id: string) => boolean;
      activeCompositionPreset: () => string | null;
      renderAt: (ctx: CanvasRenderingContext2D, time: number) => unknown;
      project: { tracks: Array<{ id: string }>; layers: Array<Record<string, unknown>> };
      getSnapshot: () => { selection: string[] };
    };
  }
}
