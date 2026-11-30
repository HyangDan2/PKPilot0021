/**
 * Shared harness for the LJÓMA final-closure QA.
 *
 * Everything here drives what ships: the built Studio (`dist/`) over http in
 * Chromium, and the Companion (`companion/dist/companion.mjs`) over its own
 * token-authenticated HTTP API — the same call the Export dialog makes.
 */

import path from 'node:path';
import { spawn } from 'node:child_process';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { Canvas, Image } from 'skia-canvas';
import { chromium, type Browser, type Page } from 'playwright-core';
import { CHROMIUM, FFMPEG, FFPROBE, LD_LIBRARY_PATH, compareImages as compareViaFfmpeg, ffprobeJson, run, serveStatic, startCompanion, stopCompanion } from '../qa-lib.mjs';

process.env.LD_LIBRARY_PATH = LD_LIBRARY_PATH;
process.env.UV_THREADPOOL_SIZE = process.env.UV_THREADPOOL_SIZE ?? '2';

export const ROOT = process.cwd();
export const OUT = path.resolve(process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : '/workspace/downloads/ljoma-final-closure-qa');
export const STUDIO_PORT = 4197;
export const COMPANION_PORT = 8797;
export const ORIGIN = `http://127.0.0.1:${STUDIO_PORT}`;
export const BASE_PATH = '/PKPilot0021/';
export const TOKEN = 'final-closure-token';

export const SRC_MEDIA = '/workspace/downloads/ljoma-rc2-qa/media';
export const AUDIO = path.join(SRC_MEDIA, 'lee-rosevere-red-danube.mp3');
export const IMAGE = path.join(SRC_MEDIA, 'vangogh-starry-night.jpg');
export const VIDEO = path.join(SRC_MEDIA, 'motion-720p30.mp4');
export const VIDEO_ALT = path.join(SRC_MEDIA, 'lujiazui-night-720p.mp4');

export const DIRS = {
  root: OUT,
  media: path.join(OUT, 'media'),
  screenshots: path.join(OUT, 'screenshots'),
  scenarios: path.join(OUT, 'scenarios'),
  frames: path.join(OUT, 'frames'),
  projects: path.join(OUT, 'projects'),
  matrix: path.join(OUT, 'matrix'),
  release: path.join(OUT, 'release'),
};

export interface Check {
  id: string;
  name: string;
  ok: boolean;
  detail: string;
  evidence?: string[];
}

export function makeChecker() {
  const checks: Check[] = [];
  const check = (id: string, name: string, ok: unknown, detail = '', evidence?: string[]) => {
    checks.push({ id, name, ok: Boolean(ok), detail: String(detail), evidence });
    console.log(`${ok ? 'PASS' : 'FAIL'}  [${id}] ${name}${detail ? `  — ${detail}` : ''}`);
    return Boolean(ok);
  };
  return { checks, check };
}

export async function prepareDirs(): Promise<void> {
  for (const dir of Object.values(DIRS)) await mkdir(dir, { recursive: true });
  for (const file of [AUDIO, IMAGE, VIDEO, VIDEO_ALT]) {
    if (!existsSync(file)) throw new Error(`missing QA media: ${file}`);
    await copyFile(file, path.join(DIRS.media, path.basename(file)));
  }
  const lrc = [
    '[ar:Lee Rosevere]',
    '[ti:Red Danube]',
    '[00:00.50]The river carries the evening',
    '[00:03.20]Under a sky of violet light',
    '[00:06.10]Every window keeps a small fire',
    '[00:09.40]And the water remembers it',
    '[00:12.80]Cross the bridge, do not hurry',
    '[00:16.00]The city is singing below',
    '[00:19.50]Somewhere a bell is counting',
    '[00:23.00]One more night, one more glow',
    '',
  ].join('\n');
  await writeFile(path.join(DIRS.media, 'lee-rosevere-red-danube.lrc'), lrc);
}

// ── studio ──────────────────────────────────────────────────────────────────

export interface Studio {
  browser: Browser;
  page: Page;
  server: { close(): void };
  consoleErrors: string[];
  close(): Promise<void>;
}

export async function openStudio(): Promise<Studio> {
  if (!existsSync(path.join(ROOT, 'dist', 'index.html'))) throw new Error('dist/ not found — run `npm run build` first');
  const server = await serveStatic(path.join(ROOT, 'dist'), STUDIO_PORT);
  const browser = await spawnRetry(() =>
    chromium.launch({
      executablePath: CHROMIUM,
      args: [
        '--autoplay-policy=no-user-gesture-required',
        '--mute-audio',
        '--no-sandbox',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        '--disable-features=AudioServiceOutOfProcess,MediaRouter,OptimizationHints,Translate',
        '--renderer-process-limit=2',
        '--js-flags=--max-old-space-size=640',
      ],
    }),
  );
  const context = await browser.newContext({ viewport: { width: 1680, height: 1000 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const consoleErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`));
  await page.goto(`${ORIGIN}${BASE_PATH}`, { waitUntil: 'networkidle' }).catch(async (error) => {
    console.log(`goto failed (${String(error).slice(0, 120)}); retrying once`);
    await page.waitForTimeout(800);
    await page.goto(`${ORIGIN}${BASE_PATH}`, { waitUntil: 'domcontentloaded' });
  });
  await page.evaluate(() => localStorage.clear());
  await page.waitForTimeout(200);
  await page.goto(`${ORIGIN}${BASE_PATH}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="preview-canvas"]');
  return {
    browser,
    page,
    server,
    consoleErrors,
    async close() {
      await browser.close().catch(() => undefined);
      server.close();
    },
  };
}

export async function projectOf(page: Page): Promise<any> {
  return page.evaluate(() => JSON.parse(JSON.stringify((window as any).__ljoma.project)));
}

export async function layerOf(page: Page, type: string, index = 0): Promise<any | null> {
  return page.evaluate(
    ({ type, index }) => {
      const layers = (window as any).__ljoma.project.layers.filter((layer: any) => layer.type === type);
      return layers[index] ? JSON.parse(JSON.stringify(layers[index])) : null;
    },
    { type, index },
  );
}

export async function selectLayer(page: Page, layerId: string): Promise<void> {
  await page.evaluate((id) => (window as any).__ljoma.selectLayer(id), layerId);
  await page.waitForTimeout(180);
}

/** Moves the playhead and lets the background <video> finish seeking. */
export async function seek(page: Page, time: number): Promise<void> {
  await page.evaluate((t) => {
    const controller = (window as any).__ljoma;
    controller.pause();
    controller.seek(t);
  }, time);
  await page.waitForTimeout(120);
  await page
    .waitForFunction(
      (t) => {
        const videos = Array.from(document.querySelectorAll('video[data-ljoma-video="true"]')) as HTMLVideoElement[];
        return videos.every((video) => video.readyState < 2 || Math.abs(video.currentTime - t) < 1.2 || t < 0.2);
      },
      time,
      { timeout: 8000 },
    )
    .catch(() => undefined);
  await page.waitForTimeout(160);
}

/** Full-resolution frame from the app's own renderer (the preview's picture). */
export async function previewFrame(page: Page, time: number, file: string): Promise<Buffer> {
  await seek(page, time);
  const dataUrl = await page.evaluate(
    ({ width, height, time }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d')!;
      (window as any).__ljoma.renderAt(ctx, time);
      return canvas.toDataURL('image/png');
    },
    { width: 1920, height: 1080, time },
  );
  const buffer = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
  await writeFile(file, buffer);
  return buffer;
}

/** A Studio screenshot with the Inspector scrolled to a section. */
export async function studioShot(page: Page, file: string): Promise<void> {
  await page.waitForTimeout(260);
  await page.screenshot({ path: file });
}

export async function inspectorShot(page: Page, file: string, testId?: string): Promise<void> {
  if (testId) await page.locator(`[data-testid="${testId}"]`).scrollIntoViewIfNeeded().catch(() => undefined);
  const inspector = page.locator('aside[aria-label="인스펙터"]');
  await inspector.scrollIntoViewIfNeeded().catch(() => undefined);
  await page.waitForTimeout(220);
  await inspector.screenshot({ path: file });
}

export async function previewShot(page: Page, file: string): Promise<void> {
  await page.waitForTimeout(220);
  await page.locator('[data-testid="preview-canvas"]').screenshot({ path: file });
}

/** Sets a range slider through its data-testid (React's input event). */
export async function setRange(page: Page, testId: string, value: number): Promise<void> {
  await page.$eval(
    `[data-testid="${testId}"]`,
    (element, next) => {
      const input = element as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, String(next));
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    },
    value,
  );
  await page.waitForTimeout(160);
}

/** Types into a labelled Inspector field (transform X/Y/W/H, rotation). */
export async function typeField(page: Page, label: string, value: string): Promise<void> {
  const field = page.getByLabel(label, { exact: true }).first();
  await field.scrollIntoViewIfNeeded().catch(() => undefined);
  await field.fill(value);
  await field.blur();
  await page.waitForTimeout(160);
}

export async function clickTestId(page: Page, testId: string): Promise<void> {
  await page.locator(`[data-testid="${testId}"]`).first().click();
  await page.waitForTimeout(200);
}

// ── companion ───────────────────────────────────────────────────────────────

export interface Companion {
  child: any;
  log: string[];
  close(): Promise<void>;
}

export async function openCompanion(): Promise<Companion> {
  const child = await spawnRetry(
    () =>
      new Promise<any>((resolve, reject) => {
        const proc = spawn(process.execPath, ['companion/dist/companion.mjs', 'serve', '--port', String(COMPANION_PORT)], {
          cwd: ROOT,
          env: {
            ...process.env,
            LJOMA_TOKEN: TOKEN,
            LJOMA_OUTPUT_ROOTS: [DIRS.root, DIRS.scenarios].join(':'),
            LJOMA_TEMP_DIR: path.join(OUT, 'tmp'),
            LJOMA_PROFILE: '0',
            LJOMA_ORIGINS: `${ORIGIN},http://localhost:${STUDIO_PORT}`,
            FFMPEG,
            FFPROBE,
            LD_LIBRARY_PATH,
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        const log: string[] = [];
        proc.stdout?.on('data', (chunk) => log.push(chunk.toString()));
        proc.stderr?.on('data', (chunk) => log.push(chunk.toString()));
        proc.on('error', reject);
        const deadline = Date.now() + 90_000;
        const poll = async (): Promise<void> => {
          if (proc.exitCode !== null) {
            reject(new Error(`companion exited early: ${log.join('').slice(-600)}`));
            return;
          }
          try {
            const response = await fetch(`http://127.0.0.1:${COMPANION_PORT}/api/health`, { headers: { 'x-ljoma-token': TOKEN } });
            if (response.ok) {
              resolve({ proc, log });
              return;
            }
          } catch {
            /* not up yet */
          }
          if (Date.now() > deadline) {
            proc.kill('SIGKILL');
            reject(new Error(`companion did not start: ${log.join('').slice(-600)}`));
            return;
          }
          setTimeout(poll, 500);
        };
        setTimeout(poll, 500);
      }),
    12,
  );
  return {
    child: child.proc,
    log: child.log,
    async close() {
      child.proc.kill('SIGTERM');
      await new Promise((resolve) => setTimeout(resolve, 800));
      if (child.proc.exitCode === null) child.proc.kill('SIGKILL');
    },
  };
}

export async function companionApi(pathname: string, init: RequestInit = {}): Promise<any> {
  const response = await fetch(`http://127.0.0.1:${COMPANION_PORT}${pathname}`, {
    ...init,
    headers: { 'content-type': 'application/json', 'x-ljoma-token': TOKEN, origin: ORIGIN, ...(init.headers ?? {}) },
  });
  const text = await response.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { raw: text };
  }
  if (!response.ok) throw new Error(`companion ${pathname} → ${response.status}: ${body?.error ?? text.slice(0, 300)}`);
  return body;
}

export interface ExportOptions {
  project: any;
  fileName: string;
  outputDirectory: string;
  from?: number;
  to?: number;
  width?: number;
  height?: number;
  fps?: number;
  quality?: 'high' | 'standard' | 'small';
}

/** Creates a render job exactly as the Export dialog does, then waits for it. */
export async function exportViaCompanion(options: ExportOptions): Promise<{ job: any; log: string[]; path: string }> {
  const width = options.width ?? 1920;
  const height = options.height ?? 1080;
  const fps = options.fps ?? 30;
  const body = {
    project: options.project,
    mediaDirectory: DIRS.media,
    settings: {
      outputDirectory: options.outputDirectory,
      fileName: options.fileName,
      preset: 'custom',
      width,
      height,
      fps,
      quality: options.quality ?? 'high',
      encoder: 'auto',
      aspectPolicy: 'fit',
      youtubePackage: false,
      thumbnailTime: null,
      description: 'LJÓMA final closure QA',
      copyright: 'HD2Lab QA',
      segment: options.from !== undefined && options.to !== undefined ? { startSeconds: options.from, endSeconds: options.to } : null,
    },
  };
  const created = await spawnRetry(() => companionApi('/api/jobs', { method: 'POST', body: JSON.stringify(body) }));
  const id = created.job.id as string;
  const deadline = Date.now() + 15 * 60 * 1000;
  let job = created.job;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 700));
    const polled = await companionApi(`/api/jobs/${id}`);
    job = polled.job;
    if (job.state === 'completed' || job.state === 'failed' || job.state === 'cancelled') break;
  }
  return { job, log: job.log ?? [], path: job.outputPath ?? path.join(options.outputDirectory, `${options.fileName}.mp4`) };
}

export async function companionStill(projectFile: string, time: number, file: string): Promise<Buffer> {
  const result = await spawnRetry(() =>
    runTimed(
      process.execPath,
      [path.join(ROOT, 'companion/dist/companion.mjs'), 'still', '--project', projectFile, '--media', DIRS.media, '--time', String(time), '--out', file],
      240_000,
    ),
  );
  if (result.code !== 0) throw new Error(`companion still failed: ${result.stderr.slice(-600)}`);
  return readFile(file);
}

/**
 * Retries a spawn the host refused for lack of process slots.
 * The QA container shares a 256-process budget with other work on the machine,
 * so `EAGAIN` says "not now", not "never".
 */
export async function spawnRetry<T>(action: () => Promise<T>, attempts = 10): Promise<T> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await action();
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? `${error.message} ${(error as NodeJS.ErrnoException).code ?? ''}` : String(error);
      if (!/EAGAIN|spawn/i.test(message)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1500 + attempt * 700));
    }
  }
  throw lastError;
}

/**
 * Runs a command with an error listener and a hard timeout.
 * A spawn the host refuses arrives as an `error` event, which the shared helper
 * does not watch; without this a refused fork would leave the harness waiting
 * forever for a `close` that never comes.
 */
export function runTimed(bin: string, args: string[], timeoutMs = 180_000, options: { env?: NodeJS.ProcessEnv; cwd?: string } = {}) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(bin, args, { cwd: options.cwd ?? ROOT, env: options.env ?? { ...process.env, FFMPEG, FFPROBE, LD_LIBRARY_PATH } });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`timeout after ${timeoutMs} ms: ${path.basename(bin)} ${args.slice(0, 3).join(' ')}`));
    }, timeoutMs);
    child.stdout?.on('data', (chunk) => (stdout += chunk.toString()));
    child.stderr?.on('data', (chunk) => (stderr += chunk.toString()));
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}

/** One decoded frame of a video, written as PNG. */
export async function extractFrame(videoFile: string, time: number, file: string): Promise<void> {
  const result = await spawnRetry(() =>
    runTimed('/workspace/.tools/ffmpeg/ffmpeg', ['-y', '-v', 'error', '-ss', String(time), '-i', videoFile, '-frames:v', '1', file], 120_000),
  );
  if (result.code !== 0) throw new Error(`frame extraction failed: ${result.stderr.slice(-400)}`);
}

export async function probe(file: string): Promise<any> {
  return ffprobeJson(file);
}

// ── pixels without spawning FFmpeg ──────────────────────────────────────────
// The QA container shares a small process budget with the rest of the host, so
// image maths is done in-process on the same Skia rasteriser the renderer uses.

const pixelCache = new Map<string, Buffer>();

export async function rgbOf(file: string, width = 480, height = 270): Promise<Buffer> {
  const key = `${file}@${width}x${height}`;
  const hit = pixelCache.get(key);
  if (hit) return hit;
  const image = new Image();
  image.src = await readFile(file);
  const canvas = new Canvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0, width, height);
  const rgba = canvas.toBufferSync('raw') as Buffer;
  const rgb = Buffer.alloc(width * height * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
    rgb[j] = rgba[i];
    rgb[j + 1] = rgba[i + 1];
    rgb[j + 2] = rgba[i + 2];
  }
  if (pixelCache.size > 6) pixelCache.delete(pixelCache.keys().next().value as string);
  pixelCache.set(key, rgb);
  return rgb;
}

/** Mean luminance of an image file (0–255). */
export async function meanLuma(file: string, width = 480, height = 270): Promise<number> {
  const rgb = await rgbOf(file, width, height);
  let sum = 0;
  for (let i = 0; i < rgb.length; i += 3) sum += 0.2126 * rgb[i] + 0.7152 * rgb[i + 1] + 0.0722 * rgb[i + 2];
  return sum / (rgb.length / 3);
}

/** Mean absolute neighbour difference — a cheap "detail" measure. */
export async function detailEnergy(file: string, width = 480, height = 270): Promise<number> {
  const rgb = await rgbOf(file, width, height);
  let sum = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const at = (xx: number, yy: number) => rgb[(yy * width + xx) * 3];
      sum += Math.abs(at(x, y) - at(x + 1, y)) + Math.abs(at(x, y) - at(x, y + 1));
      count += 1;
    }
  }
  return sum / Math.max(1, count);
}

/** RGB at a normalised point of an image. */
export async function pixelAt(file: string, u: number, v: number, width = 960, height = 540): Promise<[number, number, number]> {
  const rgb = await rgbOf(file, width, height);
  const x = Math.min(width - 1, Math.max(0, Math.round(u * (width - 1))));
  const y = Math.min(height - 1, Math.max(0, Math.round(v * (height - 1))));
  const index = (y * width + x) * 3;
  return [rgb[index], rgb[index + 1], rgb[index + 2]];
}

function blurRgb(buffer: Buffer, width: number, height: number): Buffer {
  const out = Buffer.alloc(buffer.length);
  const at = (x: number, y: number, c: number) => buffer[(y * width + x) * 3 + c];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      for (let c = 0; c < 3; c += 1) {
        let sum = 0;
        let n = 0;
        for (let dy = -1; dy <= 1; dy += 1) {
          const yy = y + dy;
          if (yy < 0 || yy >= height) continue;
          for (let dx = -1; dx <= 1; dx += 1) {
            const xx = x + dx;
            if (xx < 0 || xx >= width) continue;
            sum += at(xx, yy, c);
            n += 1;
          }
        }
        out[(y * width + x) * 3 + c] = sum / n;
      }
    }
  }
  return out;
}

function metrics(a: Buffer, b: Buffer) {
  const length = Math.min(a.length, b.length);
  let sumSq = 0;
  let changed = 0;
  let maxDiff = 0;
  for (let i = 0; i < length; i += 3) {
    const dr = a[i] - b[i];
    const dg = a[i + 1] - b[i + 1];
    const db = a[i + 2] - b[i + 2];
    const worst = Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db));
    if (worst > maxDiff) maxDiff = worst;
    if (worst > 8) changed += 1;
    sumSq += dr * dr + dg * dg + db * db;
  }
  const pixels = Math.floor(length / 3);
  const mse = length ? sumSq / length : Number.NaN;
  const psnr = mse === 0 ? 99 : 10 * Math.log10((255 * 255) / mse);
  return {
    psnr: Math.round(psnr * 100) / 100,
    changedRatio: Math.round((changed / Math.max(1, pixels)) * 10000) / 10000,
    maxChannelDiff: maxDiff,
    meanAbsDiff: Math.round(Math.sqrt(mse) * 1000) / 1000,
  };
}

/** Two pictures compared at a common size, with and without a 3×3 blur. */
export async function compareImages(fileA: string, fileB: string, width: number, height: number): Promise<any> {
  const [a, b] = await Promise.all([rgbOf(fileA, width, height), rgbOf(fileB, width, height)]);
  const raw = metrics(a, b);
  const blurred = metrics(blurRgb(a, width, height), blurRgb(b, width, height));
  return { width, height, ...raw, structuralPsnr: blurred.psnr, structuralChangedRatio: blurred.changedRatio };
}

export { FFMPEG, FFPROBE };
