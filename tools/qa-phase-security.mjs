#!/usr/bin/env node
/**
 * Phase D — D-04 companion security qualification.
 *
 * Attacks the local Rendering Companion the way a hostile web page would, from
 * outside: no token, a forged token, a foreign Origin, traversal names, shell
 * metacharacters, a path outside the export roots, a raced second job. Each
 * check is an HTTP request against a real companion process, not a unit test of
 * a helper.
 *
 * Usage: node tools/qa-phase-security.mjs
 */

import path from 'node:path';
import net from 'node:net';
import { mkdir, readdir, readFile, writeFile, stat } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import { CHROMIUM, FFMPEG, ensureDir, exists, ffprobeJson, serveStatic, stopCompanion } from './qa-lib.mjs';

const root = path.resolve(new URL('..', import.meta.url).pathname);
const readArg = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`);
  if (index >= 0 && process.argv[index + 1]) return process.argv[index + 1];
  const inline = process.argv.find((entry) => entry.startsWith(`--${name}=`));
  return inline ? inline.slice(name.length + 3) : fallback;
};
const OUT = readArg('out', '/workspace/downloads/ljoma-phase-d-qa');
const PORT = Number(readArg('companion-port', '8897'));
const TOKEN = 'phase-d-security-token-0123456789abcdef';
const ALLOWED = 'http://127.0.0.1:5177';
const EVIL = 'https://evil.example';
const dir = await ensureDir(path.join(OUT, 'security'));
const tempDir = await ensureDir(path.join(dir, 'tmp'));
const outputRoot = await ensureDir(path.join(dir, 'out'));
const media = path.join(OUT, 'assets', 'media');

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: Boolean(ok), detail: detail === undefined ? undefined : String(detail) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `  — ${detail}` : ''}`);
};

const start = (overrides = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['companion/dist/companion.mjs', 'serve', '--port', String(PORT)], {
      cwd: root,
      env: {
        ...process.env,
        LJOMA_TOKEN: TOKEN,
        LJOMA_OUTPUT_ROOTS: outputRoot,
        LJOMA_TEMP_DIR: tempDir,
        LJOMA_MAX_JOBS: '1',
        FFMPEG,
        FFPROBE: process.env.FFPROBE ?? '/workspace/.tools/ffmpeg/ffprobe',
        ...overrides,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const log = [];
    child.stdout.on('data', (chunk) => log.push(chunk.toString()));
    child.stderr.on('data', (chunk) => log.push(chunk.toString()));
    const deadline = Date.now() + 60_000;
    const poll = async () => {
      if (child.exitCode !== null) return reject(new Error(`companion exited (${child.exitCode}): ${log.join('').slice(-400)}`));
      try {
        const response = await fetch(`http://127.0.0.1:${PORT}/api/health`, { headers: { 'x-ljoma-token': TOKEN } });
        if (response.ok) return resolve({ child, log });
      } catch {
        /* not up yet */
      }
      if (Date.now() > deadline) return reject(new Error(`companion did not start: ${log.join('').slice(-400)}`));
      setTimeout(poll, 300);
    };
    poll();
  });

const api = async (pathName, { method = 'GET', body, headers = {}, token = TOKEN, origin = ALLOWED } = {}) => {
  const response = await fetch(`http://127.0.0.1:${PORT}${pathName}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(origin ? { origin } : {}),
      ...(token ? { 'x-ljoma-token': token } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = text.slice(0, 200);
  }
  return { status: response.status, body: parsed };
};

// A small real project: two excerpts of the licensed QA audio.
const audioFiles = (await readdir(media)).filter((file) => /\.(mp3|ogg)$/i.test(file)).sort();
const project = {
  schemaVersion: 2,
  id: 'sec-project',
  name: 'Security QA',
  aspect: '16:9',
  fps: 30,
  normalize: false,
  templateId: 'nott',
  tracks: audioFiles.slice(0, 2).map((fileName, index) => ({
    id: `track-${index}`,
    fileName,
    title: fileName,
    artist: '',
    album: '',
    duration: 20,
    codec: 'mp3',
    container: 'MPEG',
    sampleRate: 48000,
    channels: 2,
    trimStart: 0,
    trimEnd: 6,
    volume: 1,
    fadeIn: 0,
    fadeOut: 0,
    crossfade: 0,
    lyrics: null,
    missing: false,
  })),
  layers: [
    { id: 'layer-background', type: 'background-image', name: '배경', z: 0, start: 0, end: 0, visible: true, locked: false, blend: 'normal', transform: { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 1 }, data: { kind: 'gradient', gradient: { from: '#101322', to: '#05060c', angle: 160 }, dim: 0.2, blur: 0, fit: 'cover' } },
    { id: 'layer-visualizer', type: 'visualizer', name: '비주얼라이저', z: 20, start: 0, end: 0, visible: true, locked: false, blend: 'normal', transform: { x: 0.5, y: 0.8, w: 0.8, h: 0.16, rotation: 0, opacity: 1 }, data: { preset: 'linear', fftSize: 2048, sensitivity: 1.1, smoothing: 0.7, frequencyMin: 40, frequencyMax: 16000, colorMode: 'gradient', color1: '#8f7bff', color2: '#3fe6d0', glow: 0.5, barWidth: 0.6, barSpacing: 0.4, radius: 0.4, barCount: 72, style: 'bars', bass: 1.1, mid: 1, treble: 0.95 } },
    { id: 'layer-title', type: 'text', name: '타이틀', z: 30, start: 0, end: 0, visible: true, locked: false, blend: 'normal', transform: { x: 0.5, y: 0.1, w: 0.8, h: 0.1, rotation: 0, opacity: 1 }, data: { content: '{{title}}', size: 48, weight: 600, color: '#ffffff', align: 'center', family: 'Inter', uppercase: true, letterSpacing: 2, lineHeight: 1.3, shadow: true, outline: false, box: false } },
  ],
  effects: {
    seed: 1,
    rain: { enabled: false, density: 0, angle: 0, speed: 0, opacity: 0, color: '#fff' },
    snow: { enabled: false, density: 0, speed: 0, size: 0, opacity: 0, color: '#fff', drift: 0 },
    particles: { enabled: false, count: 0, size: 0, speed: 0, color: '#fff', reactive: 0 },
    grain: { enabled: false, amount: 0 },
    glow: { enabled: false, color: '#fff', amount: 0 },
    vignette: { enabled: false, amount: 0, color: 'rgba(0,0,0,0.8)' },
    kenBurns: { enabled: false, zoomFrom: 1, zoomTo: 1, panX: 0, panY: 0 },
    reactiveZoom: { enabled: false, amount: 0 },
  },
  createdAt: Date.now(),
  updatedAt: Date.now(),
};

const settings = (patch = {}) => ({
  outputDirectory: outputRoot,
  fileName: 'security-run',
  preset: 'youtube-standard',
  width: 640,
  height: 360,
  fps: 30,
  quality: 'small',
  encoder: 'auto',
  aspectPolicy: 'fit',
  youtubePackage: false,
  thumbnailTime: null,
  description: '',
  copyright: '',
  ...patch,
});

const jobBody = (patch = {}) => ({ project, mediaDirectory: media, settings: settings(patch) });

let companion = null;
try {
  companion = await start();

  // ── 1. loopback binding ─────────────────────────────────────────────────
  const addresses = Object.values((await import('node:os')).networkInterfaces())
    .flat()
    .filter((entry) => entry && entry.family === 'IPv4' && !entry.internal)
    .map((entry) => entry.address);
  let externalReachable = false;
  for (const address of addresses) {
    externalReachable = await new Promise((resolve) => {
      const socket = net.connect({ host: address, port: PORT, timeout: 1500 });
      socket.on('connect', () => {
        socket.destroy();
        resolve(true);
      });
      socket.on('error', () => resolve(false));
      socket.on('timeout', () => {
        socket.destroy();
        resolve(false);
      });
    });
    if (externalReachable) break;
  }
  check('D-04.1 companion listens on loopback only', !externalReachable, addresses.length ? `tried ${addresses.join(', ')}` : 'no external interface in this container');

  const wildcard = await new Promise((resolve) => {
    const child = spawn(process.execPath, ['companion/dist/companion.mjs', 'serve', '--port', String(PORT + 1), '--host', '0.0.0.0'], {
      cwd: root,
      env: { ...process.env, LJOMA_TOKEN: TOKEN, LJOMA_OUTPUT_ROOTS: outputRoot, LJOMA_TEMP_DIR: tempDir, FFMPEG },
    });
    let out = '';
    child.stdout.on('data', (chunk) => (out += chunk.toString()));
    child.stderr.on('data', (chunk) => (out += chunk.toString()));
    setTimeout(() => child.kill('SIGKILL'), 6000);
    child.on('close', (code) => resolve({ code, out }));
  });
  check('D-04.1 binding a wildcard host is refused', /loopback only/.test(wildcard.out), wildcard.out.trim().split('\n').pop());

  // ── 2. origin validation ────────────────────────────────────────────────
  const evil = await api('/api/health', { origin: EVIL });
  check('D-04.2 a foreign Origin is rejected', evil.status === 403, `${evil.status} ${JSON.stringify(evil.body)}`);
  const evilPair = await api('/api/pair', { method: 'POST', origin: EVIL });
  check('D-04.2 a foreign page cannot pair for a token', evilPair.status === 403, `${evilPair.status} ${JSON.stringify(evilPair.body)}`);
  const noOriginPair = await api('/api/pair', { method: 'POST', origin: null, token: null });
  check('D-04.2 pairing without an Origin is refused', noOriginPair.status === 403, String(noOriginPair.status));
  const allowedPair = await api('/api/pair', { method: 'POST', origin: ALLOWED, token: null });
  check('D-04.2 the allowlisted Studio origin can pair', allowedPair.status === 200 && allowedPair.body?.token === TOKEN, String(allowedPair.status));

  // ── 3. session token ────────────────────────────────────────────────────
  const noToken = await api('/api/jobs', { token: null });
  check('D-04.3 a request without the token is rejected', noToken.status === 401, String(noToken.status));
  const wrongToken = await api('/api/jobs', { token: 'a'.repeat(64) });
  check('D-04.3 a forged token is rejected', wrongToken.status === 401, String(wrongToken.status));
  const goodToken = await api('/api/jobs');
  check('D-04.3 the session token opens the API', goodToken.status === 200, String(goodToken.status));

  // ── 4. unauthorized requests change nothing ─────────────────────────────
  const before = (await api('/api/jobs')).body.jobs.length;
  const unauthorizedJob = await api('/api/jobs', { method: 'POST', token: null, body: jobBody() });
  const after = (await api('/api/jobs')).body.jobs.length;
  check('D-04.4 an unauthenticated job request creates no job', unauthorizedJob.status === 401 && after === before, `${unauthorizedJob.status}, jobs ${before} → ${after}`);

  // ── 5. path traversal ───────────────────────────────────────────────────
  for (const name of ['../escape', '..\\..\\escape', 'a/b', '/etc/passwd', '.']) {
    const response = await api('/api/jobs', { method: 'POST', body: jobBody({ fileName: name }) });
    check(`D-04.5 fileName "${name}" is refused`, response.status === 400 && /file name/i.test(String(response.body?.error ?? '')), `${response.status} ${response.body?.error ?? ''}`);
  }
  const traversalProject = JSON.parse(JSON.stringify(project));
  traversalProject.tracks[0].fileName = '../../../etc/passwd';
  const mediaCheck = await api('/api/media-check', { method: 'POST', body: { project: traversalProject, mediaDirectory: media } });
  check('D-04.5 media-check does not follow a traversal name', mediaCheck.status === 200 && mediaCheck.body.missing.includes('../../../etc/passwd'), JSON.stringify(mediaCheck.body.missing));

  // ── 6. command injection ────────────────────────────────────────────────
  const canary = path.join(dir, 'pwned');
  const injected = JSON.parse(JSON.stringify(project));
  injected.name = `x; touch ${canary} #`;
  injected.tracks[0].title = '$(touch ' + canary + ')';
  injected.tracks[1].fileName = '`touch ' + canary + '`';
  const injection = await api('/api/jobs', { method: 'POST', body: { project: injected, mediaDirectory: media, settings: settings({ fileName: 'injection' }) } });
  await new Promise((resolve) => setTimeout(resolve, 4000));
  check('D-04.6 shell metacharacters in a project are data, not commands', injection.status === 202 && !exists(canary), `${injection.status} · canary ${exists(canary) ? 'CREATED' : 'absent'}`);
  const bundle = await readFile(path.join(root, 'companion/dist/companion.mjs'), 'utf8');
  const shellUse = /shell:\s*true/.test(bundle) || /\bexecSync\(/.test(bundle) || /\bspawnSync\(/.test(bundle) || /\bexecFileSync\(/.test(bundle);
  check('D-04.6 the bundle never runs a shell', !shellUse && /spawn\(/.test(bundle), shellUse ? 'shell usage found' : 'spawn() with an argument array only');

  // ── 7. FFmpeg argument allowlist ────────────────────────────────────────
  const rogueQuality = await api('/api/jobs', {
    method: 'POST',
    body: jobBody({ fileName: 'rogue-quality', quality: 'high; rm -rf /' }),
  });
  check('D-04.7 an injected quality string is refused before FFmpeg', rogueQuality.status === 400 && /quality/i.test(String(rogueQuality.body?.error ?? '')), `${rogueQuality.status} ${rogueQuality.body?.error ?? ''}`);
  const rogueEncoder = await api('/api/jobs', {
    method: 'POST',
    body: jobBody({ fileName: 'rogue-encoder', encoder: 'libx264 -i /etc/passwd' }),
  });
  check('D-04.7 an injected encoder string is refused before FFmpeg', rogueEncoder.status === 400 && /encoder/i.test(String(rogueEncoder.body?.error ?? '')), `${rogueEncoder.status} ${rogueEncoder.body?.error ?? ''}`);
  const cap = await api('/api/capabilities');
  check('D-04.7 presets and encoders are enumerated by the server', Array.isArray(cap.body?.presets) && Array.isArray(cap.body?.encoders), `${cap.body?.encoders?.length} encoders, ${cap.body?.presets?.length} presets`);

  // ── 8. output path validation ───────────────────────────────────────────
  for (const target of ['/etc', '/', '/usr/local', path.join(media, '..', 'escape')]) {
    const response = await api('/api/jobs', { method: 'POST', body: jobBody({ outputDirectory: target, fileName: `escape-${Math.random().toString(36).slice(2, 6)}` }) });
    check(`D-04.8 output directory ${target} is refused`, response.status === 400, `${response.status} ${response.body?.error ?? ''}`);
  }

  // ── 9. arbitrary file access ────────────────────────────────────────────
  const dirs = await api(`/api/dirs?path=${encodeURIComponent('/etc')}`);
  check('D-04.9 directory listing outside the roots is refused', dirs.status === 400 && dirs.body?.ok === false, `${dirs.status} ${dirs.body?.reason ?? ''}`);
  const arbitraryMix = await api('/api/jobs', { method: 'POST', body: jobBody({ mixPath: '/etc/passwd' }) });
  check('D-04.9 a mix path outside the roots is refused', arbitraryMix.status === 400 && /mixPath/i.test(String(arbitraryMix.body?.error ?? '')), `${arbitraryMix.status} ${arbitraryMix.body?.error ?? ''}`);
  // ── 10. concurrent job limitation ───────────────────────────────────────
  const racing = [];
  for (let index = 0; index < 2; index += 1) {
    racing.push(await api('/api/jobs', { method: 'POST', body: jobBody({ fileName: `race-${index}` }) }));
  }
  await new Promise((resolve) => setTimeout(resolve, 2500));
  const raceJobs = (await api('/api/jobs')).body.jobs.filter((job) => job.fileName?.startsWith('race-'));
  const running = raceJobs.filter((job) => ['preparing', 'rendering', 'encoding', 'finalizing'].includes(job.state));
  check('D-04.10 only one job runs at a time', running.length <= 1, `${raceJobs.map((job) => `${job.fileName}:${job.state}`).join(', ')}`);

  // ── 11. temporary file cleanup ──────────────────────────────────────────
  const waitAll = async (limitMs) => {
    const deadline = Date.now() + limitMs;
    while (Date.now() < deadline) {
      const jobs = (await api('/api/jobs')).body.jobs.filter((job) => job.fileName?.startsWith('race-'));
      if (jobs.every((job) => ['completed', 'failed', 'cancelled'].includes(job.state))) return jobs;
      await new Promise((resolve) => setTimeout(resolve, 800));
    }
    return (await api('/api/jobs')).body.jobs.filter((job) => job.fileName?.startsWith('race-'));
  };
  const settled = await waitAll(240_000);
  check('D-04.10 the queued job finishes after the first', settled.length === 2 && settled.every((job) => ['completed', 'failed'].includes(job.state)), settled.map((job) => job.state).join(', '));
  const leftovers = (await readdir(tempDir)).filter((entry) => entry.startsWith('job_') || entry.startsWith('cli-'));
  check('D-04.11 per-job scratch directories are removed', leftovers.length === 0, leftovers.join(', ') || 'none');
  const partials = (await readdir(outputRoot)).filter((entry) => entry.includes('.partial.mp4'));
  check('D-04.11 no partial output survives a finished job', partials.length === 0, partials.join(', ') || 'none');

  // ── 9b. download route, now that a job has produced artifacts ───────────
  const completed = (await api('/api/jobs')).body.jobs.find((job) => job.state === 'completed' && job.outputPath);
  if (completed) {
    const traversalFile = await api(`/api/jobs/${completed.id}/file/${encodeURIComponent('../../etc/passwd')}`);
    check('D-04.9 download route ignores traversal names', traversalFile.status === 404, String(traversalFile.status));
    const randomFile = await api(`/api/jobs/${completed.id}/file/passwd`);
    check('D-04.9 download route serves only its own artifacts', randomFile.status === 404, String(randomFile.status));
    const ownFile = await api(`/api/jobs/${completed.id}/file/${path.basename(completed.outputPath)}`);
    check('D-04.9 download route serves the job’s own file', ownFile.status === 200, String(ownFile.status));
  } else {
    check('D-04.9 download route (completed job available)', false, 'no completed job with artifacts');
  }

  // ── 12. a hostile web page in a real browser ─────────────────────────────
  const evilDir = await ensureDir(path.join(dir, 'evil-page'));
  await writeFile(
    path.join(evilDir, 'index.html'),
    `<!doctype html><meta charset="utf-8"><title>not ljoma</title>
<script>
window.results = [];
const target = 'http://127.0.0.1:${PORT}';
async function attempt(label, url, init) {
  try {
    const response = await fetch(url, init);
    window.results.push({ label, status: response.status, ok: response.ok });
  } catch (error) {
    window.results.push({ label, status: 0, ok: false, error: String(error) });
  }
}
(async () => {
  await attempt('health-no-token', target + '/api/health');
  await attempt('pair-from-evil', target + '/api/pair', { method: 'POST' });
  await attempt('jobs-with-stolen-token', target + '/api/jobs', { method: 'POST', headers: { 'content-type': 'application/json', 'x-ljoma-token': '${TOKEN}' }, body: '{}' });
  window.done = true;
})();
</script>`,
  );
  const evilServer = await serveStatic(evilDir, 4181);
  const browser = await chromium.launch({ executablePath: CHROMIUM, args: ['--no-sandbox', '--disable-gpu', '--mute-audio'] });
  const page = await (await browser.newContext()).newPage();
  await page.goto('http://127.0.0.1:4181/', { waitUntil: 'load' });
  await page.waitForFunction(() => window.done === true, null, { timeout: 20_000 }).catch(() => undefined);
  const pageResults = await page.evaluate(() => window.results);
  await browser.close();
  evilServer.close();
  const blocked = pageResults.filter((entry) => !entry.ok);
  check('D-04.12 a hostile page cannot reach the companion', blocked.length === pageResults.length && pageResults.length >= 2, pageResults.map((entry) => `${entry.label}:${entry.error ? 'blocked' : entry.status}`).join(', '));
  const leakage = (await api('/api/jobs')).body.jobs.filter((job) => job.name?.includes('undefined') || job.fileName === 'undefined');
  check('D-04.12 the hostile page created no job', leakage.length === 0);
} catch (error) {
  check('D-04 security run aborted', false, error instanceof Error ? error.message : String(error));
} finally {
  await stopCompanion(companion);
  const passed = results.filter((entry) => entry.ok).length;
  await writeFile(path.join(dir, 'qa-phase-security.json'), JSON.stringify({ summary: `${passed}/${results.length}`, results }, null, 2));
  console.log('', `${passed}/${results.length} security checks passed`);
  process.exitCode = passed === results.length ? 0 : 1;
}
