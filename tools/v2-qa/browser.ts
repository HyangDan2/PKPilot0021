/**
 * Visualizer V2 QA — Studio screenshots, preset previews and preview/render parity.
 *
 * The Studio is the shipped `dist/` build served over http, driven by playwright:
 * real audio import, the real Inspector (the V2 preset buttons are clicked, not
 * synthesised), and the app's own `renderAt` for full-resolution frames. The
 * render side of the parity check is the Companion's `still` command, i.e. the
 * same picture an export writes.
 *
 * Bundled by `tools/qa-visualizer-v2.mjs --mode browser`.
 */

import path from 'node:path';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { CHROMIUM, FFMPEG, LD_LIBRARY_PATH, compareImages, ensureDir, exists, run, serveStatic } from '../qa-lib.mjs';
import { V2_PRESETS, classicPresets } from '../../src/core/visualizer/v2/types';

process.env.LD_LIBRARY_PATH = LD_LIBRARY_PATH;

export async function main(outDir: string, port = 4188): Promise<{ checks: unknown[] }> {
const root = process.cwd();
const out = path.resolve(outDir);
const basePath = '/PKPilot0021/';
const checks: Array<{ name: string; ok: boolean; detail?: string }> = [];
const check = (name: string, ok: unknown, detail?: unknown) => {
  checks.push({ name, ok: Boolean(ok), detail: detail === undefined ? undefined : String(detail) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `  — ${detail}` : ''}`);
};
const shots = await ensureDir(path.join(out, 'screenshots'));
const frames = await ensureDir(path.join(out, 'frames'));
const media = await ensureDir(path.join(out, 'media'));

const AUDIO = path.join('/workspace/downloads/ljoma-rc2-qa/media', 'lee-rosevere-red-danube.mp3');
const VIDEO = path.join('/workspace/downloads/ljoma-rc2-qa/media', 'lujiazui-night-720p.mp4');
const TIME = 24.5;


if (!exists(path.join(root, 'dist', 'index.html'))) {
  throw new Error('dist/ not found — run `npm run build` first.');
}
for (const file of [AUDIO, VIDEO]) {
  if (!exists(file)) throw new Error(`missing QA media: ${file}`);
}
await copyFile(AUDIO, path.join(media, path.basename(AUDIO)));
await copyFile(VIDEO, path.join(media, path.basename(VIDEO)));

const audioBase64 = (await readFile(AUDIO)).toString('base64');
const audioName = path.basename(AUDIO);

// ── the scene the screenshots show ─────────────────────────────────────────

const baseLayer = (id: string, name: string, type: string, z: number, transform: unknown, data: unknown, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  type,
  visible: true,
  locked: false,
  z,
  start: 0,
  end: 0,
  blend: 'normal',
  transform,
  data,
  ...extra,
});

function sceneLayers(preset) {
  return [
    baseLayer('bg', '배경', 'background-image', 0, { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 1 }, {
      kind: 'gradient',
      gradient: { from: '#121732', to: '#03040a', angle: 148 },
      imageUrl: null,
      fit: 'cover',
      blur: 0,
      dim: 0.1,
    }),
    baseLayer('viz', '비주얼라이저', 'visualizer', 20, { x: 0.5, y: 0.47, w: 0.86, h: 0.62, rotation: 0, opacity: 1 }, {
      preset: 'linear',
      fftSize: 2048,
      sensitivity: 0.8,
      smoothing: 0,
      frequencyMin: 40,
      frequencyMax: 16000,
      colorMode: 'gradient',
      color1: '#8f7bff',
      color2: '#3fe6d0',
      glow: 0.55,
      glowColor: '#8f7bff',
      gradientAngle: 0,
      barWidth: 0.62,
      barSpacing: 0.38,
      radius: 0.5,
      barCount: 72,
      style: 'bars',
      bass: 1.1,
      mid: 1,
      treble: 0.95,
      ...preset,
    }),
    baseLayer('title', '타이틀', 'text', 30, { x: 0.5, y: 0.88, w: 0.86, h: 0.1, rotation: 0, opacity: 1 }, {
      content: '{{title}}',
      family: 'Pretendard, "Noto Sans KR", system-ui, sans-serif',
      size: 44,
      weight: 600,
      align: 'center',
      color: 'rgba(238,242,255,0.92)',
      letterSpacing: 2.4,
      lineHeight: 1.2,
      shadow: true,
      outline: false,
      outlineColor: 'rgba(0,0,0,0.7)',
      box: false,
      boxColor: '#05060d',
      boxOpacity: 0.45,
      boxPadding: 18,
      boxRadius: 14,
      uppercase: true,
    }),
  ];
}

// ── browser ────────────────────────────────────────────────────────────────

const server = await serveStatic(path.join(root, 'dist'), port);
const browser = await chromium.launch({
  executablePath: CHROMIUM,
  args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--no-sandbox', '--disable-gpu'],
});
const consoleErrors = [];
let projectJson = null;

async function captureFrame(page, file) {
  const dataUrl = await page.evaluate(
    ({ width, height, time }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      // A paused playhead uses the deterministic offline analysis, which is what
      // the renderer uses too; a playing engine would read the live analyser.
      window.__ljoma.pause();
      window.__ljoma.seek(time);
      window.__ljoma.renderAt(ctx, time);
      return canvas.toDataURL('image/png');
    },
    { width: 1920, height: 1080, time: TIME },
  );
  await writeFile(file, Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));
}

try {
  const context = await browser.newContext({ viewport: { width: 1680, height: 1000 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`));

  await page.goto(`http://127.0.0.1:${port}${basePath}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="preview-canvas"]');

  // Open the V2 scene first — opening a project clears the media map — then
  // import the track through the app's own importer so analysis is real.
  await page.evaluate(({ layers }) => {
    const project = window.__ljoma.project;
    const next = { ...project, layers, tracks: [], fps: 30, aspect: '16:9', name: 'LJÓMA V2 QA' };
    if (!window.__ljoma.openProjectText(JSON.stringify(next))) throw new Error('openProjectText failed');
  }, { layers: sceneLayers(V2_PRESETS[0].config) });
  await page.waitForTimeout(400);

  await page.evaluate(async ({ base64, name }) => {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    const file = new File([bytes], name, { type: 'audio/mpeg' });
    await window.__ljoma.importFiles([file]);
  }, { base64: audioBase64, name: audioName });
  await page.waitForTimeout(1500);

  const imported = await page.evaluate(() => {
    const project = window.__ljoma.project;
    const clip = project.tracks[0];
    const frame = window.__ljoma.frameAt(24.5);
    return {
      tracks: project.tracks.length,
      duration: clip ? clip.duration : 0,
      hasMedia: clip ? window.__ljoma.hasMedia(clip.id) : false,
      peak: frame.peak,
      layers: project.layers.length,
    };
  });
  check(
    'the Studio imported the QA track and analyses it',
    imported.tracks === 1 && imported.duration > 30 && imported.hasMedia && imported.peak > 0.05,
    `${imported.tracks} track · ${imported.duration.toFixed(1)}s · peak ${imported.peak.toFixed(2)} · ${imported.layers} layers`,
  );

  await page.evaluate((time) => window.__ljoma.seek(time), TIME);
  await page.waitForTimeout(400);

  // Select the visualizer layer so the Inspector shows the V2 controls.
  await page.evaluate(() => {
    const project = window.__ljoma.project;
    const layer = project.layers.find((item) => item.type === 'visualizer');
    if (layer) window.__ljoma.selectLayer(layer.id);
  });
  await page.waitForTimeout(400);
  await page.locator('[data-testid="visualizer-geometry"]').scrollIntoViewIfNeeded().catch(() => undefined);
  await page.waitForTimeout(200);
  const engineOn = await page.locator('[data-testid="visualizer-geometry"]').count();
  check('the Inspector shows the V2 controls for a V2 layer', engineOn > 0, `${engineOn} control`);

  // ── eight preset previews, clicked through the Inspector ────────────────
  const presetShots = [];
  for (let index = 0; index < V2_PRESETS.length; index += 1) {
    const preset = V2_PRESETS[index];
    const button = page.locator(`[data-testid="v2-preset-${preset.id}"]`);
    await button.scrollIntoViewIfNeeded().catch(() => undefined);
    await button.click();
    await page.waitForTimeout(450);
    await page.evaluate((time) => window.__ljoma.seek(time), TIME);
    await page.waitForTimeout(400);
    const file = path.join(shots, `preset-${index + 1}-${preset.id}.png`);
    await captureFrame(page, file);
    presetShots.push({ preset: preset.name, note: preset.note, file });
    // The app state must really hold the preset, not just look like it.
    const applied = await page.evaluate(() => {
      const layer = window.__ljoma.project.layers.find((item) => item.type === 'visualizer');
      return layer ? { geometry: layer.data.geometry, renderStyle: layer.data.renderStyle, motionStyle: layer.data.motionStyle, palette: layer.data.palette } : null;
    });
    check(
      `preset “${preset.name}” applies through the Inspector`,
      applied && applied.geometry === preset.config.geometry && applied.renderStyle === preset.config.renderStyle && applied.motionStyle === preset.config.motionStyle && applied.palette === preset.config.palette,
      applied ? `${applied.geometry}/${applied.renderStyle}/${applied.motionStyle}/${applied.palette}` : 'no layer',
    );
  }

  // Full Studio window with the Inspector, for the report and the docs.
  await page.locator(`[data-testid="v2-preset-${V2_PRESETS[2].id}"]`).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(shots, 'studio-window.png') });
  const inspector = page.locator('aside[aria-label="인스펙터"]');
  await inspector.scrollIntoViewIfNeeded().catch(() => undefined);
  await page.locator('[data-testid="visualizer-geometry"]').scrollIntoViewIfNeeded().catch(() => undefined);
  await page.waitForTimeout(200);
  await inspector.screenshot({ path: path.join(shots, 'inspector-visualizer-v2.png') });
  check('captured the Studio window and the Inspector', true, 'studio-window.png · inspector-visualizer-v2.png');

  // ── dynamic colour ──────────────────────────────────────────────────────
  await page.locator('[data-testid="v2-preset-aurora-silk"]').click();
  await page.waitForTimeout(300);
  await page.selectOption('[data-testid="visualizer-color-mode"]', 'cycle');
  await page.waitForTimeout(400);
  const cycleStops = await page.evaluate(() => {
    const layer = window.__ljoma.project.layers.find((item) => item.type === 'visualizer');
    return layer ? { colorMode: layer.data.colorMode, cycleSpeed: layer.data.cycleSpeed } : null;
  });
  check('colour mode switches to the dynamic cycle', cycleStops?.colorMode === 'cycle', JSON.stringify(cycleStops));
  const cycleFrames = [];
  for (const [index, time] of [24.0, 26.5, 29.0].entries()) {
    await page.evaluate((value) => {
      window.__ljoma.pause();
      window.__ljoma.seek(value);
    }, time);
    await page.waitForTimeout(350);
    const file = path.join(shots, `dynamic-color-${index + 1}.png`);
    const dataUrl = await page.evaluate(
      ({ width, height, value }) => {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        window.__ljoma.renderAt(ctx, value);
        return canvas.toDataURL('image/png');
      },
      { width: 1920, height: 1080, value: time },
    );
    await writeFile(file, Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));
    cycleFrames.push(file);
  }
  await page.locator('aside[aria-label="인스펙터"]').screenshot({ path: path.join(shots, 'inspector-dynamic-color.png') });

  // ── parity: preview frame vs Companion still ────────────────────────────
  await page.locator('[data-testid="v2-preset-city-groove"]').click();
  await page.waitForTimeout(400);
  await page.selectOption('[data-testid="visualizer-color-mode"]', 'gradient');
  await page.waitForTimeout(300);
  await page.evaluate((time) => {
    window.__ljoma.pause();
    window.__ljoma.seek(time);
  }, TIME);
  await page.waitForTimeout(400);
  const previewFile = path.join(frames, `preview-${TIME}.png`);
  await captureFrame(page, previewFile);

  projectJson = await page.evaluate(() => JSON.stringify(window.__ljoma.project));
  await writeFile(path.join(out, 'parity-project.ljoma.json'), projectJson);

  const renderFile = path.join(frames, `render-${TIME}.png`);
  await run(
    process.execPath,
    [
      path.join(root, 'companion/dist/companion.mjs'),
      'still',
      '--project',
      path.join(out, 'parity-project.ljoma.json'),
      '--media',
      media,
      '--time',
      String(TIME),
      '--out',
      renderFile,
    ],
    { env: { ...process.env, FFMPEG, LD_LIBRARY_PATH } },
  );
  const diff = await compareImages(previewFile, renderFile, 1920, 1080);
  check(
    'preview and Companion still agree (V2 City Groove)',
    diff.structuralPsnr >= 26 && diff.changedRatio <= 0.06,
    `PSNR ${diff.psnr} dB · 구조 ${diff.structuralPsnr} dB · changed ${(diff.changedRatio * 100).toFixed(2)}%`,
  );
  await copyFile(previewFile, path.join(shots, 'parity-preview.png'));
  await copyFile(renderFile, path.join(shots, 'parity-render.png'));

  // ── V2.1: the four reference designs, preview vs Companion still ─────────
  // Each design is applied through the Inspector (not by writing the config),
  // drawn by the Studio's own `renderAt`, then rendered again by the Companion
  // at the same moment — the two pictures must agree (WO-05).
  const premiumParity: Array<{ preset: string; psnr: number; structuralPsnr: number; changedRatio: number; preview: string; render: string }> = [];
  for (const id of ['pure', 'silk', 'prism', 'nova']) {
    const button = page.locator(`[data-testid="v2-preset-${id}"]`);
    if ((await button.count()) === 0) continue;
    await button.scrollIntoViewIfNeeded().catch(() => undefined);
    await button.click();
    await page.waitForTimeout(450);
    await page.evaluate((time) => {
      window.__ljoma.pause();
      window.__ljoma.seek(time);
    }, TIME);
    await page.waitForTimeout(450);
    const preview = path.join(frames, `premium-preview-${id}.png`);
    await captureFrame(page, preview);
    const projectFile = path.join(out, `parity-${id}.ljoma.json`);
    await writeFile(projectFile, await page.evaluate(() => JSON.stringify(window.__ljoma.project)));
    const render = path.join(frames, `premium-render-${id}.png`);
    await run(
      process.execPath,
      [
        path.join(root, 'companion/dist/companion.mjs'),
        'still',
        '--project',
        projectFile,
        '--media',
        media,
        '--time',
        String(TIME),
        '--out',
        render,
      ],
      { env: { ...process.env, FFMPEG, LD_LIBRARY_PATH } },
    );
    const diff = await compareImages(preview, render, 1920, 1080);
    premiumParity.push({ preset: id, psnr: diff.psnr, structuralPsnr: diff.structuralPsnr, changedRatio: diff.changedRatio, preview, render });
    check(
      `preview and Companion still agree (${id.toUpperCase()})`,
      diff.structuralPsnr >= 26 && diff.changedRatio <= 0.06,
      `PSNR ${diff.psnr} dB · 구조 ${diff.structuralPsnr} dB · changed ${(diff.changedRatio * 100).toFixed(2)}%`,
    );
    await page.screenshot({ path: path.join(shots, `studio-${id}.png`) });
  }

  // ── RC2: a background video still renders under the V2 visualizer ───────
  const videoProject = JSON.parse(projectJson);
  videoProject.layers = [
    baseLayer('bg', '배경', 'background-image', 0, { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 1 }, {
      kind: 'gradient',
      gradient: { from: '#0a0f1e', to: '#03040a', angle: 148 },
      imageUrl: null,
      fit: 'cover',
      blur: 0,
      dim: 0.1,
    }),
    baseLayer('vid', '배경 영상', 'background-video', 5, { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 1 }, {
      // A bare file name resolves inside the media folder the Companion is given.
      videoUrl: path.basename(VIDEO),
      fileName: path.basename(VIDEO),
      fit: 'cover',
      blur: 0,
      dim: 0.3,
      muted: true,
      loop: true,
      syncOffset: 0,
      trimStart: 0,
      trimEnd: 0,
      playbackRate: 1,
    }),
    { ...videoProject.layers.find((layer) => layer.type === 'visualizer') },
    { ...videoProject.layers.find((layer) => layer.type === 'text') },
  ];
  const videoProjectFile = path.join(out, 'parity-video-project.ljoma.json');
  await writeFile(videoProjectFile, JSON.stringify(videoProject, null, 2));
  const videoStill = path.join(frames, 'rc2-video-still.png');
  await run(
    process.execPath,
    [path.join(root, 'companion/dist/companion.mjs'), 'still', '--project', videoProjectFile, '--media', media, '--time', '6', '--out', videoStill],
    { env: { ...process.env, FFMPEG, LD_LIBRARY_PATH } },
  );
  const withoutVideo = JSON.parse(JSON.stringify(videoProject));
  for (const layer of withoutVideo.layers) if (layer.type === 'background-video') layer.visible = false;
  const noVideoFile = path.join(out, 'parity-video-off-project.ljoma.json');
  await writeFile(noVideoFile, JSON.stringify(withoutVideo, null, 2));
  const noVideoStill = path.join(frames, 'rc2-novideo-still.png');
  await run(
    process.execPath,
    [path.join(root, 'companion/dist/companion.mjs'), 'still', '--project', noVideoFile, '--media', media, '--time', '6', '--out', noVideoStill],
    { env: { ...process.env, FFMPEG, LD_LIBRARY_PATH } },
  );
  const videoDiff = await compareImages(videoStill, noVideoStill, 1920, 1080);
  check(
    'RC2 background video still renders under a V2 visualizer',
    videoDiff.changedRatio > 0.2,
    `changed ${(videoDiff.changedRatio * 100).toFixed(1)}% · PSNR ${videoDiff.psnr} dB`,
  );
  await copyFile(videoStill, path.join(shots, 'rc2-background-video-with-v2.png'));

  // ── V2.1 WO-06: the eight Classic presets through the Inspector ─────────
  // Every one is applied by clicking its own button, then drawn by the Studio's
  // own `renderAt`; a preset that does not reach the layer shows up here.
  const classicShots: Array<{ preset: string; note: string; file: string; applied: unknown }> = [];
  const classicDir = path.join(shots, 'classic-8');
  await ensureDir(classicDir);
  const classic = classicPresets();
  check('the Inspector lists all twelve presets (Premium 4 + Classic 8)', classic.length === 8 && V2_PRESETS.length === 12, `${classic.length} classic · ${V2_PRESETS.length} total`);
  for (const preset of classic) {
    const button = page.locator(`[data-testid="v2-preset-${preset.id}"]`);
    const exists = (await button.count()) > 0;
    if (!exists) {
      check(`preset “${preset.name}” is in the Classic group`, false, 'no button');
      continue;
    }
    await button.scrollIntoViewIfNeeded().catch(() => undefined);
    await button.click();
    await page.waitForTimeout(420);
    await page.evaluate((time) => {
      window.__ljoma.pause();
      window.__ljoma.seek(time);
    }, TIME);
    await page.waitForTimeout(320);
    const applied = await page.evaluate(() => {
      const layer = window.__ljoma.project.layers.find((item) => item.type === 'visualizer');
      return layer
        ? { geometry: layer.data.geometry, renderStyle: layer.data.renderStyle, motionStyle: layer.data.motionStyle, palette: layer.data.palette }
        : null;
    });
    const ok =
      applied &&
      applied.geometry === preset.config.geometry &&
      applied.renderStyle === preset.config.renderStyle &&
      applied.motionStyle === preset.config.motionStyle &&
      applied.palette === preset.config.palette;
    check(
      `preset “${preset.name}” applies through the Inspector`,
      ok,
      applied ? `${applied.geometry}/${applied.renderStyle}/${applied.motionStyle}/${applied.palette}` : 'no layer',
    );
    const file = path.join(classicDir, `${preset.id}.png`);
    await captureFrame(page, file);
    classicShots.push({ preset: preset.name, note: preset.note, file, applied });
  }
  // A user's own colour still wins over a preset ramp, and the next preset
  // clears the previous preset's stops (the merge must not carry them over).
  await page.locator('[data-testid="v2-preset-idol-bounce"]').click();
  await page.waitForTimeout(300);
  const idolStops = await page.evaluate(() => {
    const layer = window.__ljoma.project.layers.find((item) => item.type === 'visualizer');
    return layer ? layer.data.gradientStops : null;
  });
  await page.locator('[data-testid="v2-preset-pure"]').click();
  await page.waitForTimeout(300);
  const afterPremium = await page.evaluate(() => {
    const layer = window.__ljoma.project.layers.find((item) => item.type === 'visualizer');
    return layer ? layer.data.gradientStops : null;
  });
  check(
    'a preset keeps its own stops, and the next preset clears them',
    Array.isArray(idolStops) && idolStops.length === 3 && !afterPremium,
    `idol ${JSON.stringify(idolStops)} → pure ${JSON.stringify(afterPremium)}`,
  );
  check('no Studio console errors', consoleErrors.length === 0, consoleErrors.slice(0, 2).join(' | ') || 'none');

  const report = { checks, presets: presetShots, classic: classicShots, cycleFrames, parity: diff, premiumParity, videoSanity: videoDiff, consoleErrors, time: TIME };
  await writeFile(path.join(out, 'browser-qa.json'), JSON.stringify(report, null, 2));
  const failed = checks.filter((item) => !item.ok);
  console.log(`\n${checks.length - failed.length}/${checks.length} checks passed → ${path.join(out, 'browser-qa.json')}`);
  if (failed.length) process.exitCode = 1;
  return { checks };
} finally {
  await browser.close().catch(() => undefined);
  server.close();
}
}
