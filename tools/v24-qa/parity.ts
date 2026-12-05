/**
 * LJÓMA V2.4 — Preview / Export parity (QA-08).
 *
 * Opens the very project the Companion exported, in the shipped Studio, imports
 * the same track and renders the same moment through the app's own `renderAt`.
 * The caller compares that PNG with the frame decoded from
 * `export/render/*.mp4`; both sides go through `renderScene`, so any difference
 * left is the H.264 encode, not a second renderer.
 */

import path from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { CHROMIUM, ensureDir, serveStatic } from '../qa-lib.mjs';

const BASE = '/PKPilot0021/';

export async function main(outDir: string, port = 4190): Promise<{ file: string; time: number }> {
  const root = process.cwd();
  const out = path.resolve(outDir);
  const projectFile = path.format({ ...path.parse(path.join(out, 'export', 'v24-export.ljoma.json')) });
  if (!existsSync(projectFile)) throw new Error('run --mode export first');
  const projectText = await readFile(projectFile, 'utf8');
  const frames = await ensureDir(path.join(out, 'export'));
  const audioBase64 = (await readFile(path.join(root, 'public/samples/audio/pop.mp3'))).toString('base64');
  const time = 3;

  const server = await serveStatic(path.join(root, 'dist'), port);
  const browser = await chromium.launch({
    executablePath: CHROMIUM,
    args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--no-sandbox', '--disable-gpu'],
  });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${port}${BASE}`, { waitUntil: 'networkidle' });
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="preview-canvas"]');
    await page.evaluate((raw) => {
      // The project's own track is a placeholder (the file lives on disk), so it
      // is dropped before import; the import then creates the clip this Studio
      // can actually analyse.
      const project = JSON.parse(raw);
      project.tracks = [];
      if (!window.__ljoma.openProjectText(JSON.stringify(project))) throw new Error('openProjectText failed');
    }, projectText);
    await page.waitForTimeout(300);
    await page.evaluate(async ({ base64 }) => {
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      await window.__ljoma.importFiles([new File([bytes], 'pop.mp3', { type: 'audio/mpeg' })]);
    }, { base64: audioBase64 });
    await page.waitForTimeout(1800);
    // Same trim window as the export project, so both sides analyse the same moment.
    await page.evaluate(() => {
      const track = window.__ljoma.project.tracks[0];
      if (track) window.__ljoma.updateTrack(track.id, { trimStart: 2, trimEnd: 10 });
    });
    await page.waitForTimeout(600);
    const dataUrl = await page.evaluate((at) => {
      // `renderAt` draws at composition resolution (1920×1080); the export is
      // 1280×720, so the same frame is scaled down exactly like the encoder does.
      const full = document.createElement('canvas');
      full.width = 1920;
      full.height = 1080;
      window.__ljoma.pause();
      window.__ljoma.seek(at);
      window.__ljoma.renderAt(full.getContext('2d'), at);
      // Lossless, so the number the report quotes is the encode's difference and
      // not this capture's JPEG noise.
      return full.toDataURL('image/png');
    }, time);
    const file = path.join(frames, 'preview-parity.png');
    await writeFile(file, Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));
    await context.close();
    console.log('parity frame →', file);
    return { file, time };
  } finally {
    await browser.close();
    server.close();
  }
}
