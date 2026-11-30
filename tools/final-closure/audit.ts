/**
 * WO-01 — background composition audit and targeted fixes.
 *
 * Every one of the twelve items is exercised through the shipped Studio: files
 * go in through the Media panel's own `<input type="file">`, sliders are moved
 * through React's input event, buttons are clicked, layers are dragged on the
 * preview. The picture each item is judged on comes from the app's renderer
 * (`renderAt`) and, where the claim is about the export, from the Companion's
 * own render job.
 */

import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import {
  DIRS,
  IMAGE,
  VIDEO,
  clickTestId,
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
  type Studio,
  type Check,
} from './common';

const BASE = [5, 6, 13];
const TIME = 8;

function isBase(rgb: [number, number, number], tolerance = 18): boolean {
  return Math.abs(rgb[0] - BASE[0]) <= tolerance && Math.abs(rgb[1] - BASE[1]) <= tolerance && Math.abs(rgb[2] - BASE[2]) <= tolerance;
}

export interface AuditResult {
  checks: Check[];
  visualizerId: string;
  progressLayerId: string;
  backgroundLayerId: string;
  videoLayerId: string;
  backgroundOnlyProject: any;
}

async function eyeToggle(page: any, name: string): Promise<void> {
  const row = page.locator('.layer-row', { hasText: name }).first();
  await row.locator('button[title="숨기기"], button[title="보이기"]').first().click();
  await page.waitForTimeout(150);
}

export async function runAudit(studio: Studio): Promise<AuditResult> {
  const { page } = studio;
  const { checks, check } = makeChecker();
  const shots = DIRS.screenshots;
  const frames = DIRS.frames;

  // ── setup: audio + LRC through the Media panel's own input ──────────────
  await page.setInputFiles('[data-testid="import-input"]', [
    path.join(DIRS.media, 'lee-rosevere-red-danube.mp3'),
    path.join(DIRS.media, 'lee-rosevere-red-danube.lrc'),
  ]);
  await page.waitForFunction(
    () => {
      const controller = (window as any).__ljoma;
      const clip = controller.project.tracks[0];
      return Boolean(clip && controller.hasMedia(clip.id) && controller.timeline().total > 5);
    },
    undefined,
    { timeout: 120_000 },
  );
  await page.waitForTimeout(1500);
  const imported = await page.evaluate((time) => {
    const controller = (window as any).__ljoma;
    const frame = controller.frameAt(time);
    return {
      tracks: controller.project.tracks.length,
      total: controller.timeline().total,
      peak: frame.peak,
      lyrics: Boolean(controller.project.tracks[0]?.lyrics),
    };
  }, TIME);
  check(
    'S0',
    'QA 음원 + LRC를 Media 패널로 가져옴',
    imported.tracks === 1 && imported.peak > 0.05 && imported.lyrics,
    `${imported.total.toFixed(1)}s · peak ${imported.peak.toFixed(2)} · LRC ${imported.lyrics}`,
  );
  await previewFrame(page, TIME, path.join(frames, 'audit-00-gradient-baseline.png'));

  // ── 01: custom background image import ─────────────────────────────────
  await page.setInputFiles('[data-testid="image-input"]', IMAGE);
  await page.waitForFunction(
    () => {
      const layer = (window as any).__ljoma.project.layers.find((item: any) => item.type === 'background-image');
      return Boolean(layer?.data?.imageUrl?.startsWith('data:image'));
    },
    undefined,
    { timeout: 60_000 },
  );
  await page.waitForTimeout(700);
  const bgLayer = await layerOf(page, 'background-image');
  const imageFrame = path.join(frames, 'audit-01-image.png');
  await previewFrame(page, TIME, imageFrame);
  const imageDiff = await compareImages(path.join(frames, 'audit-00-gradient-baseline.png'), imageFrame, 1920, 1080);
  check(
    '01',
    '커스텀 배경 이미지 가져오기',
    bgLayer?.data.kind === 'image' && imageDiff.changedRatio > 0.3,
    `imageUrl ${String(bgLayer?.data.imageUrl).slice(0, 24)}… · 프레임 변화 ${(imageDiff.changedRatio * 100).toFixed(1)}%`,
    [imageFrame],
  );
  await selectLayer(page, bgLayer.id);
  await studioShot(page, path.join(shots, '01-background-image-import-studio.png'));
  await inspectorShot(page, path.join(shots, '01-background-image-import-inspector.png'), 'bg-brightness');

  // ── 02: custom background video import ─────────────────────────────────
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
  await page.waitForTimeout(500);
  const videoLayer = await layerOf(page, 'background-video');
  const withVideo = path.join(frames, 'audit-02-video-on.png');
  await previewFrame(page, 3, withVideo);
  await eyeToggle(page, '배경 영상');
  const withoutVideo = path.join(frames, 'audit-02-video-off.png');
  await previewFrame(page, 3, withoutVideo);
  const videoDiff = await compareImages(withVideo, withoutVideo, 1920, 1080);
  check(
    '02',
    '커스텀 배경 영상 가져오기',
    videoLayer?.data.videoUrl?.startsWith('data:video') && videoDiff.changedRatio > 0.2 && (await layerOf(page, 'background-video'))?.visible === false,
    `파일 ${videoLayer?.data.fileName} · 영상이 그린 화면 변화 ${(videoDiff.changedRatio * 100).toFixed(1)}% · Layers 눈 버튼으로 영상 끔`,
    [withVideo, withoutVideo],
  );
  await page.evaluate((id) => (window as any).__ljoma.updateLayer(id, { visible: true }), videoLayer.id);
  await selectLayer(page, videoLayer.id);
  await studioShot(page, path.join(shots, '02-background-video-import-studio.png'));
  await inspectorShot(page, path.join(shots, '02-background-video-import-inspector.png'), 'bgv-zoom');
  // Hide it again: the remaining items are about the still picture on layer 0.
  await page.evaluate((id) => (window as any).__ljoma.updateLayer(id, { visible: false }), videoLayer.id);
  await page.waitForTimeout(150);

  // ── 03: fullscreen background setting ──────────────────────────────────
  await selectLayer(page, bgLayer.id);
  await typeField(page, 'X (%)', '30');
  await typeField(page, 'Y (%)', '50');
  await typeField(page, 'W (%)', '55');
  await typeField(page, 'H (%)', '55');
  const movedFrame = path.join(frames, 'audit-03-bg-moved.png');
  await previewFrame(page, TIME, movedFrame);
  const moved = await layerOf(page, 'background-image');
  await clickTestId(page, 'bg-fill');
  const filled = await layerOf(page, 'background-image');
  const filledFrame = path.join(frames, 'audit-03-bg-fullscreen.png');
  await previewFrame(page, TIME, filledFrame);
  const cornerMoved = await pixelAt(movedFrame, 0.01, 0.01);
  const cornerFilled = await pixelAt(filledFrame, 0.01, 0.01);
  check(
    '03',
    '배경 전체 화면 설정 (원클릭 캔버스 채우기)',
    moved.transform.w < 0.7 &&
      filled.transform.w === 1 &&
      filled.transform.x === 0.5 &&
      filled.transform.rotation === 0 &&
      filled.data.fit === 'cover' &&
      isBase(cornerMoved) &&
      !isBase(cornerFilled),
    `축소 후 W ${moved.transform.w}·H ${moved.transform.h}·X ${moved.transform.x} → 캔버스 채우기 후 W ${filled.transform.w}·X ${filled.transform.x}·fit ${filled.data.fit} · 모서리 ${cornerMoved.join(',')} → ${cornerFilled.join(',')}`,
    [movedFrame, filledFrame],
  );
  await studioShot(page, path.join(shots, '03-background-fullscreen.png'));

  // ── 04: fit / fill / crop ──────────────────────────────────────────────
  // A half-size layer box makes the difference visible: `cover` spills out of
  // the box, `crop` clips to it, `contain` letterboxes inside it and `stretch`
  // distorts to the box.
  await page.evaluate((id) => {
    const controller = (window as any).__ljoma;
    const layer = controller.project.layers.find((item: any) => item.id === id);
    controller.updateLayer(id, { transform: { ...layer.transform, x: 0.5, y: 0.5, w: 0.5, h: 0.5 } });
  }, bgLayer.id);
  await page.waitForTimeout(250);
  // Overlays would sit on the sample points; this item is about the picture.
  await eyeToggle(page, '앨범 아트워크');
  await eyeToggle(page, '가사');
  const modes = ['contain', 'cover', 'crop', 'stretch'] as const;
  const fitFrames: Record<string, string> = {};
  const fitPixels: Record<string, { inside: [number, number, number]; outside: [number, number, number] }> = {};
  for (const mode of modes) {
    await page.selectOption('[data-testid="bg-fit"]', mode);
    await page.waitForTimeout(280);
    const file = path.join(frames, `audit-04-fit-${mode}.png`);
    await previewFrame(page, TIME, file);
    fitFrames[mode] = file;
    fitPixels[mode] = {
      // Just inside the box's left edge, and above the box (where only a
      // `cover` fit spills).
      inside: await pixelAt(file, 0.255, 0.5),
      outside: await pixelAt(file, 0.5, 0.2),
    };
  }
  const cropVsStretch = await compareImages(fitFrames.crop, fitFrames.stretch, 1920, 1080);
  check(
    '04',
    '맞춤 모드 Fit / Fill / Crop',
    isBase(fitPixels.contain.inside) &&
      !isBase(fitPixels.cover.inside) &&
      !isBase(fitPixels.crop.inside) &&
      !isBase(fitPixels.stretch.inside) &&
      !isBase(fitPixels.cover.outside) &&
      isBase(fitPixels.crop.outside) &&
      isBase(fitPixels.stretch.outside) &&
      cropVsStretch.changedRatio > 0.03,
    `contain 좌측 ${fitPixels.contain.inside.join(',')}(레터박스) · cover 바깥 ${fitPixels.cover.outside.join(',')}(넘침) · crop 바깥 ${fitPixels.crop.outside.join(',')}(잘림) · stretch↔crop 차이 ${(cropVsStretch.changedRatio * 100).toFixed(1)}%`,
    modes.map((mode) => fitFrames[mode]),
  );
  await page.selectOption('[data-testid="bg-fit"]', 'cover');
  await clickTestId(page, 'bg-fill');
  await eyeToggle(page, '앨범 아트워크');
  await eyeToggle(page, '가사');
  await studioShot(page, path.join(shots, '04-background-fit-modes.png'));

  // ── 05: background position & zoom (image and video) ──────────────────
  const fitted = path.join(frames, 'audit-05-image-fitted.png');
  await previewFrame(page, TIME, fitted);
  await setRange(page, 'bg-zoom', 1.6);
  await setRange(page, 'bg-offset-x', 0.18);
  await setRange(page, 'bg-offset-y', -0.12);
  const panZoom = await layerOf(page, 'background-image');
  const panZoomFrame = path.join(frames, 'audit-05-image-pan-zoom.png');
  await previewFrame(page, TIME, panZoomFrame);
  const panZoomDiff = await compareImages(fitted, panZoomFrame, 1920, 1080);
  const projectFile = path.join(DIRS.projects, 'audit-image-pan-zoom.ljoma.json');
  await writeFile(projectFile, JSON.stringify(await projectOf(page), null, 2));
  const companionFrame = path.join(frames, 'audit-05-image-pan-zoom-companion.png');
  await companionStill(projectFile, TIME, companionFrame);
  const parity = await compareImages(panZoomFrame, companionFrame, 1920, 1080);

  // A clamp check from the UI: a typed 5 becomes 4 (the slider maximum).
  await setRange(page, 'bg-zoom', 5);
  const clamped = await layerOf(page, 'background-image');
  await setRange(page, 'bg-zoom', 1.6);

  // The video layer gets the same controls; prove they reach its own draw.
  await page.evaluate((id) => (window as any).__ljoma.updateLayer(id, { visible: true }), videoLayer.id);
  await selectLayer(page, videoLayer.id);
  const videoBefore = path.join(frames, 'audit-05-video-fitted.png');
  await previewFrame(page, 3, videoBefore);
  await setRange(page, 'bgv-zoom', 1.4);
  await setRange(page, 'bgv-offset-x', -0.15);
  const videoView = await layerOf(page, 'background-video');
  const videoPanFrame = path.join(frames, 'audit-05-video-pan-zoom.png');
  await previewFrame(page, 3, videoPanFrame);
  const videoPanDiff = await compareImages(videoBefore, videoPanFrame, 1920, 1080);
  check(
    '05',
    '배경 위치·확대 (이미지 + 영상)',
    panZoom.data.zoom > 1.5 &&
      panZoom.data.offsetX > 0.15 &&
      panZoom.data.offsetY < -0.1 &&
      panZoomDiff.changedRatio > 0.05 &&
      parity.structuralPsnr > 24 &&
      clamped.data.zoom <= 4.001 &&
      videoView.data.zoom > 1.3 &&
      videoView.data.offsetX < -0.1 &&
      videoPanDiff.changedRatio > 0.05,
    `이미지 zoom ${panZoom.data.zoom}·x ${panZoom.data.offsetX}·y ${panZoom.data.offsetY} → 변화 ${(panZoomDiff.changedRatio * 100).toFixed(1)}%, 미리보기↔컴패니언 PSNR ${parity.structuralPsnr}dB, UI 최대값 클램프 ${clamped.data.zoom} · 영상 zoom ${videoView.data.zoom}·x ${videoView.data.offsetX} → 변화 ${(videoPanDiff.changedRatio * 100).toFixed(1)}%`,
    [panZoomFrame, companionFrame, videoPanFrame],
  );
  await studioShot(page, path.join(shots, '05-background-pan-zoom.png'));

  // ── 06: background video loop ─────────────────────────────────────────
  // The clip is 12 s and the timeline is minutes long: at 16 s the layer only
  // has a picture when `loop` is on.
  await page.evaluate((id) => {
    const controller = (window as any).__ljoma;
    const layer = controller.project.layers.find((item: any) => item.id === id);
    controller.updateLayer(id, { visible: true, data: { ...layer.data, loop: true, zoom: 1, offsetX: 0, offsetY: 0 } });
  }, videoLayer.id);
  await page.waitForTimeout(300);
  const loopProject = path.join(DIRS.projects, 'audit-video-loop-on.ljoma.json');
  await writeFile(loopProject, JSON.stringify(await projectOf(page), null, 2));
  const loopOn = path.join(frames, 'audit-06-loop-on-16s.png');
  await companionStill(loopProject, 16, loopOn);
  const loopOffProjectPath = path.join(DIRS.projects, 'audit-video-loop-off.ljoma.json');
  const loopOffProject = await projectOf(page);
  for (const layer of loopOffProject.layers) if (layer.type === 'background-video') layer.data.loop = false;
  await writeFile(loopOffProjectPath, JSON.stringify(loopOffProject, null, 2));
  const loopOff = path.join(frames, 'audit-06-loop-off-16s.png');
  await companionStill(loopOffProjectPath, 16, loopOff);
  const loopDiff = await compareImages(loopOn, loopOff, 1920, 1080);
  await page.evaluate(() => (window as any).__ljoma.seek(16));
  await page.waitForTimeout(900);
  const elementTime = await page.evaluate(() => {
    const video = document.querySelector('video[data-ljoma-video="true"]') as HTMLVideoElement | null;
    return video ? { time: video.currentTime, ready: video.readyState } : null;
  });
  check(
    '06',
    '배경 영상 반복 (loop)',
    loopDiff.changedRatio > 0.15 && elementTime !== null && elementTime.time < 12.5,
    `12s 클립 · 16s 지점에서 loop ON/OFF 화면 변화 ${(loopDiff.changedRatio * 100).toFixed(1)}% · 미리보기 요소 시각 ${elementTime?.time.toFixed(2)}s (ready ${elementTime?.ready})`,
    [loopOn, loopOff],
  );
  await studioShot(page, path.join(shots, '06-background-video-loop.png'));
  await page.evaluate((id) => (window as any).__ljoma.updateLayer(id, { visible: false }), videoLayer.id);

  // ── 07: brightness, blur, opacity ─────────────────────────────────────
  await selectLayer(page, bgLayer.id);
  await page.selectOption('[data-testid="bg-fit"]', 'cover');
  await setRange(page, 'bg-zoom', 1);
  await setRange(page, 'bg-offset-x', 0);
  await setRange(page, 'bg-offset-y', 0);
  await setRange(page, 'bg-brightness', 1);
  await setRange(page, 'bg-dim', 0);
  await setRange(page, 'bg-blur', 0);
  await page.waitForTimeout(220);
  const neutral = path.join(frames, 'audit-07-bg-neutral.png');
  await previewFrame(page, TIME, neutral);
  const neutralLuma = await meanLuma(neutral);
  const neutralDetail = await detailEnergy(neutral);
  const neutralProject = path.join(DIRS.projects, 'audit-07-neutral.ljoma.json');
  await writeFile(neutralProject, JSON.stringify(await projectOf(page), null, 2));
  const neutralRender = path.join(frames, 'audit-07-neutral-companion.png');
  await companionStill(neutralProject, TIME, neutralRender);
  const neutralRenderLuma = await meanLuma(neutralRender);

  await setRange(page, 'bg-brightness', 1.6);
  const bright = path.join(frames, 'audit-07-bg-bright.png');
  await previewFrame(page, TIME, bright);
  const brightLuma = await meanLuma(bright);
  const brightProject = path.join(DIRS.projects, 'audit-07-bright.ljoma.json');
  await writeFile(brightProject, JSON.stringify(await projectOf(page), null, 2));
  const brightRender = path.join(frames, 'audit-07-bright-companion.png');
  await companionStill(brightProject, TIME, brightRender);
  const brightRenderLuma = await meanLuma(brightRender);
  const brightParity = await compareImages(bright, brightRender, 1920, 1080);

  await setRange(page, 'bg-blur', 20);
  const blurred = path.join(frames, 'audit-07-bg-blur.png');
  await previewFrame(page, TIME, blurred);
  const blurredDetail = await detailEnergy(blurred);

  await typeField(page, '불투명도', '0.45');
  const faded = path.join(frames, 'audit-07-bg-opacity.png');
  await previewFrame(page, TIME, faded);
  const fadedLuma = await meanLuma(faded);

  const adjustProject = path.join(DIRS.projects, 'audit-07-bg-adjust.ljoma.json');
  await writeFile(adjustProject, JSON.stringify(await projectOf(page), null, 2));
  const adjustCompanion = path.join(frames, 'audit-07-bg-adjust-companion.png');
  await companionStill(adjustProject, TIME, adjustCompanion);
  const adjustLuma = await meanLuma(adjustCompanion);
  const adjustDetail = await detailEnergy(adjustCompanion);
  const adjustParity = await compareImages(faded, adjustCompanion, 1920, 1080);
  await typeField(page, '불투명도', '1');
  check(
    '07',
    '배경 밝기 · Blur · 불투명도',
    brightLuma > neutralLuma * 1.12 &&
      brightRenderLuma > neutralRenderLuma * 1.12 &&
      brightParity.structuralPsnr > 24 &&
      blurredDetail < neutralDetail * 0.85 &&
      fadedLuma < brightLuma * 0.85 &&
      adjustLuma < brightRenderLuma * 0.95 &&
      adjustDetail < neutralDetail * 0.9 &&
      Math.abs(adjustLuma - fadedLuma) < 14 &&
      adjustParity.structuralPsnr > 20,
    `밝기: 프리뷰 ${neutralLuma.toFixed(1)} → ${brightLuma.toFixed(1)}, 컴패니언 ${neutralRenderLuma.toFixed(1)} → ${brightRenderLuma.toFixed(1)} (PSNR ${brightParity.structuralPsnr}dB) · blur 디테일 ${neutralDetail.toFixed(2)} → ${blurredDetail.toFixed(2)} · 불투명도 0.45: 프리뷰 ${fadedLuma.toFixed(1)} / 컴패니언 ${adjustLuma.toFixed(1)} (디테일 ${adjustDetail.toFixed(2)}, PSNR ${adjustParity.structuralPsnr}dB)`,
    [neutral, bright, blurred, faded, brightRender, adjustCompanion],
  );
  await studioShot(page, path.join(shots, '07-background-brightness-blur-opacity.png'));

  // ── 08: free placement of the visualizer over the background ──────────
  const viz = await layerOf(page, 'visualizer');
  await selectLayer(page, viz.id);
  const beforeDrag = await layerOf(page, 'visualizer');
  const box = await page.locator('[data-testid="preview-canvas"]').boundingBox();
  if (!box) throw new Error('preview canvas has no box');
  const startX = box.x + beforeDrag.transform.x * box.width;
  const startY = box.y + beforeDrag.transform.y * box.height;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 140, startY - 70, { steps: 14 });
  await page.mouse.up();
  await page.waitForTimeout(320);
  const afterDrag = await layerOf(page, 'visualizer');
  const dragFrame = path.join(frames, 'audit-08-visualizer-moved.png');
  await previewFrame(page, TIME, dragFrame);
  check(
    '08',
    '비주얼라이저를 배경 위에 자유 배치',
    Math.abs(afterDrag.transform.x - beforeDrag.transform.x) > 0.02 && Math.abs(afterDrag.transform.y - beforeDrag.transform.y) > 0.01,
    `캔버스 드래그로 X ${beforeDrag.transform.x.toFixed(3)} → ${afterDrag.transform.x.toFixed(3)} · Y ${beforeDrag.transform.y.toFixed(3)} → ${afterDrag.transform.y.toFixed(3)}`,
    [dragFrame],
  );
  await studioShot(page, path.join(shots, '08-visualizer-free-placement.png'));

  // ── 09: visualizer size and rotation ─────────────────────────────────
  await typeField(page, 'W (%)', '62');
  await typeField(page, 'H (%)', '32');
  await typeField(page, '회전 (°)', '12');
  const sized = await layerOf(page, 'visualizer');
  const sizedFrame = path.join(frames, 'audit-09-visualizer-size-rotation.png');
  await previewFrame(page, TIME, sizedFrame);
  const sizeDiff = await compareImages(dragFrame, sizedFrame, 1920, 1080);
  check(
    '09',
    '비주얼라이저 크기 · 회전',
    Math.abs(sized.transform.w - 0.62) < 0.001 &&
      Math.abs(sized.transform.h - 0.32) < 0.001 &&
      Math.abs(sized.transform.rotation - 12) < 0.001 &&
      sizeDiff.changedRatio > 0.01,
    `W ${sized.transform.w} · H ${sized.transform.h} · 회전 ${sized.transform.rotation}° · 프레임 변화 ${(sizeDiff.changedRatio * 100).toFixed(1)}%`,
    [sizedFrame],
  );
  await studioShot(page, path.join(shots, '09-visualizer-size-rotation.png'));

  // ── 10: individual ON/OFF toggles (Lyrics · Artwork · Title · Progress) ─
  // The progress bar is its own visualizer layer ("Minimal Progress Bar"), so it
  // switches off like every other element instead of taking the spectrum with it.
  await page.evaluate(() => {
    const controller = (window as any).__ljoma;
    controller.addLayer('visualizer');
  });
  await page.waitForTimeout(350);
  const progressLayer = await layerOf(page, 'visualizer', 1);
  await selectLayer(page, progressLayer.id);
  await page.selectOption('[data-testid="visualizer-preset"]', 'progress');
  await page.evaluate((id) => {
    const controller = (window as any).__ljoma;
    const layer = controller.project.layers.find((item: any) => item.id === id);
    controller.updateLayer(id, { transform: { ...layer.transform, x: 0.5, y: 0.93, w: 0.78, h: 0.06, rotation: 0 } });
  }, progressLayer.id);
  await page.waitForTimeout(300);
  const allOn = path.join(frames, 'audit-10-elements-on.png');
  await previewFrame(page, TIME, allOn);

  for (const name of ['타이틀', '가사', '앨범 아트워크', '비주얼라이저 2']) await eyeToggle(page, name);
  const allOff = path.join(frames, 'audit-10-elements-off.png');
  await previewFrame(page, TIME, allOff);
  const toggleState = await page.evaluate(() => {
    const layers = (window as any).__ljoma.project.layers;
    const pick = (type: string, index = 0) => layers.filter((layer: any) => layer.type === type)[index];
    return {
      text: pick('text')?.visible,
      lyrics: pick('lyrics')?.visible,
      art: pick('album-artwork')?.visible,
      progress: layers.filter((layer: any) => layer.type === 'visualizer')[1]?.visible,
      main: layers.filter((layer: any) => layer.type === 'visualizer')[0]?.visible,
    };
  });
  const toggleDiff = await compareImages(allOn, allOff, 1920, 1080);
  check(
    '10',
    '가사 · 앨범 아트 · 타이틀 · 진행 바 개별 ON/OFF',
    toggleState.text === false &&
      toggleState.lyrics === false &&
      toggleState.art === false &&
      toggleState.progress === false &&
      toggleState.main === true &&
      toggleDiff.changedRatio > 0.01,
    `Layers 눈 버튼: 타이틀 ${toggleState.text} · 가사 ${toggleState.lyrics} · 아트 ${toggleState.art} · 진행 바 ${toggleState.progress} (비주얼라이저는 ${toggleState.main} 유지) · 화면 변화 ${(toggleDiff.changedRatio * 100).toFixed(1)}%`,
    [allOn, allOff],
  );
  await studioShot(page, path.join(shots, '10-element-toggles.png'));

  // ── 11: background + visualizer only ─────────────────────────────────
  const onlyProject = await projectOf(page);
  const visibleLayers = onlyProject.layers.filter((layer: any) => layer.visible).map((layer: any) => `${layer.type}:${layer.name}`);
  const onlyFrame = path.join(frames, 'audit-11-background-and-visualizer-only.png');
  await previewFrame(page, TIME, onlyFrame);
  const onlyProjectPath = path.join(DIRS.projects, 'audit-bg-plus-visualizer.ljoma.json');
  // Exactly the layers the scene shows: hidden overlays are not part of the
  // composition, and leaving their media out keeps the request small.
  const exportProject = { ...onlyProject, layers: onlyProject.layers.filter((layer: any) => layer.visible) };
  await writeFile(onlyProjectPath, JSON.stringify(exportProject, null, 2));
  const onlyJob = await exportViaCompanion({
    project: exportProject,
    fileName: 'audit-bg-plus-visualizer',
    outputDirectory: DIRS.frames,
    from: 0,
    to: 4,
    width: 1920,
    height: 1080,
  });
  const onlyProbe = await probe(onlyJob.path);
  const onlyVideoStream = onlyProbe.streams.find((stream: any) => stream.codec_type === 'video');
  check(
    '11',
    '배경 + 비주얼라이저만으로 영상 만들기',
    visibleLayers.length === 2 &&
      visibleLayers.some((entry: string) => entry.startsWith('background-image')) &&
      visibleLayers.some((entry: string) => entry.startsWith('visualizer')) &&
      onlyJob.job.state === 'completed' &&
      Number(onlyVideoStream?.nb_frames ?? 0) === 120,
    `보이는 레이어 ${visibleLayers.join(' + ')} · MP4 ${onlyJob.job.state} ${onlyVideoStream?.width}×${onlyVideoStream?.height} ${onlyVideoStream?.nb_frames}프레임`,
    [onlyFrame, onlyJob.path],
  );
  await studioShot(page, path.join(shots, '11-background-and-visualizer-only.png'));

  // ── 12: preview vs MP4 export parity ────────────────────────────────
  const exportedFrame = path.join(frames, 'audit-12-export-frame.png');
  await extractFrame(onlyJob.path, 2, exportedFrame);
  const previewAt2 = path.join(frames, 'audit-12-preview-frame.png');
  await previewFrame(page, 2, previewAt2);
  const exportParity = await compareImages(previewAt2, exportedFrame, 1920, 1080);
  check(
    '12',
    '프리뷰 ↔ MP4 내보내기 화면 일치',
    exportParity.structuralPsnr > 22 && exportParity.changedRatio < 0.15,
    `PSNR ${exportParity.psnr}dB · 구조 PSNR ${exportParity.structuralPsnr}dB · 다른 픽셀 ${(exportParity.changedRatio * 100).toFixed(1)}%`,
    [previewAt2, exportedFrame],
  );

  await previewShot(page, path.join(shots, '12-preview-final.png'));
  check('S1', 'Studio 콘솔 오류 없음', studio.consoleErrors.length === 0, studio.consoleErrors.slice(0, 3).join(' | ') || 'none');

  return {
    checks,
    visualizerId: viz.id,
    progressLayerId: progressLayer.id,
    backgroundLayerId: bgLayer.id,
    videoLayerId: videoLayer.id,
    backgroundOnlyProject: onlyProject,
  };
}
