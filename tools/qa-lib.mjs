#!/usr/bin/env node
/**
 * Shared harness for the Phase C QA scripts.
 *
 * Starts exactly what a person would have running — the built Studio on a local
 * port and the Rendering Companion beside it — then gives the scripts helpers to
 * drive the UI, compare pixels and read the produced files back.
 */

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, mkdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

export const CHROMIUM = process.env.CHROMIUM_PATH ?? '/workspace/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome';
export const FFMPEG = process.env.FFMPEG ?? '/workspace/.tools/ffmpeg/ffmpeg';
export const FFPROBE = process.env.FFPROBE ?? '/workspace/.tools/ffmpeg/ffprobe';
export const LD_LIBRARY_PATH =
  process.env.LD_LIBRARY_PATH ??
  '/workspace/.tools/chromedeps/usr/lib/x86_64-linux-gnu:/workspace/.tools/chromedeps/usr/lib';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

/** Serves dist/ (or any folder) on 127.0.0.1. */
export async function serveStatic(root, port) {
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    // Vite builds with base '/PKPilot0021/'; serve that prefix from the dist root.
    const pathname = url.pathname.startsWith('/PKPilot0021/') ? url.pathname.slice('/PKPilot0021'.length) : url.pathname;
    let file = path.join(root, decodeURIComponent(pathname));
    if (!file.startsWith(root)) {
      response.writeHead(403).end();
      return;
    }
    try {
      const info = await stat(file).catch(() => null);
      if (!info || info.isDirectory()) file = path.join(root, 'index.html');
      const body = await readFile(file);
      response.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' });
      response.end(body);
    } catch {
      response.writeHead(404).end('not found');
    }
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return server;
}

/** Starts the companion as a child process and waits for its port. */
export async function startCompanion({ port, token, outputRoots, tempDir, cwd, extraEnv = {} }) {
  const child = spawn(process.execPath, ['companion/dist/companion.mjs', 'serve', '--port', String(port)], {
    cwd,
    env: {
      ...process.env,
      LJOMA_TOKEN: token,
      LJOMA_OUTPUT_ROOTS: outputRoots.join(':'),
      LJOMA_TEMP_DIR: tempDir,
      LJOMA_PROFILE: process.env.LJOMA_PROFILE ?? '0',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const log = [];
  child.stdout.on('data', (chunk) => log.push(chunk.toString()));
  child.stderr.on('data', (chunk) => log.push(chunk.toString()));
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`, { headers: { 'x-ljoma-token': token } });
      if (response.ok) return { child, log };
    } catch {
      /* not up yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  throw new Error(`companion did not start:\n${log.join('')}`);
}

export async function stopCompanion(companion) {
  if (!companion) return;
  companion.child.kill('SIGTERM');
  await new Promise((resolve) => setTimeout(resolve, 800));
  if (companion.child.exitCode === null) companion.child.kill('SIGKILL');
}

export function run(bin, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(bin, args, { ...options, env: { ...process.env, LD_LIBRARY_PATH } });
    // Raw video arrives on stdout, so chunks are collected as Buffers and only
    // decoded as text at the end; string concatenation would corrupt pixels.
    const chunks = [];
    let stderr = '';
    child.stdout?.on('data', (chunk) => chunks.push(chunk));
    child.stderr?.on('data', (chunk) => (stderr += chunk.toString()));
    child.on('close', (code) => {
      const buffer = Buffer.concat(chunks);
      resolve({ code, stdout: buffer.toString('utf8'), stdoutBuffer: buffer, stderr });
    });
  });
}

export async function ffprobeJson(file) {
  const result = await run(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]);
  if (result.code !== 0) throw new Error(`ffprobe failed: ${result.stderr.slice(-400)}`);
  return JSON.parse(result.stdout);
}

/** Decodes any image to raw RGB24 at the requested size. */
export async function imageToRgb(file, width, height) {
  const result = await run(FFMPEG, [
    '-v', 'error', '-i', file,
    '-vf', `scale=${width}:${height}:flags=bilinear`,
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1',
  ]);
  if (result.code !== 0) throw new Error(`decode ${file} failed: ${result.stderr.slice(-300)}`);
  return result.stdoutBuffer;
}

/**
 * Compares two images at a common size.
 *
 * Reported separately because they answer different questions: PSNR says how far
 * the pixels are, `changedRatio` says how much of the frame a person would see
 * differ at all (a threshold of 8/255 hides rasteriser noise).
 */
/** One box-blur pass (radius 1) — removes single-pixel rasteriser noise. */
function blurRgb(buffer, width, height) {
  const out = Buffer.alloc(buffer.length);
  const at = (x, y, c) => buffer[((y * width + x) * 3) + c];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      for (let c = 0; c < 3; c += 1) {
        let sum = 0;
        let count = 0;
        for (let dy = -1; dy <= 1; dy += 1) {
          const yy = y + dy;
          if (yy < 0 || yy >= height) continue;
          for (let dx = -1; dx <= 1; dx += 1) {
            const xx = x + dx;
            if (xx < 0 || xx >= width) continue;
            sum += at(xx, yy, c);
            count += 1;
          }
        }
        out[(y * width + x) * 3 + c] = sum / count;
      }
    }
  }
  return out;
}

function metrics(a, b) {
  const length = Math.min(a.length, b.length);
  let sumSq = 0;
  let changed = 0;
  let maxDiff = 0;
  const pixels = Math.floor(length / 3);
  for (let i = 0; i < length; i += 3) {
    const dr = a[i] - b[i];
    const dg = a[i + 1] - b[i + 1];
    const db = a[i + 2] - b[i + 2];
    const worst = Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db));
    if (worst > maxDiff) maxDiff = worst;
    if (worst > 8) changed += 1;
    sumSq += dr * dr + dg * dg + db * db;
  }
  const mse = length ? sumSq / length : Number.NaN;
  const psnr = mse === 0 ? 99 : 10 * Math.log10((255 * 255) / mse);
  return {
    psnr: Math.round(psnr * 100) / 100,
    changedRatio: Math.round((changed / Math.max(1, pixels)) * 10000) / 10000,
    maxChannelDiff: maxDiff,
    meanAbsDiff: Math.round(Math.sqrt(mse) * 1000) / 1000,
  };
}

/**
 * Compares two images at a common size.
 *
 * Two numbers, because they answer different questions:
 *  - raw PSNR/changedRatio: what a person sees, including text rasterisation;
 *  - `structuralPsnr`: the same after a 3×3 box blur, which removes the 1-pixel
 *    antialiasing difference between two Skia builds and leaves layout,
 *    composition and layer placement — the things C-09 actually asks about.
 */
export async function compareImages(fileA, fileB, width, height) {
  const [a, b] = await Promise.all([imageToRgb(fileA, width, height), imageToRgb(fileB, width, height)]);
  const raw = metrics(a, b);
  const blurred = metrics(blurRgb(a, width, height), blurRgb(b, width, height));
  return {
    width,
    height,
    ...raw,
    structuralPsnr: blurred.psnr,
    structuralChangedRatio: blurred.changedRatio,
  };
}

export function report(results, out) {
  const lines = [];
  let passed = 0;
  for (const entry of results) {
    lines.push(`${entry.ok ? 'PASS' : 'FAIL'}  ${entry.name}${entry.detail ? `  — ${entry.detail}` : ''}`);
    if (entry.ok) passed += 1;
  }
  const summary = `${passed}/${results.length} checks passed`;
  lines.push('', summary);
  const text = lines.join('\n');
  console.log(text);
  return { text, summary, passed, total: results.length };
}

export async function ensureDir(dir) {
  await mkdir(dir, { recursive: true });
  return dir;
}

export function exists(file) {
  return existsSync(file);
}
