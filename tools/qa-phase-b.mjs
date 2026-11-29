#!/usr/bin/env node
/**
 * Phase B QA — drives the built Creative Studio in headless Chromium:
 * templates, effects, keyframes, rotation/lock, timeline trim/snap/reorder,
 * LRC lyrics, background image + video, project save/restore and determinism.
 *
 * Usage:
 *   node tools/qa-phase-b.mjs --out ../downloads/ljoma-phase-b-qa --fixtures ../downloads/ljoma-phase-b-qa/fixtures
 *
 * Requires `npm run build` first and a Chromium binary (CHROMIUM_PATH).
 */
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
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
const out = path.resolve(root, readArg('out', '../downloads/ljoma-phase-b-qa'));
const fixtures = path.resolve(root, readArg('fixtures', path.join(out, 'fixtures')));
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
  '.jpg': 'image/jpeg',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.wav': 'audio/wav',
  '.lrc': 'text/plain; charset=utf-8',
  '.ico': 'image/x-icon',
};

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname.startsWith('/fixtures/')) {
      const fixture = path.join(fixtures, decodeURIComponent(url.pathname.slice('/fixtures/'.length)));
      const body = await readFile(fixture);
      response.writeHead(200, {
        'Content-Type': MIME[path.extname(fixture)] ?? 'application/octet-stream',
        'Access-Control-Allow-Origin': '*',
        'Accept-Ranges': 'bytes',
      });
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
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};
const shot = async (page, name) => {
  const file = path.join(out, `${name}.png`);
  await page.screenshot({ path: file });
  return file;
};
const shotPreview = async (page, name) => {
  const file = path.join(out, `${name}.png`);
  await page.evaluate(() => window.__ljoma.selectLayer(null));
  await page.waitForTimeout(180);
  await page.locator('[data-testid="preview-wrap"]').screenshot({ path: file });
  return file;
};

await new Promise((resolve) => server.listen(4209, '127.0.0.1', resolve));
const browser = await chromium.launch({
  executablePath: chromiumPath,
  args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--no-sandbox', '--disable-gpu'],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const consoleErrors = [];
page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text());
});
page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`));

const project = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__ljoma.project)));
const seekTo = async (seconds) => {
  await page.evaluate((value) => window.__ljoma.seek(value), seconds);
  await page.waitForTimeout(220);
};
const applyTemplate = async (id) => {
  await page.click('button:has-text("Template")');
  await page.waitForTimeout(120);
  await page.click(`[data-testid="template-${id}"]`);
  await page.waitForTimeout(500);
};

try {
  await page.goto(`http://127.0.0.1:4209${basePath}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="preview-canvas"]');
  await page.waitForTimeout(700);
  await shot(page, '01-empty-studio');

  // ── audio import ─────────────────────────────────────────────────────────
  const files = [
    path.join(fixtures, '01 Night Drive.wav'),
    path.join(fixtures, '01 Night Drive.lrc'),
    path.join(fixtures, '02 Glass Wave.wav'),
    path.join(fixtures, '03 Quiet Room.wav'),
  ];
  await page.setInputFiles('[data-testid="import-input"]', files);
  await page.waitForFunction(() => document.querySelectorAll('.clip-block').length >= 3, null, { timeout: 120000 });
  await page.waitForFunction(() => !document.body.innerText.includes('디코딩 중'), null, { timeout: 120000 });
  await seekTo(6);
  await page.waitForTimeout(600);
  check('three tracks imported', (await project()).tracks.length === 3);
  await shot(page, '02-three-tracks');

  // ── templates ────────────────────────────────────────────────────────────
  await applyTemplate('nott');
  let state = await project();
  check('NÓTT template applied with its seed and monochrome spectrum', state.templateId === 'nott' && state.effects.seed === 101, JSON.stringify({ templateId: state.templateId, seed: state.effects.seed }));
  const nottViz = state.layers.find((layer) => layer.type === 'visualizer');
  check('NÓTT sets the visualizer to a solid mono colour', nottViz?.data.colorMode === 'solid', nottViz?.data.color1);
  await shot(page, '03-template-nott');
  await shotPreview(page, '03b-preview-nott');

  await applyTemplate('aurora');
  state = await project();
  const auroraViz = state.layers.find((layer) => layer.type === 'visualizer');
  check('AURORA template uses the orbit spectrum + glow', state.templateId === 'aurora' && auroraViz?.data.preset === 'orbit' && state.effects.glow.enabled, JSON.stringify({ preset: auroraViz?.data.preset, glow: state.effects.glow.enabled }));
  await shot(page, '04-template-aurora');
  await shotPreview(page, '04b-preview-aurora');

  await applyTemplate('neon');
  state = await project();
  const neonViz = state.layers.find((layer) => layer.type === 'visualizer');
  check('NEON template uses mirrored neon bars with a strong glow', state.templateId === 'neon' && neonViz?.data.preset === 'mirrored' && neonViz?.data.glow >= 0.9, String(neonViz?.data.glow));
  await shot(page, '05-template-neon');
  await shotPreview(page, '05b-preview-neon');

  await applyTemplate('regn');
  state = await project();
  check('REGN template enables deterministic rain', state.templateId === 'regn' && state.effects.rain.enabled && state.effects.seed === 202, JSON.stringify({ rain: state.effects.rain.enabled, seed: state.effects.seed }));
  await shot(page, '06-template-regn');
  await shotPreview(page, '06b-preview-regn');

  await applyTemplate('stjarna');
  state = await project();
  check('STJARNA enables snow + starlight particles', state.effects.snow.enabled && state.effects.particles.enabled);
  await shot(page, '07-template-stjarna');
  await shotPreview(page, '07b-preview-stjarna');

  await applyTemplate('moda');
  state = await project();
  check('MÓÐA enables film grain + Ken Burns', state.effects.grain.enabled && state.effects.kenBurns.enabled && state.effects.grain.amount >= 0.3);
  await shot(page, '08-template-moda');
  await shotPreview(page, '08b-preview-moda');

  // ── determinism (Phase C contract) ───────────────────────────────────────
  const determinism = await page.evaluate(() => {
    const controller = window.__ljoma;
    const draw = (time) => {
      const canvas = document.createElement('canvas');
      canvas.width = 960;
      canvas.height = 540;
      const ctx = canvas.getContext('2d');
      // Render at composition size into an offscreen canvas through the shared path.
      ctx.canvas.width = 1920;
      ctx.canvas.height = 1080;
      controller.renderAt(ctx, time);
      const small = document.createElement('canvas');
      small.width = 240;
      small.height = 135;
      const sctx = small.getContext('2d');
      sctx.drawImage(canvas, 0, 0, 240, 135);
      return sctx.getImageData(0, 0, 240, 135).data;
    };
    const hash = (data) => {
      let h = 2166136261;
      for (let i = 0; i < data.length; i += 4) {
        h ^= data[i] + data[i + 1] * 3 + data[i + 2] * 7;
        h = Math.imul(h, 16777619) >>> 0;
      }
      return h >>> 0;
    };
    const a = hash(draw(9.5));
    const b = hash(draw(9.5));
    const c = hash(draw(11.5));
    const sceneA = JSON.stringify(controller.sceneAt(9.5).activeLayers);
    const sceneB = JSON.stringify(controller.sceneAt(9.5).activeLayers);
    const oldSeed = controller.project.effects.seed;
    controller.setSeed(999);
    const otherSeed = hash(draw(9.5));
    controller.setSeed(oldSeed);
    return { a, b, c, sameTime: a === b, otherTime: a !== c, otherSeed: otherSeed !== a, sceneSame: sceneA === sceneB };
  });
  check('RenderFrame(t) is deterministic for the same seed and time', determinism.sameTime && determinism.sceneSame, JSON.stringify(determinism));
  check('a different time draws a different frame', determinism.otherTime);
  check('a different seed changes the effect frame', determinism.otherSeed);

  // ── rotation, resize, lock, undo ─────────────────────────────────────────
  await applyTemplate('nott');
  await seekTo(6);
  const overlay = await page.locator('[data-testid="preview-overlay"]').boundingBox();
  const selectLayer = async (type) => {
    const box = await page.evaluate((wanted) => {
      const controller = window.__ljoma;
      const layer = controller.project.layers.find((item) => item.type === wanted);
      if (!layer) return null;
      const t = layer.transform;
      return { x: t.x, y: t.y };
    }, type);
    if (!box) return false;
    await page.mouse.click(overlay.x + overlay.width * box.x, overlay.y + overlay.height * box.y);
    await page.waitForTimeout(250);
    return true;
  };
  await selectLayer('album-artwork');
  const rotationBefore = await page.evaluate(() => {
    const layer = window.__ljoma.project.layers.find((item) => item.type === 'album-artwork');
    return layer.transform.rotation;
  });
  const grip = await page.evaluate(() => {
    const controller = window.__ljoma;
    const layer = controller.project.layers.find((item) => item.type === 'album-artwork');
    const comp = { width: 1920, height: 1080 };
    const cx = layer.transform.x * comp.width;
    const cy = layer.transform.y * comp.height;
    const h = layer.transform.h * comp.height;
    const w = layer.transform.w * comp.width;
    const offset = 34 / (document.querySelector('[data-testid="preview-overlay"]').getBoundingClientRect().width / comp.width);
    const rad = (layer.transform.rotation * Math.PI) / 180;
    const local = { x: 0, y: -h / 2 - offset };
    return { x: cx + local.x * Math.cos(rad) - local.y * Math.sin(rad), y: cy + local.x * Math.sin(rad) + local.y * Math.cos(rad) };
  });
  await page.mouse.move(overlay.x + (grip.x / 1920) * overlay.width, overlay.y + (grip.y / 1080) * overlay.height);
  await page.mouse.down();
  await page.mouse.move(overlay.x + (grip.x / 1920) * overlay.width + 90, overlay.y + (grip.y / 1080) * overlay.height + 40, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const rotationAfter = await page.evaluate(() => window.__ljoma.project.layers.find((item) => item.type === 'album-artwork').transform.rotation);
  check('rotation grip rotates the layer', Math.abs(rotationAfter - rotationBefore) > 3, `${rotationBefore.toFixed(1)}° → ${rotationAfter.toFixed(1)}°`);
  await shot(page, '09-artwork-rotated');
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(300);
  const rotationUndone = await page.evaluate(() => window.__ljoma.project.layers.find((item) => item.type === 'album-artwork').transform.rotation);
  check('undo restores the rotation', Math.abs(rotationUndone - rotationBefore) < 0.5, `${rotationAfter.toFixed(1)}° → ${rotationUndone.toFixed(1)}°`);

  // Lock blocks dragging.
  const lockId = await page.evaluate(() => window.__ljoma.project.layers.find((item) => item.type === 'album-artwork').id);
  await page.evaluate((id) => window.__ljoma.toggleLayerLock(id), lockId);
  await page.waitForTimeout(250);
  const lockedX = await page.evaluate(() => window.__ljoma.project.layers.find((item) => item.type === 'album-artwork').transform.x);
  const artPoint = await page.evaluate(() => {
    const t = window.__ljoma.project.layers.find((item) => item.type === 'album-artwork').transform;
    return { x: t.x, y: t.y };
  });
  await page.mouse.move(overlay.x + overlay.width * artPoint.x, overlay.y + overlay.height * artPoint.y);
  await page.mouse.down();
  await page.mouse.move(overlay.x + overlay.width * artPoint.x + 100, overlay.y + overlay.height * artPoint.y, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(250);
  const lockedXAfter = await page.evaluate(() => window.__ljoma.project.layers.find((item) => item.type === 'album-artwork').transform.x);
  check('locked layer cannot be dragged', Math.abs(lockedXAfter - lockedX) < 1e-6, `${lockedX.toFixed(3)} → ${lockedXAfter.toFixed(3)}`);
  await shot(page, '10-layer-locked');
  await page.evaluate((id) => window.__ljoma.toggleLayerLock(id), lockId);

  // ── keyframes ────────────────────────────────────────────────────────────
  await page.click('.layer-row:has-text("타이틀")');
  await page.waitForTimeout(200);
  await seekTo(4);
  await page.click('[data-testid="kf-prop-x"]');
  await page.click('[data-testid="kf-toggle"]');
  await page.waitForTimeout(250);
  await seekTo(12);
  await page.click('[data-testid="kf-toggle"]');
  await page.waitForTimeout(250);
  await page.fill('label:has-text("X (%)") input', '30');
  await page.waitForTimeout(350);
  const keyframeState = await page.evaluate(() => {
    const layer = window.__ljoma.project.layers.find((item) => item.type === 'text');
    const frames = layer.animation?.x ?? [];
    const mid = window.__ljoma.sceneAt(8).layers.find((item) => item.type === 'text').transform.x;
    return { frames: frames.map((frame) => ({ time: frame.time, value: frame.value })), mid };
  });
  check('two X keyframes created from the Inspector', keyframeState.frames.length === 2, JSON.stringify(keyframeState.frames));
  check(
    'the layer interpolates between keyframes at an in-between time',
    keyframeState.mid < 0.5 && keyframeState.mid > 0.3,
    `x@8s = ${Number(keyframeState.mid).toFixed(3)}`,
  );
  await shot(page, '11-keyframes-inspector');
  const kfMarker = await page.locator('[data-testid="keyframe-track"] .kf-diamond').count();
  check('timeline shows keyframe diamonds for the selected layer', kfMarker >= 2, `${kfMarker} markers`);
  await shot(page, '12-keyframes-timeline');

  // Drag a keyframe diamond later and undo.
  const diamondBox = await page.locator('[data-testid="kf-marker-4.00"]').first().boundingBox();
  await page.mouse.move(diamondBox.x + diamondBox.width / 2, diamondBox.y + diamondBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(diamondBox.x + diamondBox.width / 2 + 44, diamondBox.y + diamondBox.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const movedTimes = await page.evaluate(() => (window.__ljoma.project.layers.find((item) => item.type === 'text').animation?.x ?? []).map((frame) => frame.time));
  check('dragging a keyframe marker moves it in time', Math.abs(movedTimes[0] - 4) > 0.5, JSON.stringify(movedTimes));
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(250);

  // ── timeline snap / trim / reorder ───────────────────────────────────────
  await seekTo(0);
  const snapOn = await page.evaluate(() => document.querySelector('[data-testid="snap-toggle"]').getAttribute('aria-pressed'));
  await page.click('[data-testid="snap-toggle"]');
  await page.waitForTimeout(150);
  const snapOff = await page.evaluate(() => document.querySelector('[data-testid="snap-toggle"]').getAttribute('aria-pressed'));
  check('snap toggle flips the timeline snapping state', snapOn !== snapOff, `${snapOn} → ${snapOff}`);
  await page.click('[data-testid="snap-toggle"]');
  await page.waitForTimeout(150);

  const beforeTrim = await project();
  const trimBox = await page.locator('[data-testid="trim-end-0"]').boundingBox();
  await page.mouse.move(trimBox.x + trimBox.width / 2, trimBox.y + trimBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(trimBox.x + trimBox.width / 2 - 70, trimBox.y + trimBox.height / 2, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  const afterTrim = await project();
  check(
    'trim handle shortens the clip and the timeline',
    afterTrim.tracks[0].trimEnd < beforeTrim.tracks[0].trimEnd - 1,
    `${beforeTrim.tracks[0].trimEnd.toFixed(2)} → ${afterTrim.tracks[0].trimEnd.toFixed(2)}`,
  );
  await shot(page, '13-timeline-trimmed');
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(400);

  const orderBefore = (await project()).tracks.map((track) => track.id);
  const clip3 = await page.locator('[data-testid="audio-block-2"]').boundingBox();
  const clip1 = await page.locator('[data-testid="audio-block-0"]').boundingBox();
  await page.mouse.move(clip3.x + clip3.width / 2, clip3.y + clip3.height / 2);
  await page.mouse.down();
  await page.mouse.move(clip1.x + 4, clip1.y + clip1.height / 2, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  const orderAfter = (await project()).tracks.map((track) => track.id);
  check('dragging an audio clip reorders the playlist', orderAfter[0] === orderBefore[2], `${orderBefore.join(',')} → ${orderAfter.join(',')}`);
  await shot(page, '14-timeline-reordered');
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(400);

  // ── LRC lyrics + typography ──────────────────────────────────────────────
  await applyTemplate('kyrr');
  await seekTo(6);
  const lyricState = await page.evaluate(() => {
    const view = window.__ljoma.lyricsViewAt(6);
    return view ? { active: view.active, lines: view.lines, progress: view.progress } : null;
  });
  check('LRC view is active with the current line', Boolean(lyricState) && lyricState.active >= 0 && lyricState.lines.length > 2, JSON.stringify(lyricState?.active));
  await shot(page, '15-lyrics-kyrr');
  await shotPreview(page, '15b-preview-lyrics');
  await page.click('.layer-row:has-text("가사")');
  await page.waitForTimeout(200);
  await page.selectOption('label:has-text("전환") select', 'scroll');
  await page.waitForTimeout(300);
  const lyricTransition = await page.evaluate(() => window.__ljoma.project.layers.find((item) => item.type === 'lyrics').data.transition);
  check('lyrics transition can be switched to scroll', lyricTransition === 'scroll');
  await shot(page, '16-lyrics-inspector');

  // ── visualizer presets ───────────────────────────────────────────────────
  await page.click('.layer-row:has-text("비주얼라이저")');
  await page.waitForTimeout(200);
  await page.selectOption('[data-testid="visualizer-preset"]', 'blocks');
  await page.waitForTimeout(400);
  const blocksPreset = await page.evaluate(() => window.__ljoma.project.layers.find((item) => item.type === 'visualizer').data.preset);
  check('LED block spectrum preset applies', blocksPreset === 'blocks');
  await shot(page, '17-visualizer-blocks');
  await page.selectOption('[data-testid="visualizer-preset"]', 'dots');
  await page.waitForTimeout(400);
  await shot(page, '18-visualizer-dots');
  await page.selectOption('[data-testid="visualizer-preset"]', 'orbit');
  await page.waitForTimeout(400);
  await shot(page, '19-visualizer-orbit');

  // ── effects panel ────────────────────────────────────────────────────────
  await applyTemplate('stjarna');
  await seekTo(7);
  await page.evaluate(() => {
    const controller = window.__ljoma;
    controller.setEffectGroup('rain', { enabled: true });
    controller.setEffectGroup('grain', { enabled: true, amount: 0.2 });
    controller.setEffectGroup('kenBurns', { enabled: true });
    controller.setEffectGroup('reactiveZoom', { enabled: true });
  });
  await page.waitForTimeout(600);
  const allEffects = await page.evaluate(() => {
    const effects = window.__ljoma.project.effects;
    return {
      rain: effects.rain.enabled,
      snow: effects.snow.enabled,
      particles: effects.particles.enabled,
      grain: effects.grain.enabled,
      glow: effects.glow.enabled,
      vignette: effects.vignette.enabled,
      kenBurns: effects.kenBurns.enabled,
      reactiveZoom: effects.reactiveZoom.enabled,
    };
  });
  check('every effect group can be enabled together', Object.values(allEffects).every(Boolean), JSON.stringify(allEffects));
  await shot(page, '20-effects-all');
  await shotPreview(page, '20b-preview-effects-all');

  const effectPanelVisible = await page.locator('[data-testid="effects-panel"]').isVisible();
  check('Inspector exposes the effects panel', effectPanelVisible);

  // ── background image ─────────────────────────────────────────────────────
  await page.click('button:has-text("Media")');
  await page.waitForTimeout(200);
  await page.setInputFiles('[data-testid="image-input"]', path.join(fixtures, 'bg-gradient.png'));
  await page.waitForTimeout(900);
  const bgState = await page.evaluate(() => {
    const layer = window.__ljoma.project.layers.find((item) => item.type === 'background-image');
    return { kind: layer.data.kind, hasUrl: Boolean(layer.data.imageUrl) };
  });
  check('background image drops into the background layer', bgState.kind === 'image' && bgState.hasUrl, JSON.stringify(bgState));
  await shot(page, '21-background-image');

  // ── background video ─────────────────────────────────────────────────────
  await page.setInputFiles('[data-testid="video-input"]', path.join(fixtures, 'bg-loop.webm'));
  await page.waitForFunction(
    () => {
      const layer = window.__ljoma.project.layers.find((item) => item.type === 'background-video');
      const video = document.querySelector('video');
      return Boolean(layer?.data?.videoUrl) && Boolean(video && video.readyState >= 2);
    },
    null,
    { timeout: 30000 },
  );
  await seekTo(3);
  await page.waitForTimeout(900);
  const videoState = await page.evaluate(() => {
    const layer = window.__ljoma.project.layers.find((item) => item.type === 'background-video');
    const video = document.querySelector('video');
    return {
      layer: Boolean(layer),
      visible: layer?.visible,
      fileName: layer?.data?.fileName,
      ready: video?.readyState,
      time: video?.currentTime,
      paused: video?.paused,
    };
  });
  check('background video layer syncs to the master clock', videoState.layer && videoState.ready >= 2 && Math.abs(videoState.time - 3) < 0.6, JSON.stringify(videoState));
  await shot(page, '22-background-video');

  // Video must move with the playhead.
  await seekTo(5.5);
  await page.waitForTimeout(600);
  const videoLater = await page.evaluate(() => document.querySelector('video')?.currentTime ?? -1);
  check('seeking moves the video frame', Math.abs(videoLater - 5.5) < 0.7, String(videoLater));

  // ── project save / restore ───────────────────────────────────────────────
  const savedJson = await page.evaluate(() => window.__ljoma.saveProjectJson());
  const parsed = JSON.parse(savedJson);
  check(
    'project JSON carries schema 2, template, effects, keyframes and the video layer',
    parsed.schemaVersion === 2 &&
      parsed.templateId === 'stjarna' &&
      parsed.effects.rain.enabled === true &&
      parsed.layers.some((layer) => layer.type === 'background-video') &&
      (parsed.layers.find((layer) => layer.type === 'text')?.animation?.x?.length ?? 0) === 2,
    JSON.stringify({ schema: parsed.schemaVersion, template: parsed.templateId, layers: parsed.layers.length }),
  );
  await writeFile(path.join(out, 'saved-project.ljoma.json'), savedJson);

  // Custom template from the current look.
  await page.click('button:has-text("Template")');
  await page.waitForTimeout(150);
  await page.fill('[data-testid="template-name"]', 'QA Look');
  await page.click('[data-testid="template-save"]');
  await page.waitForTimeout(300);
  const customTemplates = await page.evaluate(() => JSON.parse(localStorage.getItem('ljoma.templates.v1') ?? '[]'));
  check('custom template saved to localStorage', customTemplates.length === 1 && customTemplates[0].name === 'QA Look', JSON.stringify(customTemplates.map((item) => item.name)));
  await shot(page, '23-custom-template-saved');

  // Reload: autosave restores scene + effects; audio needs relinking.
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  const restored = await page.evaluate(() => {
    const project = window.__ljoma.project;
    return {
      schema: project.schemaVersion,
      template: project.templateId,
      tracks: project.tracks.length,
      missing: project.tracks.filter((track) => track.missing).length,
      layers: project.layers.length,
      rain: project.effects.rain.enabled,
      video: project.layers.some((layer) => layer.type === 'background-video'),
      keyframes: project.layers.find((layer) => layer.type === 'text')?.animation?.x?.length ?? 0,
    };
  });
  check(
    'reload restores the project, effects, keyframes, template and video layer',
    restored.schema === 2 && restored.template === 'stjarna' && restored.rain && restored.video && restored.keyframes === 2 && restored.missing === restored.tracks,
    JSON.stringify(restored),
  );
  await shot(page, '24-restored-after-reload');

  await page.setInputFiles('[data-testid="relink-input"]', [
    path.join(fixtures, '01 Night Drive.wav'),
    path.join(fixtures, '02 Glass Wave.wav'),
    path.join(fixtures, '03 Quiet Room.wav'),
  ]);
  await page.waitForFunction(() => window.__ljoma.project.tracks.every((track) => !track.missing), null, { timeout: 90000 });
  await page.waitForTimeout(500);
  const relinked = await page.evaluate(() => ({ missing: window.__ljoma.project.tracks.filter((track) => track.missing).length, video: Boolean(document.querySelector('video')) }));
  check('audio relink by file name works after restore', relinked.missing === 0 && relinked.video, JSON.stringify(relinked));

  // Re-open the saved JSON in a fresh project and compare the state.
  await page.evaluate(() => window.__ljoma.newProject());
  await page.waitForTimeout(400);
  const reopened = await page.evaluate((text) => window.__ljoma.openProjectText(text), savedJson);
  await page.waitForTimeout(900);
  const reopenedState = await page.evaluate(() => {
    const project = window.__ljoma.project;
    return {
      template: project.templateId,
      tracks: project.tracks.length,
      layers: project.layers.length,
      seed: project.effects.seed,
      keyframes: project.layers.find((layer) => layer.type === 'text')?.animation?.x?.length ?? 0,
      video: project.layers.some((layer) => layer.type === 'background-video'),
    };
  });
  check(
    'saved .ljoma.json restores the identical project state',
    reopened &&
      reopenedState.template === 'stjarna' &&
      reopenedState.tracks === 3 &&
      reopenedState.seed === parsed.effects.seed &&
      reopenedState.keyframes === 2 &&
      reopenedState.video,
    JSON.stringify(reopenedState),
  );
  await shot(page, '25-reopened-project');

  // Old v1 project file migrates in the browser.
  const legacy = await page.evaluate(() => {
    const project = window.__ljoma.project;
    const clone = JSON.parse(JSON.stringify(project));
    clone.schemaVersion = 1;
    delete clone.effects;
    clone.layers = clone.layers.map((layer) => {
      delete layer.animation;
      return layer;
    });
    const opened = window.__ljoma.openProjectText(JSON.stringify(clone));
    return { opened, schema: window.__ljoma.project.schemaVersion, effects: Boolean(window.__ljoma.project.effects) };
  });
  check('a v1 project file opens and migrates to schema 2', legacy.opened && legacy.schema === 2 && legacy.effects, JSON.stringify(legacy));

  // Applying a saved custom template.
  await page.click('button:has-text("Template")');
  await page.waitForTimeout(200);
  const customCount = await page.locator('[data-testid^="custom-template-"]').count();
  check('custom template is listed after reload', customCount >= 1, `${customCount} templates`);

  // Keyboard shortcut: S toggles snap.
  const snapBefore = await page.evaluate(() => document.querySelector('[data-testid="snap-toggle"]').getAttribute('aria-pressed'));
  await page.keyboard.press('s');
  await page.waitForTimeout(200);
  const snapAfter = await page.evaluate(() => document.querySelector('[data-testid="snap-toggle"]').getAttribute('aria-pressed'));
  check('S shortcut toggles timeline snapping', snapBefore !== snapAfter, `${snapBefore} → ${snapAfter}`);

  // Panel resizer still works.
  const beforeLeft = await page.evaluate(() => document.querySelector('.panel[aria-label="미디어 · 플레이리스트 · 템플릿"]').getBoundingClientRect().width);
  const splitterBox = await page.locator('.splitter').first().boundingBox();
  await page.mouse.move(splitterBox.x + 2, splitterBox.y + splitterBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(splitterBox.x + 54, splitterBox.y + splitterBox.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(250);
  const afterLeft = await page.evaluate(() => document.querySelector('.panel[aria-label="미디어 · 플레이리스트 · 템플릿"]').getBoundingClientRect().width);
  check('panel resizer still resizes the workspace', afterLeft > beforeLeft + 20, `${Math.round(beforeLeft)} → ${Math.round(afterLeft)}`);

  // Preview fullscreen button.
  await page.click('.stage-toolbar button[title^="전체 화면"]');
  await page.waitForTimeout(500);
  const isFullscreen = await page.evaluate(() => Boolean(document.fullscreenElement));
  if (isFullscreen) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  }
  check('preview fullscreen enters fullscreen mode', isFullscreen);

  check('no console errors during the whole session', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
} catch (error) {
  check('QA run completed without an exception', false, String(error).slice(0, 600));
  await shot(page, '99-failure');
} finally {
  const passed = results.filter((item) => item.ok).length;
  const report = {
    when: new Date().toISOString(),
    viewport: '1440×900',
    basePath,
    passed,
    total: results.length,
    checks: results,
    consoleErrors,
  };
  await writeFile(path.join(out, 'qa-report.json'), JSON.stringify(report, null, 2));
  console.log(`\n${passed}/${results.length} checks passed → ${out}`);
  await browser.close();
  server.close();
  if (results.some((item) => !item.ok)) process.exitCode = 1;
}
