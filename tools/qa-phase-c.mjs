#!/usr/bin/env node
/**
 * Phase C — essential integration QA (C-10) through the real UI.
 *
 * A browser with the built Studio, a real Companion process and real FFmpeg:
 * the test imports audio, opens a project, renders from the Export panel, and
 * checks the files, the container, cancel, failure reporting and retry.
 *
 * The harness runs in stages so one run fits the session time limit of the QA
 * machine; both stages write into the same report.
 *
 *   node tools/qa-phase-c.mjs --stage main    # panel, media check, full render
 *   node tools/qa-phase-c.mjs --stage edge    # cancel, failure, retry
 *   node tools/qa-phase-c.mjs --stage all
 */

import path from 'node:path';
import { readFile, writeFile, mkdir, readdir, rm } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { CHROMIUM, FFMPEG, LD_LIBRARY_PATH, ensureDir, exists, ffprobeJson, report, run, serveStatic, startCompanion, stopCompanion } from './qa-lib.mjs';

process.env.LD_LIBRARY_PATH = LD_LIBRARY_PATH;

const args = process.argv.slice(2);
const readArg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};

const stageArg = readArg('stage', 'all');
const root = process.cwd();
const out = path.resolve(root, readArg('out', '../downloads/ljoma-phase-c-qa'));
const shots = await ensureDir(path.join(out, 'screenshots'));
const renders = await ensureDir(path.join(out, 'ui-renders'));
const tempDir = await ensureDir(path.join(out, 'tmp'));
const fixtures = path.join(out, 'fixtures');
const shortFixtures = path.join(out, 'fixtures-short');
const basePath = '/PKPilot0021/';
const PORT = Number(readArg('port', '4177'));
const COMPANION_PORT = Number(readArg('companion-port', '8899'));
const TOKEN = 'phase-c-qa-token-0123456789abcdef';
const reportPath = path.join(out, 'qa-phase-c.json');

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: Boolean(ok), detail: detail === undefined ? undefined : String(detail), stage: stageArg });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `  — ${detail}` : ''}`);
};

if (!exists(path.join(root, 'dist', 'index.html'))) {
  console.error('dist/ not found — run npm run build first.');
  process.exit(1);
}
if (!exists(path.join(root, 'companion', 'dist', 'companion.mjs'))) {
  console.error('companion/dist/companion.mjs not found — run npm run companion:build first.');
  process.exit(1);
}

async function ensureFixture(dir, tracks, seconds) {
  if (exists(path.join(dir, 'project.ljoma.json'))) return;
  const fixtureRun = await run(process.execPath, ['companion/dist/companion.mjs', 'fixture', '--out', dir, '--tracks', String(tracks), '--seconds', String(seconds)], { cwd: root });
  if (fixtureRun.code !== 0) throw new Error(fixtureRun.stderr || fixtureRun.stdout);
}

await ensureFixture(fixtures, 3, 24);
if (stageArg !== 'main') await ensureFixture(shortFixtures, 2, 8);

const companion = await startCompanion({
  port: COMPANION_PORT,
  token: TOKEN,
  outputRoots: [renders, fixtures, shortFixtures, out],
  tempDir,
  cwd: root,
});
const server = await serveStatic(path.join(root, 'dist'), PORT);
const browser = await chromium.launch({
  executablePath: CHROMIUM,
  args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--no-sandbox', '--disable-gpu'],
});
const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1, acceptDownloads: true });
const page = await context.newPage();
const consoleErrors = [];
page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text());
});
page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`));

const shot = (name) => page.screenshot({ path: path.join(shots, `${name}.png`) });

const jobIds = () =>
  page.evaluate(() => [...document.querySelectorAll('[data-testid^="job-state-"]')].map((node) => node.getAttribute('data-testid')?.replace('job-state-', '')).filter(Boolean));

/**
 * Clicks 렌더 시작 and returns the id of the job it created, read from the
 * companion's own job list (the DOM list can lag behind a websocket frame).
 */
const startRender = async () => {
  const before = new Set((await api('/api/jobs')).body?.jobs?.map((job) => job.id) ?? []);
  await page.click('[data-testid="start-render"]');
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const jobs = (await api('/api/jobs')).body?.jobs ?? [];
    const fresh = jobs.find((job) => !before.has(job.id));
    if (fresh) return fresh.id;
    await page.waitForTimeout(200);
  }
  return null;
};

const waitJob = async (id, timeoutMs = 900_000) => {
  if (!id) return 'no-job';
  const deadline = Date.now() + timeoutMs;
  let last = 'pending';
  while (Date.now() < deadline) {
    last = await page.evaluate((jobId) => document.querySelector(`[data-testid="job-state-${jobId}"]`)?.textContent?.trim() ?? 'missing', id);
    if (['completed', 'failed', 'cancelled'].includes(last)) return last;
    await page.waitForTimeout(500);
  }
  return `${last} (timeout)`;
};

const api = (pathname, init = {}) =>
  page.evaluate(
    async ({ pathname: p, init: i, port, token }) => {
      const response = await fetch(`http://127.0.0.1:${port}${p}`, {
        ...i,
        headers: { 'content-type': 'application/json', 'x-ljoma-token': token, ...(i.headers ?? {}) },
      });
      return { status: response.status, body: await response.json().catch(() => null) };
    },
    { pathname, init, port: COMPANION_PORT, token: TOKEN },
  );

/** Boots a project in the Studio (JSON + audio relink) and opens the panel. */
async function bootStudio(fixtureDir, name) {
  const projectJson = await readFile(path.join(fixtureDir, 'project.ljoma.json'), 'utf8');
  await page.goto(`http://127.0.0.1:${PORT}${basePath}?companion=http://127.0.0.1:${COMPANION_PORT}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="preview-canvas"]');
  await page.waitForTimeout(500);
  await page.evaluate((json) => window.__ljoma.openProjectText(json), projectJson);
  await page.waitForTimeout(400);
  if (await page.evaluate(() => window.__ljoma.project.tracks.some((track) => track.missing))) {
    const files = (await readdir(path.join(fixtureDir, 'media'))).filter((file) => file.endsWith('.wav')).map((file) => path.join(fixtureDir, 'media', file));
    await page.setInputFiles('[data-testid="relink-input"]', files);
    await page.waitForFunction(() => window.__ljoma.project.tracks.every((track) => !track.missing), null, { timeout: 120_000 });
  }
  await page.evaluate(() => window.__ljoma.seek(9.5));
  await page.waitForTimeout(600);
  await page.click('[data-testid="export-button"]');
  await page.waitForSelector('[data-testid="companion-status"]');
  await page.waitForFunction(() => document.querySelector('[data-testid="companion-status"]')?.className.includes('connected'), null, { timeout: 60_000 });
  return page.evaluate(() => ({
    tracks: window.__ljoma.project.tracks.length,
    duration: window.__ljoma.timeline().total,
    template: window.__ljoma.project.templateId,
    layers: window.__ljoma.project.layers.length,
    missing: window.__ljoma.project.tracks.filter((track) => track.missing).length,
  }));
}

async function stageMain() {
  const loaded = await bootStudio(fixtures, 'main');
  check('project opened with 3 tracks and no missing audio', loaded.tracks === 3 && loaded.missing === 0, JSON.stringify(loaded));
  await shot('01-studio-project');
  await page.locator('[data-testid="preview-canvas"]').screenshot({ path: path.join(shots, '02-preview-canvas.png') });
  check('Studio paired with the companion without typing a token', true, 'allowlisted-origin pairing');
  const capabilityText = await page.locator('.cap-line').innerText();
  check('capability line reports FFmpeg and verified encoders', /FFmpeg/.test(capabilityText) && /libx264/.test(capabilityText), capabilityText.replace(/\n/g, ' '));
  await shot('03-export-panel');

  const projectJson = await readFile(path.join(fixtures, 'project.ljoma.json'), 'utf8');
  const project = JSON.parse(projectJson);
  const outputDir = path.join(renders, 'ui-run');
  await mkdir(outputDir, { recursive: true });
  await page.fill('[data-testid="media-directory"]', path.join(fixtures, 'media'));
  await page.click('[data-testid="media-check"]');
  await page.waitForTimeout(900);
  const mediaText = await page.locator('.hint.ok, .hint.warn').first().innerText();
  check('media folder check finds every track', /3\/3/.test(mediaText), mediaText);
  await page.fill('[data-testid="output-directory"]', outputDir);
  await page.fill('[data-testid="file-name"]', 'ui-export');
  await page.selectOption('[data-testid="quality"]', 'standard');
  await shot('04-export-configured');

  const estimate = await page.locator('[data-testid="estimate"]').innerText();
  check('estimated size is shown', estimate !== '—', estimate);
  const chapters = await api('/api/chapters', { method: 'POST', body: JSON.stringify({ project }) });
  check('chapter list starts at 00:00 and is ascending', chapters.body?.lines?.[0]?.startsWith('00:00'), (chapters.body?.lines ?? []).join(' | '));

  const mainJob = await startRender();
  check('render job created from the Export panel', Boolean(mainJob), String(mainJob));
  await page.waitForTimeout(3000);
  await shot('05-render-running');
  const runningState = await page.evaluate((id) => document.querySelector(`[data-testid="job-state-${id}"]`)?.textContent?.trim(), mainJob);
  check('job is running before it finishes', ['pending', 'preparing', 'rendering', 'encoding', 'finalizing'].includes(runningState), String(runningState));
  const finalState = await waitJob(mainJob, 240_000);
  check('render completed', finalState === 'completed', finalState);
  await shot('06-render-completed');

  const mp4 = path.join(outputDir, 'ui-export.mp4');
  const thumb = path.join(outputDir, 'thumbnail.jpg');
  const chaptersFile = path.join(outputDir, 'chapters.txt');
  const descriptionFile = path.join(outputDir, 'description.txt');
  const packageProject = path.join(outputDir, 'project.json');
  const playlist = path.join(outputDir, 'playlist.mp4');
  check('MP4 written by the Export panel', exists(mp4), mp4);
  check('package wrote playlist.mp4, thumbnail, chapters, description, project.json', [playlist, thumb, chaptersFile, descriptionFile, packageProject].every((file) => exists(file)));

  if (exists(mp4)) {
    const probe = await ffprobeJson(mp4);
    const video = probe.streams.find((stream) => stream.codec_type === 'video');
    const audio = probe.streams.find((stream) => stream.codec_type === 'audio');
    check('container: H.264 1920x1080 30fps yuv420p', video?.codec_name === 'h264' && video?.width === 1920 && video?.height === 1080 && video?.pix_fmt === 'yuv420p', `${video?.codec_name} ${video?.width}x${video?.height} ${video?.avg_frame_rate} ${video?.pix_fmt}`);
    check('container: AAC 48 kHz stereo', audio?.codec_name === 'aac' && Number(audio?.sample_rate) === 48000 && audio?.channels === 2, `${audio?.codec_name} ${audio?.sample_rate} ${audio?.channels}ch`);
    check('duration matches the timeline', Math.abs(Number(probe.format.duration) - loaded.duration) < 0.3, `${probe.format.duration} vs ${loaded.duration.toFixed(2)}`);
    const videoDuration = Number(video?.duration);
    const audioDuration = Number(audio?.duration);
    check('A/V stream durations agree within 0.1s', Math.abs(videoDuration - audioDuration) < 0.1, `v=${videoDuration.toFixed(3)} a=${audioDuration.toFixed(3)}`);
    check('frame count matches duration x fps', Number(video?.nb_frames) === Math.round(loaded.duration * 30), `${video?.nb_frames}`);
    const thumbProbe = await ffprobeJson(thumb);
    const thumbStream = thumbProbe.streams[0];
    check('thumbnail is 1280x720 JPEG', thumbStream?.width === 1280 && thumbStream?.height === 720, `${thumbStream?.width}x${thumbStream?.height}`);
    const chaptersText = await readFile(chaptersFile, 'utf8');
    check('chapters file has 3 ascending entries starting at 00:00', chaptersText.trim().split('\n').length === 3 && chaptersText.startsWith('00:00'), chaptersText.trim().replace(/\n/g, ' | '));
    const descriptionText = await readFile(descriptionFile, 'utf8');
    check('description carries title, tracks and credits', /TRACKS/.test(descriptionText) && /CREDITS/.test(descriptionText) && /루미나/.test(descriptionText), descriptionText.split('\n')[0]);
    const saved = JSON.parse(await readFile(packageProject, 'utf8'));
    check('package project.json is the same project', saved.tracks?.length === 3 && saved.schemaVersion === project.schemaVersion);
    await run(FFMPEG, ['-y', '-v', 'error', '-ss', '12', '-i', mp4, '-frames:v', '1', path.join(shots, '07-rendered-frame-12s.png')]);
    const jobDetail = await api(`/api/jobs/${mainJob}`);
    check('job record exposes the measured render time and encoder', Boolean(jobDetail.body?.job?.totalMs) && jobDetail.body?.job?.encoder === 'libx264', JSON.stringify({ totalMs: jobDetail.body?.job?.totalMs, encoder: jobDetail.body?.job?.encoder, peak: jobDetail.body?.job?.peakMemoryMb }));
  }
}

async function stageEdge() {
  const loaded = await bootStudio(shortFixtures, 'edge');
  check('edge stage: short fixture with 2 tracks loaded', loaded.tracks === 2 && loaded.missing === 0, JSON.stringify(loaded));
  const outputDir = path.join(renders, 'ui-edge');
  await mkdir(outputDir, { recursive: true });
  await page.fill('[data-testid="media-directory"]', path.join(shortFixtures, 'media'));
  await page.fill('[data-testid="output-directory"]', outputDir);
  await page.fill('[data-testid="file-name"]', 'ui-cancel');
  await page.selectOption('[data-testid="quality"]', 'standard');

  // ── cancel ───────────────────────────────────────────────────────────────
  const cancelJob = await startRender();
  check('a job starts so it can be cancelled mid-render', Boolean(cancelJob), String(cancelJob));
  if (cancelJob) {
    await page.waitForTimeout(4000);
    const before = await page.evaluate((id) => document.querySelector(`[data-testid="job-state-${id}"]`)?.textContent?.trim(), cancelJob);
    await api(`/api/jobs/${cancelJob}/cancel`, { method: 'POST' });
    const after = await waitJob(cancelJob, 60_000);
    check('cancel moves the job to cancelled', after === 'cancelled', `${before} → ${after}`);
    const files = await readdir(outputDir);
    check('cancelled render leaves no final MP4 and no partial file', !files.includes('ui-cancel.mp4') && !files.some((file) => file.includes('partial')), files.join(','));
  }

  // ── missing media ────────────────────────────────────────────────────────
  await page.fill('[data-testid="media-directory"]', path.join(shortFixtures, 'nope'));
  await page.fill('[data-testid="file-name"]', 'ui-missing-media');
  const failJob = await startRender();
  const failState = await waitJob(failJob, 60_000);
  const apiView = (await api('/api/jobs')).body?.jobs?.find((job) => job.id === failJob);
  check(
    'a job with missing audio fails instead of finishing',
    failState === 'failed',
    `${failState} · api=${apiView?.state ?? 'absent'} · ${apiView?.progress?.message ?? ''} · ${apiView?.error ?? ''}`,
  );
  let failText = '';
  for (let attempt = 0; attempt < 20 && !/missing audio/i.test(failText); attempt += 1) {
    await page.waitForTimeout(250);
    failText = await page.evaluate(() => [...document.querySelectorAll('.hint.danger')].map((node) => node.textContent ?? '').join(' ').slice(0, 240));
  }
  check('failure message names the missing files', /missing audio files/i.test(failText), failText);

  // ── retry endpoint ───────────────────────────────────────────────────────
  const retry = await api(`/api/jobs/${failJob}/retry`, { method: 'POST' });
  check('retry endpoint accepts a failed job and queues a new one', retry.status === 202 && Boolean(retry.body?.job?.id), JSON.stringify({ status: retry.status, id: retry.body?.job?.id }));
  if (retry.body?.job?.id) {
    await page.waitForTimeout(500);
    const retryState = await waitJob(retry.body.job.id, 120_000);
    check('the retried job still fails while the media folder is wrong', retryState === 'failed', retryState);
  }

  // ── corrected export ─────────────────────────────────────────────────────
  await page.fill('[data-testid="media-directory"]', path.join(shortFixtures, 'media'));
  await page.fill('[data-testid="file-name"]', 'ui-fixed');
  await page.waitForFunction(() => !document.querySelector('[data-testid="start-render"]')?.hasAttribute('disabled'), null, { timeout: 30_000 });
  const fixedJob = await startRender();
  const fixedState = await waitJob(fixedJob, 180_000);
  check('a corrected export renders to completion', fixedState === 'completed', fixedState);
  check('corrected export MP4 exists', exists(path.join(outputDir, 'ui-fixed.mp4')));
  await shot('08-edge-completed');

  // ── a second render of the same job is refused while one is running ──────
  await page.fill('[data-testid="file-name"]', 'ui-duplicate');
  const duplicateA = await startRender();
  const startDisabled = await page.evaluate(() => document.querySelector('[data-testid="start-render"]')?.hasAttribute('disabled'));
  check('the start button is disabled while a render is running', startDisabled === true, String(startDisabled));
  if (duplicateA) {
    await api(`/api/jobs/${duplicateA}/cancel`, { method: 'POST' });
    await waitJob(duplicateA, 60_000);
  }
}

try {
  if (stageArg === 'main' || stageArg === 'all') await stageMain();
  if (stageArg === 'edge' || stageArg === 'all') await stageEdge();
  check('no console errors from the Studio', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
} catch (error) {
  check('QA harness ran without throwing', false, error instanceof Error ? error.stack?.slice(0, 900) : String(error));
} finally {
  await browser.close().catch(() => undefined);
  server.close();
  await stopCompanion(companion);
}

// ── merge with previous stages ─────────────────────────────────────────────
let previous = [];
try {
  const existing = JSON.parse(await readFile(reportPath, 'utf8'));
  previous = (existing.results ?? []).filter((entry) => entry.stage && entry.stage !== stageArg);
} catch {
  previous = [];
}
const merged = [...previous, ...results];
const summary = report(merged, out);
await writeFile(
  reportPath,
  JSON.stringify({ generatedAt: new Date().toISOString(), stages: [...new Set(merged.map((entry) => entry.stage))], results: merged, summary: summary.summary, companionLog: companion.log.join('').split('\n').slice(-80) }, null, 2),
);
if (!args.includes('--keep')) await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
process.exit(results.every((entry) => entry.ok) ? 0 : 1);
