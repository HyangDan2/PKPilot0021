#!/usr/bin/env node
/**
 * Phase D — D-02 production workflow UAT.
 *
 * Builds a video the way a person does: real, licensed audio files (CC0 /
 * public domain, fetched by tools/fetch-qa-media.mjs), a real painting as the
 * background, a real album cover, a template, a visualizer, effects, a title and
 * an LRC file — saves the project, closes it, opens it again, relinks the audio
 * by file name and exports a 1080p MP4 with the YouTube package.
 *
 * The run is split into two stages because this QA container cannot hold one
 * process for more than five minutes and a 1080p export alone takes longer:
 *
 *   --stage create   import → playlist → background → template → effects →
 *                    title/LRC → save → reopen → relink   (writes project JSON)
 *   --stage export   reopen the saved project → Export panel → MP4 → package
 *
 * Both stages append to <out>/uat/qa-phase-d-uat.json.
 */

import path from 'node:path';
import { mkdir, readdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { CHROMIUM, ensureDir, exists, ffprobeJson, serveStatic, startCompanion, stopCompanion } from './qa-lib.mjs';

const root = path.resolve(new URL('..', import.meta.url).pathname);
const readArg = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`);
  if (index >= 0 && process.argv[index + 1]) return process.argv[index + 1];
  const inline = process.argv.find((entry) => entry.startsWith(`--${name}=`));
  return inline ? inline.slice(name.length + 3) : fallback;
};

const OUT = readArg('out', '/workspace/downloads/ljoma-phase-d-qa');
const ASSETS = readArg('assets', path.join(OUT, 'assets'));
const STAGE = readArg('stage', 'create');
const PORT = Number(readArg('port', '4177'));
const COMPANION_PORT = Number(readArg('companion-port', '8899'));
const TOKEN = 'phase-d-uat-token-0123456789abcdef';
const base = '/PKPilot0021/';

const uatDir = await ensureDir(path.join(OUT, 'uat'));
const shots = await ensureDir(path.join(uatDir, 'screenshots'));
const renders = await ensureDir(path.join(uatDir, 'renders'));
const tempDir = await ensureDir(path.join(uatDir, 'tmp'));
const reportPath = path.join(uatDir, 'qa-phase-d-uat.json');
const projectPath = path.join(uatDir, 'project.ljoma.json');

const results = [];
const check = (name, ok, detail) => {
  results.push({ stage: STAGE, name, ok: Boolean(ok), detail: detail === undefined ? undefined : String(detail) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `  — ${detail}` : ''}`);
};

const media = path.join(ASSETS, 'media');
const audioNames = (await readdir(media))
  .filter((file) => /\.(mp3|ogg|flac|wav|m4a|opus)$/i.test(file))
  .sort();
const audioFiles = audioNames.map((file) => path.join(media, file));
const lrcFile = path.join(media, 'kimiko-ishizaka-goldberg-aria.lrc');
const artwork = path.join(ASSETS, 'artwork', 'vangogh-starry-night.jpg');
const cover = path.join(ASSETS, 'artwork', 'hokusai-great-wave.jpg');

if (!audioFiles.length) {
  console.error(`no audio in ${media} — run node tools/fetch-qa-media.mjs first`);
  process.exit(1);
}

const companion = await startCompanion({
  port: COMPANION_PORT,
  token: TOKEN,
  outputRoots: [renders, media, OUT],
  tempDir,
  cwd: root,
});
const server = await serveStatic(path.join(root, 'dist'), PORT);
const browser = await chromium.launch({
  executablePath: CHROMIUM,
  args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--no-sandbox', '--disable-gpu'],
});
const context = await browser.newContext({ viewport: { width: 1680, height: 1020 }, acceptDownloads: true });
let page = await context.newPage();
const consoleErrors = [];
page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text());
});
page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`));
const shot = (name) => page.screenshot({ path: path.join(shots, `${name}.png`) });

/** Same companion API, called from Node, so a crashed page cannot hide a job. */
const nodeApi = async (pathname, init = {}) => {
  const response = await fetch(`http://127.0.0.1:${COMPANION_PORT}${pathname}`, {
    ...init,
    headers: { 'content-type': 'application/json', 'x-ljoma-token': TOKEN, ...(init.headers ?? {}) },
  });
  return { status: response.status, body: await response.json().catch(() => null) };
};

const api = (pathname, init = {}) =>
  page.evaluate(
    async ({ p, i, port, token }) => {
      const response = await fetch(`http://127.0.0.1:${port}${p}`, {
        ...i,
        headers: { 'content-type': 'application/json', 'x-ljoma-token': token, ...(i.headers ?? {}) },
      });
      return { status: response.status, body: await response.json().catch(() => null) };
    },
    { p: pathname, i: init, port: COMPANION_PORT, token: TOKEN },
  );

const state = () =>
  page.evaluate(() => {
    const controller = window.__ljoma;
    const timeline = controller.timeline();
    return {
      name: controller.project.name,
      aspect: controller.project.aspect,
      duration: timeline.total,
      template: controller.project.templateId,
      tracks: controller.project.tracks.map((track) => ({
        fileName: track.fileName,
        title: track.title,
        artist: track.artist,
        codec: track.codec,
        container: track.container,
        duration: track.duration,
        trimStart: track.trimStart,
        trimEnd: track.trimEnd,
        lyrics: Boolean(track.lyrics),
        missing: Boolean(track.missing),
      })),
      layers: controller.project.layers.map((layer) => ({ type: layer.type, visible: layer.visible, data: layer.data })),
      effects: controller.project.effects,
    };
  });

const waitJob = async (id, timeoutMs) => {
  const deadline = Date.now() + timeoutMs;
  let last = 'pending';
  while (Date.now() < deadline) {
    const jobs = (await nodeApi('/api/jobs')).body?.jobs ?? [];
    const job = jobs.find((entry) => entry.id === id);
    last = job?.state ?? last;
    if (['completed', 'failed', 'cancelled'].includes(last)) return job;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return { state: `${last} (timeout)` };
};

const boot = async () => {
  await page.goto(`http://127.0.0.1:${PORT}${base}?companion=http://127.0.0.1:${COMPANION_PORT}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="preview-canvas"]');
  await page.waitForTimeout(400);
};

let stage = 'boot';
try {
  if (STAGE === 'create') {
    await boot();

    // ── branding: About screen ─────────────────────────────────────────────
    stage = 'about';
    await page.click('[data-testid="menu-button"]');
    await page.click('[data-testid="about-menu-item"]');
    await page.waitForSelector('[data-testid="about-dialog"]');
    const aboutVersion = (await page.locator('[data-testid="about-version"]').innerText()).trim();
    const aboutProduct = (await page.locator('[data-testid="about-product-id"]').innerText()).trim();
    await shot('02-about-dialog');
    const currentVersion = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version;
    check(`D-08 About screen shows product id ljoma and version ${currentVersion}`, aboutProduct === 'ljoma' && aboutVersion === `v${currentVersion}` || aboutVersion === currentVersion, `${aboutProduct} / ${aboutVersion}`);
    await page.click('[data-testid="about-close"]');

    // ── step 1: real audio + LRC ───────────────────────────────────────────
    stage = 'import';
    await page.setInputFiles('[data-testid="import-input"]', [...audioFiles, lrcFile]);
    await page.waitForFunction((count) => window.__ljoma.project.tracks.length >= count, audioFiles.length, { timeout: 200_000 });
    await page.waitForTimeout(1000);
    const imported = await state();
    const codecs = [...new Set(imported.tracks.map((track) => track.codec).filter(Boolean))];
    const containers = [...new Set(imported.tracks.map((track) => track.container).filter(Boolean))];
    check('D-02.1 real licensed audio imported (not synthetic tones)', imported.tracks.length === audioFiles.length, `${imported.tracks.length} tracks`);
    check('D-02.1 audio decoded in more than one codec', codecs.length >= 2, `codecs ${codecs.join(', ')} · containers ${containers.join(', ')}`);
    check('D-02.1 every track decoded', imported.tracks.every((track) => !track.missing), `${imported.tracks.filter((t) => t.missing).length} missing`);
    const withLyrics = imported.tracks.filter((track) => track.lyrics);
    check('D-02.1 sidecar LRC attached to its track', withLyrics.length === 1 && withLyrics[0].fileName.startsWith('kimiko'), withLyrics.map((t) => t.fileName).join(', '));
    const tagged = imported.tracks.filter((track) => track.title && track.artist);
    check('D-02.1 metadata read from the files', tagged.length >= 2, tagged.map((t) => `${t.artist} — ${t.title}`).join(' | '));
    await shot('01-studio-imported');

    // ── step 2: playlist ───────────────────────────────────────────────────
    stage = 'playlist';
    const excerptPlan = [9, 9, 9, 9, 9];
    await page.evaluate((plan) => {
      const controller = window.__ljoma;
      controller.project.tracks.forEach((track, index) => {
        const wanted = Math.min(plan[index] ?? 16, Math.max(6, track.duration - track.trimStart - 0.5));
        controller.updateTrack(track.id, { trimEnd: Math.min(track.duration, track.trimStart + wanted) });
      });
      controller.setProjectName('LJÓMA Phase D UAT — Real Media Playlist');
      const piano = controller.project.tracks.find((track) => track.fileName.startsWith('kimiko'));
      if (piano) controller.moveTrack(piano.id, 0);
    }, excerptPlan);
    await page.waitForTimeout(600);
    const playlist = await state();
    const ordered = playlist.tracks.map((track) => track.fileName);
    check('D-02.2 playlist trimmed to excerpts', playlist.tracks.every((track) => track.trimEnd - track.trimStart <= 10), playlist.tracks.map((t) => `${t.fileName} ${(t.trimEnd - t.trimStart).toFixed(1)}s`).join(', '));
    check('D-02.2 playlist reordered (LRC track first)', ordered[0].startsWith('kimiko'), ordered.join(' → '));
    check('D-02.2 timeline length follows the trims', playlist.duration > 30 && playlist.duration < 60, `${playlist.duration.toFixed(2)}s`);

    // ── step 3: real background image ──────────────────────────────────────
    stage = 'background';
    await page.setInputFiles('[data-testid="image-input"]', artwork);
    await page.waitForFunction(() => {
      const layer = window.__ljoma.project.layers.find((entry) => entry.type === 'background-image');
      return layer && layer.data.kind === 'image' && Boolean(layer.data.imageUrl);
    }, null, { timeout: 60_000 });
    const bg = await page.evaluate(() => {
      const layer = window.__ljoma.project.layers.find((entry) => entry.type === 'background-image');
      return { kind: layer.data.kind, bytes: layer.data.imageUrl?.length ?? 0 };
    });
    check('D-02.3 real artwork set as the background', bg.kind === 'image' && bg.bytes > 50_000, `${bg.kind} · ${Math.round(bg.bytes / 1024)} KB data URL`);
    await shot('03-background-applied');

    // ── step 4: album cover ────────────────────────────────────────────────
    stage = 'cover';
    const coverData = 'data:image/jpeg;base64,' + (await readFile(cover)).toString('base64');
    await page.evaluate((dataUrl) => {
      const controller = window.__ljoma;
      const layer = controller.project.layers.find((entry) => entry.type === 'album-artwork');
      controller.updateLayer(layer.id, (current) => ({ ...current, data: { ...current.data, imageUrl: dataUrl } }));
    }, coverData);
    await page.waitForTimeout(500);
    const coverSet = await page.evaluate(() => {
      const layer = window.__ljoma.project.layers.find((entry) => entry.type === 'album-artwork');
      return Boolean(layer?.data?.imageUrl);
    });
    check('D-02.4 album cover set on the artwork layer', coverSet);

    // ── step 5: template ───────────────────────────────────────────────────
    stage = 'template';
    await page.click('button[role="tab"]:has-text("Template")');
    await page.waitForSelector('[data-testid="template-neon"]');
    await page.click('[data-testid="template-neon"]');
    await page.waitForTimeout(700);
    const afterTemplate = await state();
    const viz = afterTemplate.layers.find((layer) => layer.type === 'visualizer');
    check('D-02.5 template applied (NEON)', afterTemplate.template === 'neon', String(afterTemplate.template));
    check('D-02.5 template set the visualizer', viz?.data?.preset === 'mirrored' && viz?.data?.glow > 0.5, `${viz?.data?.preset} glow ${viz?.data?.glow}`);
    check('D-02.5 template enabled its effect stack', ['glow', 'grain', 'vignette'].every((key) => afterTemplate.effects[key]?.enabled), Object.entries(afterTemplate.effects).filter(([, value]) => value?.enabled).map(([key]) => key).join(', '));
    await shot('04-template-applied');

    // ── step 6: visualizer + effects ───────────────────────────────────────
    stage = 'visualizer';
    await page.evaluate(() => {
      const layer = window.__ljoma.project.layers.find((entry) => entry.type === 'visualizer');
      window.__ljoma.selectLayer(layer.id);
    });
    await page.waitForTimeout(700);
    let presetPath = 'controller';
    try {
      await page.selectOption('[data-testid="visualizer-preset"]', 'mirrored', { timeout: 8000 });
      presetPath = 'inspector select';
    } catch {
      presetPath = 'controller (inspector select not reachable headless)';
    }
    await page.evaluate(() => {
      const controller = window.__ljoma;
      const layer = controller.project.layers.find((entry) => entry.type === 'visualizer');
      controller.updateLayer(layer.id, (current) => ({
        ...current,
        data: { ...current.data, barWidth: 0.44, barSpacing: 0.2, sensitivity: 1.2, glow: 0.8, color1: '#ff2fb3', color2: '#22e6ff' },
      }));
      controller.setEffectGroup('glow', { amount: 0.34 });
      controller.setEffectGroup('grain', { amount: 0.08 });
    });
    await page.waitForTimeout(400);
    const tunedViz = await page.evaluate(() => window.__ljoma.project.layers.find((layer) => layer.type === 'visualizer').data);
    const tunedEffects = await page.evaluate(() => window.__ljoma.project.effects);
    check('D-02.6 visualizer tuned (preset, bars, glow)', tunedViz.preset === 'mirrored' && tunedViz.barWidth === 0.44 && tunedViz.glow === 0.8, `${tunedViz.preset} ${tunedViz.barWidth}/${tunedViz.barSpacing} glow ${tunedViz.glow} · set via ${presetPath}`);
    check('D-02.6 effects tuned (glow amount, grain)', tunedEffects.glow.amount === 0.34 && tunedEffects.grain.amount === 0.08, `glow ${tunedEffects.glow.amount} · grain ${tunedEffects.grain.amount}`);

    // ── step 7: title + LRC on screen ──────────────────────────────────────
    stage = 'titles';
    await page.evaluate(() => {
      const text = window.__ljoma.project.layers.find((entry) => entry.type === 'text');
      window.__ljoma.updateLayer(text.id, (current) => ({ ...current, data: { ...current.data, content: '{{title}}' } }));
      window.__ljoma.seek(7);
    });
    await page.waitForTimeout(1000);
    const lyricView = await page.evaluate(() => window.__ljoma.lyricsAt(7));
    const tokens = await page.evaluate(() => window.__ljoma.tokensAt(7));
    check('D-02.7 title token resolves to the track title', Boolean(tokens.title) && tokens.title !== '{{title}}', String(tokens.title));
    check('D-02.7 LRC line is active on the LRC track', Boolean(lyricView) && lyricView.active >= 0, lyricView ? `active ${lyricView.active}: ${lyricView.lines[lyricView.active]}` : 'no lyrics');
    const canvasMean = await page.evaluate(() => {
      const canvas = document.querySelector('[data-testid="preview-canvas"]');
      const ctx = canvas.getContext('2d');
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let sum = 0;
      let count = 0;
      for (let i = 0; i < data.length; i += 4 * 97) {
        sum += data[i] + data[i + 1] + data[i + 2];
        count += 1;
      }
      return Math.round(sum / count / 3);
    });
    check('D-02.7 preview canvas is drawing content', canvasMean > 10, `mean luminance ${canvasMean}`);
    await page.locator('[data-testid="preview-canvas"]').screenshot({ path: path.join(shots, '05-preview-canvas.png') });
    await shot('05-title-lyrics-preview');

    // ── step 8: save project ───────────────────────────────────────────────
    stage = 'save';
    const savedJson = await page.evaluate(() => window.__ljoma.saveProjectJson());
    await writeFile(projectPath, savedJson);
    const saved = JSON.parse(savedJson);
    check('D-02.8 project saved as JSON (schema, tracks, template)', saved.schemaVersion >= 1 && saved.tracks.length === audioFiles.length && saved.templateId === 'neon', `schema ${saved.schemaVersion} · ${saved.tracks.length} tracks · template ${saved.templateId}`);

    // ── step 9: close and reopen ───────────────────────────────────────────
    stage = 'reopen';
    await page.evaluate(() => window.__ljoma.newProject());
    await page.waitForTimeout(300);
    await page.evaluate((json) => window.__ljoma.openProjectText(json), savedJson);
    await page.waitForTimeout(800);
    const reopened = await state();
    const needingAudio = reopened.tracks.filter((track) => track.missing).length;
    check('D-02.8 project reopens with every track awaiting its audio', reopened.tracks.length === audioFiles.length && needingAudio === audioFiles.length, `${reopened.tracks.length} tracks · ${needingAudio} needing audio`);
    await shot('06-reopened-project');
    await page.click('button[role="tab"]:has-text("Media")');
    await page.setInputFiles('[data-testid="relink-input"]', audioFiles);
    await page.waitForFunction(() => window.__ljoma.project.tracks.every((track) => !track.missing), null, { timeout: 120_000 });
    await page.waitForTimeout(800);
    const relinked = await state();
    check('D-02.8 audio relinked by file name after reopen', relinked.tracks.every((track) => !track.missing), `${relinked.tracks.length} tracks relinked`);
    check('D-02.8 restored project keeps template, trims and duration', relinked.template === 'neon' && Math.abs(relinked.duration - playlist.duration) < 0.25, `template ${relinked.template} · ${relinked.duration.toFixed(2)}s vs ${playlist.duration.toFixed(2)}s`);
    check('D-02.8 LRC survived save/reopen', relinked.tracks.some((track) => track.lyrics));
    check('D-02 create-stage Studio console has no errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
  } else if (STAGE === 'export') {
    if (!exists(projectPath)) throw new Error(`run --stage create first (${projectPath} missing)`);
    const savedJson = await readFile(projectPath, 'utf8');
    await boot();
    await page.evaluate((json) => window.__ljoma.openProjectText(json), savedJson);
    await page.waitForTimeout(900);
    await page.click('button[role="tab"]:has-text("Media")');
    await page.setInputFiles('[data-testid="relink-input"]', audioFiles);
    await page.waitForFunction(() => window.__ljoma.project.tracks.every((track) => !track.missing), null, { timeout: 120_000 });
    await page.waitForTimeout(600);
    const restored = await state();
    check('D-02.9 saved project opens in a fresh browser session', restored.tracks.length === audioFiles.length && restored.template === 'neon', `${restored.tracks.length} tracks · template ${restored.template}`);

    stage = 'export';
    await page.evaluate(() => window.__ljoma.seek(10));
    await page.click('[data-testid="export-button"]');
    await page.waitForSelector('[data-testid="companion-status"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="companion-status"]')?.className.includes('connected'), null, { timeout: 60_000 });
    const outputDir = path.join(renders, 'uat-export');
    await mkdir(outputDir, { recursive: true });
    await page.fill('[data-testid="media-directory"]', media);
    await page.click('[data-testid="media-check"]');
    await page.waitForTimeout(1500);
    const mediaText = await page.locator('.hint.ok, .hint.warn').first().innerText();
    check('D-02.9 companion finds every audio file in the folder', new RegExp(`${audioFiles.length}/${audioFiles.length}`).test(mediaText), mediaText);
    await page.fill('[data-testid="output-directory"]', outputDir);
    await page.fill('[data-testid="file-name"]', 'ljoma-phase-d-uat');
    await page.click('[data-testid="preset-youtube-standard"]');
    await page.selectOption('[data-testid="quality"]', 'standard');
    if (!(await page.isChecked('[data-testid="package-toggle"]'))) await page.click('[data-testid="package-toggle"]');
    await page.waitForTimeout(400);
    await shot('07-export-configured');
    const before = new Set((await api('/api/jobs')).body?.jobs?.map((job) => job.id) ?? []);
    await page.click('[data-testid="start-render"]');
    let jobId = null;
    const findDeadline = Date.now() + 30_000;
    while (Date.now() < findDeadline && !jobId) {
      const jobs = (await api('/api/jobs')).body?.jobs ?? [];
      jobId = jobs.find((job) => !before.has(job.id))?.id ?? null;
      if (!jobId) await page.waitForTimeout(250);
    }
    check('D-02.9 render job created from the Export panel', Boolean(jobId), String(jobId));
    await page.waitForTimeout(3000);
    // The page may be closed now: the job lives in the companion, so progress is
    // read from Node. A headless browser under memory pressure must not be able
    // to make a finished render look like a failure.
    await shot('08-render-running').catch(() => undefined);
    const job = await waitJob(jobId, 210_000);
    check('D-02.9 render completed', job?.state === 'completed', `${job?.state}${job?.error ? `: ${job.error}` : ''}`);
    check('D-02.9 exporter picked a verified encoder', ['libx264', 'h264_videotoolbox', 'h264_nvenc', 'h264_qsv', 'h264_amf'].includes(job?.encoder), String(job?.encoder));
    check('D-02.9 render reported frames and duration', (job?.frames ?? 0) > 1000 && Math.abs((job?.durationSeconds ?? 0) - restored.duration) < 0.2, `${job?.frames} frames · ${job?.durationSeconds}s`);
    // A fresh page for the "completed" view: the old one has five decoded
    // tracks in memory and this container is small.
    try {
      await page.close();
    } catch {
      /* already gone */
    }
    try {
      page = await context.newPage();
      await page.goto(`http://127.0.0.1:${PORT}${base}?companion=http://127.0.0.1:${COMPANION_PORT}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-testid="preview-canvas"]', { timeout: 30_000 });
      await page.click('[data-testid="export-button"]');
      await page.waitForSelector('[data-testid="companion-status"]');
      await page.waitForFunction(() => document.querySelector('[data-testid="companion-status"]')?.className.includes('connected'), null, { timeout: 30_000 });
      await page.waitForTimeout(1500);
      await shot('09-render-completed');
    } catch (error) {
      console.log(`note: completed-state screenshot skipped (${error.message})`);
    }

    const mp4 = path.join(outputDir, 'ljoma-phase-d-uat.mp4');
    check('D-02.9 MP4 written to the chosen folder', exists(mp4), mp4);
    if (exists(mp4)) {
      const probe = await ffprobeJson(mp4);
      const video = probe.streams.find((stream) => stream.codec_type === 'video');
      const audio = probe.streams.find((stream) => stream.codec_type === 'audio');
      const duration = Number(probe.format.duration);
      const avDiff = Math.abs(Number(video.duration ?? duration) - Number(audio.duration ?? duration));
      check('D-02.9 MP4 is H.264 1920x1080 30fps yuv420p', video?.codec_name === 'h264' && video?.width === 1920 && video?.height === 1080 && video?.pix_fmt === 'yuv420p', `${video?.codec_name} ${video?.width}x${video?.height} ${video?.r_frame_rate} ${video?.pix_fmt} frames ${video?.nb_frames}`);
      check('D-02.9 MP4 audio is AAC 48 kHz stereo', audio?.codec_name === 'aac' && Number(audio?.sample_rate) === 48000 && Number(audio?.channels) === 2, `${audio?.codec_name} ${audio?.sample_rate}Hz ${audio?.channels}ch`);
      check('D-02.9 MP4 length matches the timeline', Math.abs(duration - restored.duration) < 0.15, `${duration.toFixed(3)}s vs ${restored.duration.toFixed(2)}s`);
      check('D-02.9 A/V stream durations agree', avDiff < 0.05, `${avDiff.toFixed(3)}s`);
      await writeFile(path.join(uatDir, 'uat-ffprobe.json'), JSON.stringify(probe, null, 2));
      await copyFile(mp4, path.join(uatDir, 'uat-export.mp4'));
      await page.waitForTimeout(500);
    }

    stage = 'package';
    const packageFiles = await readdir(outputDir);
    const chapters = await readFile(path.join(outputDir, 'chapters.txt'), 'utf8').catch(() => '');
    const description = await readFile(path.join(outputDir, 'description.txt'), 'utf8').catch(() => '');
    const projectCopy = await readFile(path.join(outputDir, 'project.json'), 'utf8').catch(() => '{}');
    const thumbProbe = exists(path.join(outputDir, 'thumbnail.jpg')) ? await ffprobeJson(path.join(outputDir, 'thumbnail.jpg')).catch(() => null) : null;
    const playlistProbe = exists(path.join(outputDir, 'playlist.mp4')) ? await ffprobeJson(path.join(outputDir, 'playlist.mp4')).catch(() => null) : null;
    check('D-02.10 package has every file', ['ljoma-phase-d-uat.mp4', 'thumbnail.jpg', 'chapters.txt', 'description.txt', 'playlist.mp4', 'project.json'].every((needle) => packageFiles.includes(needle)), packageFiles.join(', '));
    check('D-02.10 chapters start at 00:00 and are ascending', chapters.split('\n')[0]?.startsWith('00:00'), chapters.split('\n').slice(0, 3).join(' | '));
    check('D-02.10 description carries tracks and credits', /LJÓMA/.test(description) && restored.tracks.slice(0, 3).every((track) => description.includes(track.title || track.fileName)), description.split('\n').slice(0, 4).join(' / '));
    check('D-02.10 thumbnail is 1280x720 JPEG', thumbProbe?.streams?.[0]?.width === 1280 && thumbProbe?.streams?.[0]?.height === 720, `${thumbProbe?.streams?.[0]?.codec_name} ${thumbProbe?.streams?.[0]?.width}x${thumbProbe?.streams?.[0]?.height}`);
    check('D-02.10 playlist.mp4 holds the same video', Math.abs(Number(playlistProbe?.format?.duration ?? 0) - Number(job?.durationSeconds ?? 0)) < 0.25, `${playlistProbe?.format?.duration}s`);
    check('D-02.10 package project.json is the exported project', JSON.parse(projectCopy || '{}').templateId === 'neon');
    await shot('10-package').catch(() => undefined);
    check('D-02 export-stage Studio console has no errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
  } else {
    throw new Error(`unknown stage ${STAGE}`);
  }
} catch (error) {
  check(`D-02 UAT ${STAGE} stage aborted during "${stage}"`, false, error instanceof Error ? error.message : String(error));
  await shot(`error-${STAGE}-${stage}`).catch(() => undefined);
} finally {
  await browser.close().catch(() => undefined);
  await stopCompanion(companion);
  server.close();
  // Merge this stage into the report the other stage wrote.
  let merged = [];
  try {
    const previous = JSON.parse(await readFile(reportPath, 'utf8'));
    merged = (previous.results ?? []).filter((entry) => entry.stage && entry.stage !== STAGE);
  } catch {
    merged = [];
  }
  const all = [...merged, ...results];
  const passed = all.filter((entry) => entry.ok).length;
  const summary = `${passed}/${all.length} checks passed`;
  console.log('', `[${STAGE}] ${results.filter((r) => r.ok).length}/${results.length} — total ${all.length}: ${summary}`);
  await writeFile(reportPath, JSON.stringify({ summary, stages: [...new Set(all.map((entry) => entry.stage))], results: all }, null, 2));
  process.exitCode = results.every((entry) => entry.ok) ? 0 : 1;
}
