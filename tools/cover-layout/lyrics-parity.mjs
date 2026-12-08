#!/usr/bin/env node
/**
 * Cover Layout — Lyrics: Preview / Export parity.
 *
 * The same project, with a real LRC on the clip, is drawn twice at the same
 * second:
 *
 *   1. Chromium, through `window.__ljoma.renderAt()` — the call the Studio's
 *      preview canvas makes every animation frame;
 *   2. the companion, through `renderFrame` on its headless Skia surface — the
 *      call that writes MP4 frames.
 *
 * Reported per case: PSNR, structural PSNR, SSIM and the share of pixels a
 * person would notice, plus a preview | export | diff image. Cases cover the
 * four lyric layouts in Korean, English and Japanese, a portrait frame, a
 * mid-transition second, and a track with no LYRICS at all (the lyric layer is
 * ON and must draw nothing).
 *
 *   node tools/cover-layout/lyrics-parity.mjs [--out /workspace/downloads/ljoma-cover-lyrics]
 */

import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { existsSync, mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { CHROMIUM, LD_LIBRARY_PATH, compareImages, ensureDir, imageToRgb, run, serveStatic } from '../qa-lib.mjs';
import { ssim, writeComparison } from './compare.mjs';

process.env.LD_LIBRARY_PATH = LD_LIBRARY_PATH;

const args = process.argv.slice(2);
const readArg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};

const root = process.cwd();
const out = path.resolve(readArg('out', '/workspace/downloads/ljoma-cover-lyrics'));
const dir = await ensureDir(path.join(out, '08-parity'));
const tempDir = await ensureDir(path.join(out, 'assets', 'parity-temp'));
const mediaDir = await ensureDir(path.join(out, 'assets', 'media'));
const PORT = Number(readArg('port', '4191'));

const LRC = {
  ko: `[ti:새벽 세 시의 드라이브]
[00:00.00]창밖으로 번지는 불빛
[00:03.20]우리는 아직 깨어 있고
[00:06.40]라디오는 낮은 목소리로
[00:09.60]지나간 계절을 불러
[00:12.80]멈춘 신호등 앞에서
[00:16.00]숨을 고르는 너의 옆얼굴
[00:19.20]이 밤이 조금 더 길었으면
[00:22.40]하고 나는 생각했어
`,
  en: `[ti:Night Drive]
[00:00.00]Headlights on the empty road
[00:03.20]We are still awake, still slow
[00:06.40]The radio is a quiet voice
[00:09.60]Calling back the seasons gone
[00:12.80]At the light that will not change
[00:16.00]You take a breath beside me
[00:19.20]I wish this night were longer
[00:22.40]And I would keep on driving
`,
  ja: `[ti:夜のドライブ]
[00:00.00]窓の外ににじむ光
[00:03.20]まだ眠らない街の音
[00:06.40]ラジオは低い声で
[00:09.60]過ぎた季節を呼んでいる
[00:12.80]変わらない信号の前で
[00:16.00]息を整える君の横顔
[00:19.20]この夜がもう少し長ければと
[00:22.40]僕は思っていた
`,
};

// One audio file per language, each with its own LRC sidecar and a real album
// cover in its ID3 tag — exactly as the Studio expects them from a folder drop,
// and what makes the two paths draw the same artwork instead of an editor hint.
const coverArt = path.join(out, 'assets', 'cover.png');
if (!existsSync(coverArt)) {
  const { execFileSync } = await import('node:child_process');
  execFileSync(readArg('ffmpeg', '/workspace/.tools/ffmpeg/ffmpeg'), [
    '-y', '-loglevel', 'error',
    '-i', path.join(root, 'public/samples/backgrounds/sakura-landscape.jpg'),
    '-vf', 'crop=in_h:in_h,scale=1200:1200',
    coverArt,
  ]);
}
const media = {};
for (const language of ['ko', 'en', 'ja', 'none']) {
  const name = `lyrics-${language}.mp3`;
  await run(
    readArg('ffmpeg', '/workspace/.tools/ffmpeg/ffmpeg'),
    [
      '-y', '-loglevel', 'error',
      '-i', path.join(root, 'public/samples/audio/calm.mp3'),
      '-i', coverArt,
      '-map', '0:a', '-map', '1:v',
      '-c:a', 'copy', '-c:v', 'mjpeg', '-id3v2_version', '3',
      '-metadata:s:v', 'title=Album cover', '-metadata:s:v', 'comment=Cover (front)',
      path.join(mediaDir, name),
    ],
    // ffmpeg here is the static build from the QA toolchain
  );
  if (LRC[language]) await writeFile(path.join(mediaDir, `lyrics-${language}.lrc`), LRC[language]);
  media[language] = path.join(mediaDir, name);
}

const CASES = [
  { name: 'ko-minimal-caption', language: 'ko', preset: 'cover-left', presentation: 'minimal-caption', time: 6.4 },
  { name: 'ko-lyric-focus', language: 'ko', preset: 'center-focus', presentation: 'lyric-focus', time: 6.4 },
  { name: 'ko-scrolling', language: 'ko', preset: 'bottom-card', presentation: 'scrolling', time: 6.4 },
  { name: 'ko-cinematic', language: 'ko', preset: 'floating-frame', presentation: 'cinematic', time: 6.4 },
  { name: 'en-lyric-focus', language: 'en', preset: 'cover-left', presentation: 'lyric-focus', time: 6.4 },
  { name: 'en-scrolling', language: 'en', preset: 'center-focus', presentation: 'scrolling', time: 6.4 },
  { name: 'ja-lyric-focus', language: 'ja', preset: 'center-focus', presentation: 'lyric-focus', time: 6.4 },
  { name: 'ja-cinematic', language: 'ja', preset: 'bottom-card', presentation: 'cinematic', time: 6.4 },
  // A mid-transition second: the crossfade is part of the picture too.
  { name: 'ko-transition', language: 'ko', preset: 'center-focus', presentation: 'cinematic', time: 9.3 },
  // Portrait: the same block, stacked.
  { name: 'ko-portrait', language: 'ko', preset: 'center-focus', presentation: 'lyric-focus', time: 6.4, aspect: '9:16', width: 1080, height: 1920 },
  // No LRC on this clip at all — the lyric layer stays ON, so both paths have
  // to prove they draw nothing.
  { name: 'no-lyrics', language: 'none', preset: 'center-focus', presentation: 'lyric-focus', clipOffset: 6.4 },
];

const server = await serveStatic(path.join(root, 'dist'), PORT);
const browser = await chromium.launch({
  executablePath: CHROMIUM,
  args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--no-sandbox', '--disable-gpu'],
});
const context = await browser.newContext({ viewport: { width: 1500, height: 950 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const consoleErrors = [];
page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text());
});
page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`));

const results = [];
let failed = 0;

const studioUrl = `http://127.0.0.1:${PORT}/PKPilot0021/`;

try {
  await page.goto(studioUrl, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="preview-canvas"]');

  // The audio and its LRC sidecar must arrive in the same drop: the Studio pairs
  // them by base name, exactly as when a folder is dragged in.
  const importFiles = [];
  for (const language of ['ko', 'en', 'ja']) {
    importFiles.push(media[language], path.join(mediaDir, `lyrics-${language}.lrc`));
  }
  importFiles.push(media.none);
  await page.setInputFiles('[data-testid="import-input"]', importFiles);
  await page.waitForFunction(() => (window.__ljoma?.project?.tracks?.length ?? 0) === 4, null, { timeout: 120_000 });
  await page.setInputFiles('[data-testid="image-input"]', path.join(root, 'public/samples/backgrounds/aurora-sky.jpg'));
  await page.waitForFunction(
    () => window.__ljoma?.project?.layers?.some((layer) => layer.type === 'background-image' && String(layer.data.imageUrl ?? '').startsWith('data:')),
    null,
    { timeout: 60_000 },
  );
  // The LRC sidecars come in with the audio; a case without lyrics only hides
  // them from the clip it is about.
  const lyricCount = await page.evaluate(() => window.__ljoma.project.tracks.filter((track) => track.lyrics).length);
  if (lyricCount < 3) throw new Error(`only ${lyricCount}/3 tracks kept their LRC sidecar`);

  for (const testCase of CASES) {
    const width = testCase.width ?? 1920;
    const height = testCase.height ?? 1080;
    const time = await page.evaluate(
      ({ aspect, file, preset, presentation, offset }) => {
        const studio = window.__ljoma;
        studio.setAspect(aspect);
        studio.applyCoverPreset(preset);
        studio.applyLyricsPresentation(presentation);
        // The clip under test is found by its file name; every other clip's
        // lyrics are left alone, so the playlist stays a real playlist.
        const timeline = studio.timeline();
        const track = studio.project.tracks.find((item) => String(item.fileName).includes(file));
        const entry = timeline.clips.find((clip) => clip.id === track?.id);
        const at = (entry?.start ?? 0) + offset;
        studio.seek(at);
        return at;
      },
      {
        aspect: testCase.aspect ?? '16:9',
        file: `lyrics-${testCase.language}`,
        preset: testCase.preset,
        presentation: testCase.presentation,
        offset: testCase.time ?? testCase.clipOffset ?? 6.4,
      },
    );
    await page.waitForTimeout(500);

    const dataUrl = await page.evaluate(
      ({ at, w, h }) => {
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        window.__ljoma.renderAt(ctx, at);
        return canvas.toDataURL('image/png');
      },
      { at: time, w: width, h: height },
    );
    const previewFile = path.join(dir, `${testCase.name}-preview.png`);
    await writeFile(previewFile, Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));

    const projectJson = JSON.stringify(await page.evaluate(() => window.__ljoma.project));
    const projectFile = path.join(tempDir, `${testCase.name}.ljoma.json`);
    await writeFile(projectFile, projectJson);
    const renderFile = path.join(dir, `${testCase.name}-export.png`);
    const still = await run(
      process.execPath,
      [
        'companion/dist/companion.mjs',
        'still',
        '--project',
        projectFile,
        '--media',
        mediaDir,
        '--time',
        String(time),
        '--width',
        String(width),
        '--height',
        String(height),
        '--out',
        renderFile,
      ],
      { cwd: root },
    );
    if (still.code !== 0) throw new Error(`companion still failed for ${testCase.name}: ${still.stderr.slice(-400)}`);

    const diff = await compareImages(previewFile, renderFile, width, height);
    const [rgbA, rgbB] = await Promise.all([imageToRgb(previewFile, width, height), imageToRgb(renderFile, width, height)]);
    const structural = ssim(rgbA, rgbB, width, height);
    const compareFile = path.join(dir, `${testCase.name}-compare.png`);
    await writeComparison(compareFile, rgbA, rgbB, width, height);

    // ── the same frame without the spectrum ─────────────────────────────────
    // The visualizer's bar heights come from a *live* analysis in the Studio and
    // a cold decode in the companion, so they differ a little by nature. Taking
    // the spectrum out isolates what this work owns — the lyric block and the
    // cover type — and that number is the pass criterion; the whole-frame number
    // is reported beside it.
    const quietTime = await page.evaluate(
      ({ at, preset, presentation }) => {
        const studio = window.__ljoma;
        studio.applyCoverPreset(preset);
        studio.applyLyricsPresentation(presentation);
        // After the layout: applying a preset switches the spectrum back on.
        for (const layer of studio.project.layers) {
          if (layer.type === 'visualizer') studio.updateLayer(layer.id, { visible: false });
        }
        studio.seek(at);
        return at;
      },
      { at: time, preset: testCase.preset, presentation: testCase.presentation },
    );
    await page.waitForTimeout(450);
    const quietUrl = await page.evaluate(
      ({ at, w, h }) => {
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        window.__ljoma.renderAt(ctx, at);
        return canvas.toDataURL('image/png');
      },
      { at: quietTime, w: width, h: height },
    );
    const quietPreview = path.join(dir, `${testCase.name}-nosp-preview.png`);
    await writeFile(quietPreview, Buffer.from(quietUrl.slice(quietUrl.indexOf(',') + 1), 'base64'));
    const quietJson = JSON.stringify(await page.evaluate(() => window.__ljoma.project));
    const quietProject = path.join(tempDir, `${testCase.name}-nosp.ljoma.json`);
    await writeFile(quietProject, quietJson);
    const quietRender = path.join(dir, `${testCase.name}-nosp-export.png`);
    const quietStill = await run(
      process.execPath,
      [
        'companion/dist/companion.mjs',
        'still',
        '--project',
        quietProject,
        '--media',
        mediaDir,
        '--time',
        String(time),
        '--width',
        String(width),
        '--height',
        String(height),
        '--out',
        quietRender,
      ],
      { cwd: root },
    );
    if (quietStill.code !== 0) throw new Error(`companion still failed for ${testCase.name} (nosp): ${quietStill.stderr.slice(-400)}`);
    const quietDiff = await compareImages(quietPreview, quietRender, width, height);
    const [quietA, quietB] = await Promise.all([imageToRgb(quietPreview, width, height), imageToRgb(quietRender, width, height)]);
    const quietSsim = ssim(quietA, quietB, width, height);
    const quietCompare = path.join(dir, `${testCase.name}-nosp-compare.png`);
    await writeComparison(quietCompare, quietA, quietB, width, height);

    const ok = quietDiff.structuralPsnr >= 29 && quietDiff.changedRatio <= 0.02;
    if (!ok) failed += 1;
    results.push({
      case: testCase.name,
      width,
      height,
      presentation: testCase.presentation,
      preset: testCase.preset,
      time,
      /** Pass criterion: cover + lyric block (visualizer hidden). */
      textPsnr: quietDiff.psnr,
      textStructuralPsnr: quietDiff.structuralPsnr,
      textSsim: Math.round(quietSsim * 10000) / 10000,
      textChangedRatio: quietDiff.changedRatio,
      /** Informational: the whole frame, spectrum included. */
      psnr: diff.psnr,
      structuralPsnr: diff.structuralPsnr,
      ssim: Math.round(structural * 10000) / 10000,
      changedRatio: diff.changedRatio,
      maxChannelDiff: diff.maxChannelDiff,
      preview: path.relative(out, previewFile),
      export: path.relative(out, renderFile),
      compare: path.relative(out, compareFile),
      quietPreview: path.relative(out, quietPreview),
      quietExport: path.relative(out, quietRender),
      quietCompare: path.relative(out, quietCompare),
      ok,
    });
    console.log(
      `${ok ? 'PASS' : 'FAIL'}  ${testCase.name}  PSNR ${quietDiff.psnr} dB · 구조 ${quietDiff.structuralPsnr} dB · SSIM ${quietSsim.toFixed(4)} · changed ${(quietDiff.changedRatio * 100).toFixed(2)}%   (full frame ${diff.psnr} dB)`,
    );
  }
} finally {
  await browser.close();
  server.close();
}

mkdirSync(dir, { recursive: true });
const report = {
  generatedAt: new Date().toISOString(),
  channel: 'preview: window.__ljoma.renderAt (Chromium Canvas2D) vs export: companion still → renderFrame (Skia)',
  consoleErrors,
  results,
  passed: results.length - failed,
  total: results.length,
};
await writeFile(path.join(dir, 'lyrics-parity-report.json'), JSON.stringify(report, null, 2));
console.log(`\n${results.length - failed}/${results.length} lyric parity checks passed · console errors ${consoleErrors.length}`);
if (failed || consoleErrors.length) process.exitCode = 1;
