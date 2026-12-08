#!/usr/bin/env node
/**
 * E2E production test — 마산만 겨울 풍경 (Winter at Masan Bay).
 *
 * Builds the project from the owner's own assets (LRC, WAV with artwork inside,
 * album cover JPG), renders the whole song through the shipping export pipeline
 * (companion `render` → `renderFrame` → Skia → FFmpeg), verifies the file with
 * ffprobe, takes delivery screenshots out of the finished MP4, and measures
 * Preview (Chromium `renderAt`) vs Export (companion `still`) agreement.
 *
 *   node tools/cover-layout/masan-e2e.mjs \
 *     --lrc   ../../attachments/2026-12-08/test.lrc-*.lrc \
 *     --wav   "../../attachments/2026-12-08/마산만 … .wav" \
 *     --cover ../../attachments/2026-12-08/B2351917-*.jpg \
 *     --out   /workspace/downloads/ljoma-masan-e2e
 */

import path from 'node:path';
import { copyFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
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
const out = path.resolve(readArg('out', '/workspace/downloads/ljoma-masan-e2e'));
const assetsDir = await ensureDir(path.join(out, 'assets'));
const mediaDir = await ensureDir(path.join(assetsDir, 'media'));
const shotsDir = await ensureDir(path.join(out, 'screenshots'));
const parityDir = await ensureDir(path.join(out, 'parity'));
const ffmpeg = readArg('ffmpeg', '/workspace/.tools/ffmpeg/ffmpeg');
const ffprobe = readArg('ffprobe', '/workspace/.tools/ffmpeg/ffprobe');

const lrcPath = readArg('lrc');
const wavPath = readArg('wav');
const coverPath = readArg('cover');
for (const [name, value] of Object.entries({ lrc: lrcPath, wav: wavPath, cover: coverPath })) {
  if (!value || !existsSync(value)) throw new Error(`missing --${name} asset: ${value}`);
}

// ── media: the owner's WAV under a plain file name, its LRC beside it ──────
// The media the project points at. The Studio's vendored metadata parser reads
// artwork from MP3/ID3 and MP4, but not from a WAV's ID3 chunk or a FLAC picture
// block, so the song is carried as a 320 kbps MP3 of the same PCM — lossy once,
// against the AAC the MP4 carries anyway, and artwork that both paths can see.
const audioName = readArg('media-file', 'masan-bay.mp3');
const audioPath = path.join(mediaDir, audioName);
if (!existsSync(audioPath)) {
  execFileSync(ffmpeg, [
    '-y', '-v', 'error',
    '-i', wavPath,
    '-i', coverPath,
    '-map', '0:a', '-map', '1:v',
    '-c:a', 'libmp3lame', '-b:a', '320k', '-c:v', 'copy',
    '-id3v2_version', '3',
    '-metadata', 'title=마산만 겨울 풍경 (Winter at Masan Bay)',
    '-metadata', 'artist=Hyangdani',
    '-metadata', 'album=HD2Lab Records · Special Single',
    '-metadata', 'date=2026',
    '-metadata:s:v', 'title=Album cover',
    '-metadata:s:v', 'comment=Cover (front)',
    audioPath,
  ]);
}
await copyFile(lrcPath, path.join(mediaDir, 'masan-bay.lrc'));
await copyFile(coverPath, path.join(assetsDir, 'album-cover.jpg'));

const probe = JSON.parse(
  execFileSync(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', audioPath]).toString(),
);
const audioStream = probe.streams.find((stream) => stream.codec_type === 'audio');
const artStream = probe.streams.find((stream) => stream.codec_type === 'video');
const durationSeconds = Number(probe.format.duration);
const source = {
  file: path.basename(wavPath),
  durationSeconds,
  codec: audioStream?.codec_name,
  container: probe.format.format_name,
  sampleRate: Number(audioStream?.sample_rate),
  channels: Number(audioStream?.channels),
  embeddedArtwork: Boolean(artStream),
  bytes: Number(probe.format.size),
};
console.log(`source: ${source.durationSeconds.toFixed(3)}s ${source.codec} ${source.sampleRate}Hz ${source.channels}ch · artwork ${source.embeddedArtwork}`);

// ── project ───────────────────────────────────────────────────────────────
const bundleDir = path.join(root, '.qa-cache');
mkdirSync(bundleDir, { recursive: true });
const bundle = path.join(bundleDir, 'masan-project.mjs');
await build({
  entryPoints: [path.join(root, 'tools/cover-layout/masan-project.ts')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  outfile: bundle,
  external: ['skia-canvas'],
  logLevel: 'warning',
});
const builder = await import(pathToFileURL(bundle).href);
const lrc = await import('node:fs').then((fs) => fs.readFileSync(lrcPath, 'utf8'));
const project = builder.buildMasanProject({
  audioFileName: audioName,
  codec: source.codec,
  container: source.container,
  lrc,
  durationSeconds,
  sampleRate: source.sampleRate,
  channels: source.channels,
});
const projectPath = path.join(out, 'masan-bay.ljoma.json');
await writeFile(projectPath, JSON.stringify(project, null, 2));
console.log(`project: ${path.relative(root, projectPath)} (${project.layers.length} layers)`);

// ── the export itself: the companion, frame by frame, H.264 / AAC ─────────
// Stages, so a three-minute render and a parity run can each finish inside one
// shell call: `--stage render` (project + MP4 + ffprobe + screenshots),
// `--stage parity`, `--stage stills`, or `all` in one go.
const stage = readArg('stage', 'all');
const wantRender = stage === 'all' || stage === 'render';
const wantParity = stage === 'all' || stage === 'parity';
const stillTimes = builder.SHOT_TIMES.map((shot) => shot.time);
if (stage === 'stills') {
  // A fast look before committing to a three-minute render: the same project
  // through the same companion still path the export uses.
  for (const time of stillTimes) {
    const file = path.join(shotsDir, `render-${String(time).replace('.', '_')}s.png`);
    const result = await run(
      process.execPath,
      ['companion/dist/companion.mjs', 'still', '--project', projectPath, '--media', mediaDir, '--time', String(time), '--width', '1920', '--height', '1080', '--out', file],
      { cwd: root },
    );
    if (result.code !== 0) throw new Error(`still failed: ${result.stderr.slice(-400)}`);
    console.log(`still ${time}s → ${path.relative(out, file)}`);
  }
  process.exit(0);
}

const mp4 = path.join(out, 'masan-bay-e2e-1080p.mp4');
const renderStart = Date.now();
const renderResult = wantRender ? await run(
  process.execPath,
  [
    'companion/dist/companion.mjs',
    'render',
    '--project',
    projectPath,
    '--media',
    mediaDir,
    '--out',
    out,
    '--preset',
    'youtube-standard',
    '--width',
    '1920',
    '--height',
    '1080',
    '--fps',
    '30',
    '--quality',
    'high',
    '--name',
    'masan-bay-e2e-1080p',
  ],
  { cwd: root },
) : { code: 0 };
if (renderResult.code !== 0) throw new Error(`render failed: ${renderResult.stderr.slice(-800)}`);
if (wantRender && !existsSync(mp4)) throw new Error(`render finished without ${mp4}`);
const renderSeconds = wantRender ? (Date.now() - renderStart) / 1000 : 0;
console.log(`render: ${renderSeconds.toFixed(1)}s → ${path.relative(root, mp4)}`);

// ── ffprobe verification of the delivered file ────────────────────────────
const verify = JSON.parse(execFileSync(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', mp4]).toString());
const video = verify.streams.find((stream) => stream.codec_type === 'video');
const audio = verify.streams.find((stream) => stream.codec_type === 'audio');
const [num, den] = String(video?.r_frame_rate ?? '0/1').split('/').map(Number);
const output = {
  file: path.basename(mp4),
  bytes: Number(verify.format.size),
  durationSeconds: Number(verify.format.duration),
  container: verify.format.format_name,
  video: {
    codec: video?.codec_name,
    profile: video?.profile,
    width: video?.width,
    height: video?.height,
    fps: den ? Math.round((num / den) * 100) / 100 : null,
    pixelFormat: video?.pix_fmt,
    frames: video?.nb_frames ? Number(video.nb_frames) : null,
    bitrate: Number(video?.bit_rate ?? 0),
  },
  audio: {
    codec: audio?.codec_name,
    sampleRate: Number(audio?.sample_rate),
    channels: Number(audio?.channels),
    bitrate: Number(audio?.bit_rate ?? 0),
  },
};
const durationDrift = Math.abs(output.durationSeconds - durationSeconds);
console.log(
  `verify: ${output.video.codec} ${output.video.width}x${output.video.height} ${output.video.fps}fps · ${output.audio.codec} ${output.audio.sampleRate}Hz · ${output.durationSeconds.toFixed(3)}s (drift ${durationDrift.toFixed(3)}s)`,
);

// ── delivery screenshots, out of the finished MP4 ─────────────────────────
const shots = [];
for (const shot of existsSync(mp4) ? builder.SHOT_TIMES : []) {
  const file = path.join(shotsDir, `shot-${String(shot.time).replace('.', '_')}s.png`);
  execFileSync(ffmpeg, ['-y', '-v', 'error', '-ss', String(shot.time), '-i', mp4, '-frames:v', '1', file]);
  shots.push({ time: shot.time, note: shot.note, file: path.relative(out, file) });
}

// ── preview / export parity on the delivered project ──────────────────────
const PORT = Number(readArg('port', '4193'));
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
const parity = [];
if (wantParity) try {
  await page.goto(`http://127.0.0.1:${PORT}/PKPilot0021/`, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="preview-canvas"]');
  await page.evaluate((json) => window.__ljoma.openProjectText(json), JSON.stringify(project));
  await page.waitForTimeout(600);
  if (await page.evaluate(() => window.__ljoma.project.tracks.some((track) => track.missing))) {
    await page.setInputFiles('[data-testid="relink-input"]', audioPath);
    await page.waitForFunction(() => window.__ljoma.project.tracks.every((track) => !track.missing), null, { timeout: 120_000 });
  }

  for (const time of [20.5, 44.0, 103.5]) {
    await page.evaluate((t) => window.__ljoma.seek(t), time);
    await page.waitForTimeout(600);
    const dataUrl = await page.evaluate(
      ({ at }) => {
        const canvas = document.createElement('canvas');
        canvas.width = 1920;
        canvas.height = 1080;
        const ctx = canvas.getContext('2d');
        window.__ljoma.renderAt(ctx, at);
        return canvas.toDataURL('image/png');
      },
      { at: time },
    );
    const previewFile = path.join(parityDir, `t${String(time).replace('.', '_')}-preview.png`);
    await writeFile(previewFile, Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));
    const exportFile = path.join(parityDir, `t${String(time).replace('.', '_')}-export.png`);
    const still = await run(
      process.execPath,
      [
        'companion/dist/companion.mjs',
        'still',
        '--project',
        projectPath,
        '--media',
        mediaDir,
        '--time',
        String(time),
        '--width',
        '1920',
        '--height',
        '1080',
        '--out',
        exportFile,
      ],
      { cwd: root },
    );
    if (still.code !== 0) throw new Error(`still failed: ${still.stderr.slice(-400)}`);
    const diff = await compareImages(previewFile, exportFile, 1920, 1080);
    const [a, b] = await Promise.all([imageToRgb(previewFile, 1920, 1080), imageToRgb(exportFile, 1920, 1080)]);
    const structural = ssim(a, b, 1920, 1080);
    const compareFile = path.join(parityDir, `t${String(time).replace('.', '_')}-compare.png`);
    await writeComparison(compareFile, a, b, 1920, 1080);

    // The spectrum's bar heights come from a live analysis here and a cold
    // decode in the companion, so the same frame without the spectrum and the
    // dust isolates the cover, the type and the lyric block.
    await page.evaluate(({ at }) => {
      for (const layer of window.__ljoma.project.layers) {
        if (layer.type === 'visualizer' || layer.type === 'vfx') window.__ljoma.updateLayer(layer.id, { visible: false });
      }
      window.__ljoma.seek(at);
    }, { at: time });
    await page.waitForTimeout(450);
    const quietUrl = await page.evaluate(
      ({ at }) => {
        const canvas = document.createElement('canvas');
        canvas.width = 1920;
        canvas.height = 1080;
        const ctx = canvas.getContext('2d');
        window.__ljoma.renderAt(ctx, at);
        return canvas.toDataURL('image/png');
      },
      { at: time },
    );
    const quietPreview = path.join(parityDir, `t${String(time).replace('.', '_')}-layout-preview.png`);
    await writeFile(quietPreview, Buffer.from(quietUrl.slice(quietUrl.indexOf(',') + 1), 'base64'));
    const quietProject = path.join(parityDir, `t${String(time).replace('.', '_')}-layout.ljoma.json`);
    await writeFile(quietProject, JSON.stringify(await page.evaluate(() => window.__ljoma.project)));
    const quietExport = path.join(parityDir, `t${String(time).replace('.', '_')}-layout-export.png`);
    const quietStill = await run(
      process.execPath,
      ['companion/dist/companion.mjs', 'still', '--project', quietProject, '--media', mediaDir, '--time', String(time), '--width', '1920', '--height', '1080', '--out', quietExport],
      { cwd: root },
    );
    if (quietStill.code !== 0) throw new Error(`still failed (layout): ${quietStill.stderr.slice(-400)}`);
    const layoutDiff = await compareImages(quietPreview, quietExport, 1920, 1080);
    const [qa, qb] = await Promise.all([imageToRgb(quietPreview, 1920, 1080), imageToRgb(quietExport, 1920, 1080)]);
    const layoutSsim = ssim(qa, qb, 1920, 1080);
    // Back to the delivered frame for the next timestamp.
    await page.evaluate(({ at }) => {
      for (const layer of window.__ljoma.project.layers) {
        if (layer.type === 'visualizer' || layer.type === 'vfx') window.__ljoma.updateLayer(layer.id, { visible: true });
      }
      window.__ljoma.seek(at);
    }, { at: time });

    parity.push({
      time,
      psnr: diff.psnr,
      structuralPsnr: diff.structuralPsnr,
      ssim: Math.round(structural * 10000) / 10000,
      changedRatio: diff.changedRatio,
      layoutPsnr: layoutDiff.psnr,
      layoutStructuralPsnr: layoutDiff.structuralPsnr,
      layoutSsim: Math.round(layoutSsim * 10000) / 10000,
      layoutChangedRatio: layoutDiff.changedRatio,
      preview: path.relative(out, previewFile),
      export: path.relative(out, exportFile),
      compare: path.relative(out, compareFile),
    });
    console.log(
      `  layout-only t=${time}s  PSNR ${layoutDiff.psnr} dB · 구조 ${layoutDiff.structuralPsnr} dB · SSIM ${layoutSsim.toFixed(4)} · changed ${(layoutDiff.changedRatio * 100).toFixed(2)}%`,
    );
    console.log(
      `parity t=${time}s  PSNR ${diff.psnr} dB · 구조 ${diff.structuralPsnr} dB · SSIM ${structural.toFixed(4)} · changed ${(diff.changedRatio * 100).toFixed(2)}%`,
    );
  }
} finally {
  await browser.close();
  server.close();
}

// ── report ────────────────────────────────────────────────────────────────
const report = {
  generatedAt: new Date().toISOString(),
  title: '마산만 겨울 풍경 (Winter at Masan Bay) — Lyrics Video',
  source,
  project: path.relative(out, projectPath),
  output,
  durationDriftSeconds: Number(durationDrift.toFixed(3)),
  renderSeconds: Number(renderSeconds.toFixed(1)),
  shots,
  parity,
  consoleErrors,
};
await writeFile(path.join(out, 'e2e-report.json'), JSON.stringify(report, null, 2));
await writeFile(
  path.join(out, 'README.md'),
  `# 마산만 겨울 풍경 (Winter at Masan Bay) — Lyrics Video

LJÓMA E2E production test. Rendered through the shipping export pipeline
(Companion → \`renderFrame\` → Skia → FFmpeg), project re-openable in the Studio.

| | |
| --- | --- |
| Video | \`${output.file}\` |
| Container | ${output.container} · ${output.video.codec} ${output.video.width}×${output.video.height} ${output.video.fps}fps · ${output.audio.codec} ${output.audio.sampleRate}Hz ${output.audio.channels}ch |
| Duration | ${output.durationSeconds.toFixed(3)} s (source ${source.durationSeconds.toFixed(3)} s, drift ${durationDrift.toFixed(3)} s) |
| Size | ${(output.bytes / 1024 / 1024).toFixed(1)} MiB |
| Project | \`${path.basename(projectPath)}\` (${project.layers.length} layers) |
| Render time | ${renderSeconds ? `${renderSeconds.toFixed(1)} s (one pass)` : 'segmented — `tools/cover-layout/masan-render.mjs` (4 × ~58 s) + one AAC mux'} |

## Screenshots (frames of the delivered MP4)

${shots.map((shot) => `- \`${shot.file}\` — ${shot.time}s · ${shot.note}`).join('\n')}

## Preview / Export

| t | PSNR | 구조 PSNR | SSIM | changed |
| --- | --- | --- | --- | --- |
${parity.map((row) => `| ${row.time}s | ${row.psnr} dB | ${row.structuralPsnr} dB | ${row.ssim} | ${(row.changedRatio * 100).toFixed(2)}% |`).join('\n')}

같은 프레임에서 스펙트럼·VFX만 끈 값(커버·타이포·가사):

| t | PSNR | 구조 PSNR | SSIM | changed |
| --- | --- | --- | --- | --- |
${parity.map((row) => `| ${row.time}s | ${row.layoutPsnr} dB | ${row.layoutStructuralPsnr} dB | ${row.layoutSsim} | ${(row.layoutChangedRatio * 100).toFixed(2)}% |`).join('\n')}
`,
);
console.log(`\nE2E complete → ${out}`);
console.log(`  video:   ${output.file}  ${(output.bytes / 1024 / 1024).toFixed(1)} MiB  ${output.durationSeconds.toFixed(3)}s`);
console.log(`  project: ${path.basename(projectPath)}`);
console.log(`  shots:   ${shots.length}`);
console.log(`  parity:  ${parity.length} timestamps · console errors ${consoleErrors.length}`);
if (consoleErrors.length) process.exitCode = 1;
