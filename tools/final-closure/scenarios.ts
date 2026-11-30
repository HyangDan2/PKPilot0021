/**
 * WO-02 — four representative production scenarios.
 *
 * Each scenario is assembled in the Studio through its own controls (files via
 * the Media panel, geometry/style through the Visualizer Inspector, layer eyes
 * in the Layers list), photographed as it appears in the Studio, and then
 * rendered to MP4 by the Companion's export job — the same request the Export
 * dialog sends. Every file is probed and its frames are decoded for inspection.
 */

import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { DEFAULT_LYRICS, DEFAULT_TEXT, DEFAULT_VISUALIZER } from '../../src/core/scene/defaults';
import {
  DIRS,
  IMAGE,
  VIDEO,
  companionStill,
  compareImages,
  detailEnergy,
  exportViaCompanion,
  extractFrame,
  inspectorShot,
  layerOf,
  makeChecker,
  meanLuma,
  pixelAt,
  previewFrame,
  previewShot,
  probe,
  projectOf,
  selectLayer,
  setRange,
  studioShot,
  typeField,
  type Check,
  type Studio,
} from './common';

type Layer = Record<string, any>;

const T = 4;

function baseLayer(id: string, name: string, type: string, z: number, transform: Layer, data: Layer): Layer {
  return { id, name, type, visible: true, locked: false, z, start: 0, end: 0, blend: 'normal', transform, data };
}

function sceneLayers(vizConfig: Partial<typeof DEFAULT_VISUALIZER> & Record<string, any>, options: { title?: string } = {}): Layer[] {
  return [
    baseLayer('bg', '배경', 'background-image', 0, { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 1 }, {
      kind: 'gradient',
      gradient: { from: '#121732', to: '#03040a', angle: 148 },
      imageUrl: null,
      fit: 'cover',
      blur: 0,
      dim: 0.12,
      brightness: 1,
      offsetX: 0,
      offsetY: 0,
      zoom: 1,
    }),
    baseLayer('art', '앨범 아트워크', 'album-artwork', 10, { x: 0.5, y: 0.36, w: 0.3, h: 0.53, rotation: 0, opacity: 1 }, {
      fit: 'cover',
      radius: 18,
      shadow: true,
      frame: 'card',
    }),
    baseLayer('viz', '비주얼라이저', 'visualizer', 20, { x: 0.5, y: 0.66, w: 0.82, h: 0.5, rotation: 0, opacity: 1 }, {
      ...DEFAULT_VISUALIZER,
      smoothing: 0,
      ...vizConfig,
    }),
    baseLayer('title', '타이틀', 'text', 30, { x: 0.5, y: 0.9, w: 0.8, h: 0.09, rotation: 0, opacity: 1 }, {
      ...DEFAULT_TEXT,
      size: 42,
      weight: 600,
      content: options.title ?? '{{title}}',
      letterSpacing: 2.2,
      uppercase: true,
    }),
    baseLayer('lyrics', '가사', 'lyrics', 40, { x: 0.5, y: 0.14, w: 0.78, h: 0.2, rotation: 0, opacity: 1 }, {
      ...DEFAULT_LYRICS,
      size: 46,
      contextLines: 1,
      activeColor: '#ffffff',
    }),
  ];
}

async function loadScene(studio: Studio, layers: Layer[]): Promise<void> {
  const { page } = studio;
  await page.evaluate((next) => {
    const controller = (window as any).__ljoma;
    const project = controller.project;
    const scene = { ...project, layers: next, tracks: [], fps: 30, aspect: '16:9', name: 'LJÓMA final closure QA' };
    if (!controller.openProjectText(JSON.stringify(scene))) throw new Error('openProjectText failed');
  }, layers);
  await page.waitForTimeout(500);
  await page.setInputFiles('[data-testid="import-input"]', [
    path.join(DIRS.media, 'lee-rosevere-red-danube.mp3'),
    path.join(DIRS.media, 'lee-rosevere-red-danube.lrc'),
  ]);
  await page.waitForFunction(
    () => {
      const controller = (window as any).__ljoma;
      const clip = controller.project.tracks[0];
      return Boolean(clip && controller.hasMedia(clip.id));
    },
    undefined,
    { timeout: 120_000 },
  );
  await page.waitForTimeout(1500);
}

async function setEye(page: any, name: string, visible: boolean): Promise<void> {
  const row = page.locator('.layer-row', { hasText: name }).first();
  const eye = row.locator('button[title="숨기기"], button[title="보이기"]').first();
  const currentlyVisible = (await row.locator('button[title="숨기기"]').count()) > 0;
  if (currentlyVisible !== visible) await eye.click();
  await page.waitForTimeout(140);
}

async function useV2(page: any, geometry: string, renderStyle: string, motionStyle: string, palette: string): Promise<void> {
  const viz = await layerOf(page, 'visualizer');
  await selectLayer(page, viz.id);
  const isV2 = await page.locator('[data-testid="visualizer-geometry"]').count();
  if (!isV2) {
    await page.locator('[data-testid="visualizer-engine"]').check();
    await page.waitForTimeout(220);
  }
  await page.selectOption('[data-testid="visualizer-geometry"]', geometry);
  await page.selectOption('[data-testid="visualizer-render-style"]', renderStyle);
  await page.selectOption('[data-testid="visualizer-motion-style"]', motionStyle);
  await page.selectOption('[data-testid="visualizer-palette"]', palette);
  await page.waitForTimeout(260);
}

interface ScenarioResult {
  id: string;
  name: string;
  mp4: string;
  frames: string[];
  verify: Record<string, any>;
}

async function captureAndExport(
  studio: Studio,
  options: {
    id: string;
    name: string;
    inspectTestId: string;
    backgroundOnly: Layer[];
    youtube: boolean;
  },
): Promise<ScenarioResult> {
  const { page } = studio;
  const dir = DIRS.scenarios;
  const slug = options.id;
  const studioShotFile = path.join(dir, `${slug}-studio.png`);
  const previewShotFile = path.join(dir, `${slug}-preview.png`);
  const inspectorShotFile = path.join(dir, `${slug}-inspector.png`);
  const previewFrameFile = path.join(dir, `${slug}-preview-${T}s.png`);

  await page.evaluate((time) => {
    const controller = (window as any).__ljoma;
    controller.pause();
    controller.seek(time);
  }, T);
  await page.waitForTimeout(700);
  await studioShot(page, studioShotFile);
  await previewShot(page, previewShotFile);
  await inspectorShot(page, inspectorShotFile, options.inspectTestId);
  await previewFrame(page, T, previewFrameFile);

  const project = await projectOf(page);
  await writeFile(path.join(DIRS.projects, `${slug}.ljoma.json`), JSON.stringify(project, null, 2));
  const job = await exportViaCompanion({ project, fileName: slug, outputDirectory: dir, from: 0, to: 8, width: 1920, height: 1080 });
  if (job.job.state !== 'completed') throw new Error(`scenario ${slug} render failed: ${job.job.error}`);

  // Frame from the file itself, for visual inspection and parity.
  const fileFrame = path.join(dir, `${slug}-mp4-${T}s.png`);
  await extractFrame(job.path, T, fileFrame);
  const mid = path.join(dir, `${slug}-mp4-mid.png`);
  await extractFrame(job.path, 6, mid);

  const info = await probe(job.path);
  const video = info.streams.find((stream: any) => stream.codec_type === 'video');
  const audio = info.streams.find((stream: any) => stream.codec_type === 'audio');
  const parity = await compareImages(previewFrameFile, fileFrame, 1920, 1080);
  const luma = await meanLuma(mid);
  const detail = await detailEnergy(mid);

  // The same project with only the background visible: what the visualizer (and
  // lyrics) add is the difference between the two pictures.
  const bgOnlyProject = { ...project, layers: project.layers.map((layer: any) => ({ ...layer, visible: layer.type === 'background-image' || layer.type === 'background-video' })) };
  const bgOnlyFile = path.join(DIRS.projects, `${slug}-background-only.ljoma.json`);
  await writeFile(bgOnlyFile, JSON.stringify(bgOnlyProject, null, 2));
  const bgOnlyFrame = path.join(dir, `${slug}-background-only.png`);
  await companionStill(bgOnlyFile, T, bgOnlyFrame);
  const composed = await compareImages(bgOnlyFrame, fileFrame, 1920, 1080);

  const videoDuration = Number(video?.duration ?? info.format?.duration ?? 0);
  const audioDuration = Number(audio?.duration ?? info.format?.duration ?? 0);
  const verify = {
    codec: `${video?.codec_name}+${audio?.codec_name}`,
    width: Number(video?.width ?? 0),
    height: Number(video?.height ?? 0),
    frames: Number(video?.nb_frames ?? 0),
    fps: video?.r_frame_rate,
    duration: Number(info.format?.duration ?? 0),
    avDelta: Math.round(Math.abs(videoDuration - audioDuration) * 1000) / 1000,
    encoder: job.job.encoder,
    peakMemoryMb: job.job.peakMemoryMb,
    totalMs: job.job.totalMs,
    luma: Math.round(luma * 10) / 10,
    detail: Math.round(detail * 100) / 100,
    composedChangedRatio: composed.changedRatio,
    parityPsnr: parity.psnr,
    parityStructuralPsnr: parity.structuralPsnr,
    parityChangedRatio: parity.changedRatio,
    warnings: job.job.warnings ?? [],
    file: job.path,
    bytes: Number(info.format?.size ?? 0),
  };
  return { id: options.id, name: options.name, mp4: job.path, frames: [studioShotFile, previewShotFile, inspectorShotFile, previewFrameFile, fileFrame, mid, bgOnlyFrame], verify };
}

function verifyScenario(check: ReturnType<typeof makeChecker>['check'], result: ScenarioResult, expectVideo: boolean): void {
  const v = result.verify;
  const ok =
    String(v.codec).startsWith('h264') &&
    v.width === 1920 &&
    v.height === 1080 &&
    v.frames === 240 &&
    Math.abs(Number(v.duration) - 8) < 0.1 &&
    v.avDelta < 0.1 &&
    v.luma > 6 &&
    v.detail > 1 &&
    v.composedChangedRatio > 0.02 &&
    v.parityStructuralPsnr > 20;
  check(
    result.id,
    `시나리오 ${result.name}`,
    ok,
    `${v.codec} · ${v.width}×${v.height} · ${v.frames}프레임 · ${Number(v.duration).toFixed(2)}s · A/V 차이 ${v.avDelta}s · 휘도 ${v.luma}·디테일 ${v.detail} · 배경 대비 합성 ${(v.composedChangedRatio * 100).toFixed(1)}% · 프리뷰↔MP4 PSNR ${v.parityStructuralPsnr}dB${expectVideo ? ` · ${v.encoder}` : ''}`,
    [result.mp4, ...result.frames],
  );
}

export async function runScenarios(studio: Studio): Promise<{ checks: Check[]; scenarios: ScenarioResult[] }> {
  const { page } = studio;
  const { checks, check } = makeChecker();
  const scenarios: ScenarioResult[] = [];

  // ── 1. static background image + circular bar ──────────────────────────
  await loadScene(studio, sceneLayers({ preset: 'linear', barCount: 96, sensitivity: 1.1 }));
  await page.setInputFiles('[data-testid="image-input"]', IMAGE);
  await page.waitForFunction(() => Boolean((window as any).__ljoma.project.layers.find((item: any) => item.type === 'background-image')?.data?.imageUrl?.startsWith('data:image')), undefined, { timeout: 60_000 });
  await page.waitForTimeout(700);
  const bg = await layerOf(page, 'background-image');
  await selectLayer(page, bg.id);
  await setRange(page, 'bg-brightness', 1.05);
  await setRange(page, 'bg-dim', 0.28);
  await useV2(page, 'circular', 'bar', 'groovy', 'aurora');
  await setEye(page, '앨범 아트워크', false);
  await setEye(page, '가사', false);
  await page.evaluate(() => {
    const controller = (window as any).__ljoma;
    const viz = controller.project.layers.find((layer: any) => layer.type === 'visualizer');
    controller.updateLayer(viz.id, { transform: { ...viz.transform, x: 0.5, y: 0.6, w: 0.46, h: 0.78 } });
  });
  await page.waitForTimeout(300);
  scenarios.push(
    await captureAndExport(studio, {
      id: 'scenario-1-circular-bar',
      name: '정적 배경 이미지 + Circular Bar',
      inspectTestId: 'visualizer-geometry',
      backgroundOnly: [],
      youtube: true,
    }),
  );
  verifyScenario(check, scenarios[0], false);

  // ── 2. looping background video + elliptical rounded bar ───────────────
  await loadScene(studio, sceneLayers({ preset: 'linear', barCount: 80 }));
  await page.setInputFiles('[data-testid="video-input"]', VIDEO);
  await page.waitForFunction(
    () => {
      const layer = (window as any).__ljoma.project.layers.find((item: any) => item.type === 'background-video');
      const video = document.querySelector('video[data-ljoma-video="true"]') as HTMLVideoElement | null;
      return Boolean(layer?.data?.videoUrl?.startsWith('data:video') && video && video.readyState >= 2);
    },
    undefined,
    { timeout: 90_000 },
  );
  const video = await layerOf(page, 'background-video');
  await selectLayer(page, video.id);
  await setRange(page, 'bgv-dim', 0.32);
  await setRange(page, 'bgv-zoom', 1.05);
  await useV2(page, 'elliptical', 'rounded-bar', 'dreamy', 'ocean');
  await setEye(page, '앨범 아트워크', false);
  await setEye(page, '가사', false);
  await page.evaluate(() => {
    const controller = (window as any).__ljoma;
    const viz = controller.project.layers.find((layer: any) => layer.type === 'visualizer');
    controller.updateLayer(viz.id, { transform: { ...viz.transform, x: 0.5, y: 0.55, w: 0.44, h: 0.66 } });
  });
  await page.waitForTimeout(300);
  scenarios.push(
    await captureAndExport(studio, {
      id: 'scenario-2-video-elliptical',
      name: '반복 배경 영상 + Elliptical Rounded Bar',
      inspectTestId: 'bgv-zoom',
      backgroundOnly: [],
      youtube: true,
    }),
  );
  verifyScenario(check, scenarios[1], true);

  // ── 3. static background image + bottom linear spectrum ────────────────
  await loadScene(studio, sceneLayers({ preset: 'linear', barCount: 128, sensitivity: 1.2 }));
  await page.setInputFiles('[data-testid="image-input"]', IMAGE);
  await page.waitForFunction(() => Boolean((window as any).__ljoma.project.layers.find((item: any) => item.type === 'background-image')?.data?.imageUrl?.startsWith('data:image')), undefined, { timeout: 60_000 });
  await page.waitForTimeout(700);
  const bg3 = await layerOf(page, 'background-image');
  await selectLayer(page, bg3.id);
  await setRange(page, 'bg-blur', 14);
  await setRange(page, 'bg-dim', 0.45);
  await useV2(page, 'linear', 'bar', 'powerful', 'inferno');
  await setEye(page, '앨범 아트워크', false);
  await setEye(page, '가사', false);
  await page.evaluate(() => {
    const controller = (window as any).__ljoma;
    const viz = controller.project.layers.find((layer: any) => layer.type === 'visualizer');
    controller.updateLayer(viz.id, { transform: { ...viz.transform, x: 0.5, y: 0.86, w: 0.9, h: 0.15, rotation: 0 } });
    const title = controller.project.layers.find((layer: any) => layer.type === 'text');
    if (title) controller.updateLayer(title.id, { transform: { ...title.transform, x: 0.5, y: 0.12, w: 0.7, h: 0.08 } });
  });
  await page.waitForTimeout(300);
  scenarios.push(
    await captureAndExport(studio, {
      id: 'scenario-3-linear-bottom',
      name: '정적 배경 이미지 + 하단 Linear 스펙트럼',
      inspectTestId: 'visualizer-geometry',
      backgroundOnly: [],
      youtube: true,
    }),
  );
  verifyScenario(check, scenarios[2], false);

  // ── 4. background video + liquid visualizer + LRC lyrics ───────────────
  await loadScene(studio, sceneLayers({ preset: 'linear', barCount: 72 }));
  await page.setInputFiles('[data-testid="video-input"]', VIDEO);
  await page.waitForFunction(
    () => {
      const layer = (window as any).__ljoma.project.layers.find((item: any) => item.type === 'background-video');
      const video = document.querySelector('video[data-ljoma-video="true"]') as HTMLVideoElement | null;
      return Boolean(layer?.data?.videoUrl?.startsWith('data:video') && video && video.readyState >= 2);
    },
    undefined,
    { timeout: 90_000 },
  );
  const video4 = await layerOf(page, 'background-video');
  await selectLayer(page, video4.id);
  await setRange(page, 'bgv-dim', 0.5);
  await setRange(page, 'bgv-blur', 8);
  await useV2(page, 'liquid', 'filled-wave', 'serene', 'sakura');
  await setEye(page, '앨범 아트워크', false);
  await setEye(page, '타이틀', false);
  await setEye(page, '가사', true);
  await page.evaluate(() => {
    const controller = (window as any).__ljoma;
    const viz = controller.project.layers.find((layer: any) => layer.type === 'visualizer');
    controller.updateLayer(viz.id, { transform: { ...viz.transform, x: 0.5, y: 0.58, w: 0.88, h: 0.3, rotation: 0 } });
    const lyrics = controller.project.layers.find((layer: any) => layer.type === 'lyrics');
    if (lyrics) controller.updateLayer(lyrics.id, { transform: { ...lyrics.transform, x: 0.5, y: 0.86, w: 0.8, h: 0.18 } });
  });
  await page.waitForTimeout(300);
  scenarios.push(
    await captureAndExport(studio, {
      id: 'scenario-4-video-liquid-lyrics',
      name: '배경 영상 + Liquid + LRC 가사',
      inspectTestId: 'visualizer-geometry',
      backgroundOnly: [],
      youtube: true,
    }),
  );
  verifyScenario(check, scenarios[3], true);

  // The lyrics actually came from the LRC sidecar that travelled with the track.
  const lyricsState = await page.evaluate(() => {
    const controller = (window as any).__ljoma;
    const track = controller.project.tracks[0];
    return { lyrics: Boolean(track?.lyrics), lines: track?.lyrics ? track.lyrics.split('\n').filter((line: string) => line.startsWith('[')).length : 0 };
  });
  check('S4-lyrics', 'LRC 가사 파일이 트랙에 연결됨', lyricsState.lyrics && lyricsState.lines >= 5, `${lyricsState.lines}줄`);

  return { checks, scenarios };
}
