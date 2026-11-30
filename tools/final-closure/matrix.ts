/**
 * WO-03 — the Visualizer V2 required matrix.
 *
 * Every combination the shipped matrix allows is drawn once, into one 1080p
 * montage, through the production renderer. Each cell is then measured from the
 * finished picture, so "drawn" means the frame really contains that shape —
 * not that a function returned without throwing.
 */

import path from 'node:path';
import { writeFileSync } from 'node:fs';
import { analysisFromFrame } from '../../src/core/audio/analysis';
import { renderFrame } from '../../src/core/render/frame';
import { DEFAULT_VISUALIZER, compOf } from '../../src/core/scene/defaults';
import { drawVisualizerV2 } from '../../src/core/visualizer/v2/draw';
import { GEOMETRY_IDS, GEOMETRY_LABELS, RENDER_STYLE_LABELS, RENDER_MATRIX, stylesFor } from '../../src/core/visualizer/v2/types';
import { canvasSurface, frameAt, montageProject, registerV2Fonts, type Cell } from '../v2-qa/render';
import { DIRS, makeChecker, rgbOf, type Check } from './common';

export interface MatrixResult {
  checks: Check[];
  combinations: Array<{ geometry: string; style: string; drawn: boolean; deviation: number }>;
  file: string;
}

export async function runMatrix(): Promise<MatrixResult> {
  const { checks, check } = makeChecker();
  registerV2Fonts();

  const combinations = GEOMETRY_IDS.flatMap((geometry) => stylesFor(geometry).map((style) => ({ geometry, style })));
  const columns = 6;
  const rows = Math.ceil(combinations.length / columns);
  const gap = 0.012;
  const cellW = (1 - gap * (columns + 1)) / columns;
  const cellH = (1 - gap * (rows + 1)) / rows;

  const cells: Cell[] = combinations.map((combination, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    return {
      label: `${GEOMETRY_LABELS[combination.geometry as keyof typeof GEOMETRY_LABELS]} · ${RENDER_STYLE_LABELS[combination.style as keyof typeof RENDER_STYLE_LABELS]}`,
      config: {
        ...DEFAULT_VISUALIZER,
        smoothing: 0,
        preset: 'linear',
        sensitivity: 0.75,
        geometry: combination.geometry,
        renderStyle: combination.style,
        motionStyle: 'groovy',
        palette: 'aurora',
        colorMode: 'gradient',
        intensity: 1,
        speed: 1,
        layerCount: 2,
      },
      x: gap + column * (cellW + gap),
      y: gap + row * (cellH + gap),
      w: cellW,
      h: cellH,
    };
  });

  const comp = compOf('16:9');
  const project = montageProject(cells, { width: comp.width, height: comp.height, labels: false, background: { from: '#0d1226', to: '#03040a' } });
  const surface = canvasSurface(comp.width, comp.height);
  const time = 7.3;
  const config = { ...DEFAULT_VISUALIZER, smoothing: 0, ...cells[0].config };
  const frame = frameAt(config, time);
  renderFrame(surface.ctx, {
    project,
    time,
    duration: 20,
    visualizer: frame,
    lyrics: null,
    tokens: { title: 'LJÓMA', artist: '', album: '', index: '1', total: '1', time: '0:00', playlist: '' },
    artwork: null,
    background: null,
    backgroundVideo: null,
    analysis: analysisFromFrame(frame, time, 0.3),
    showPlaceholders: false,
  });
  const file = path.join(DIRS.matrix, 'visualizer-v2-matrix-31.png');
  surface.save(file);

  const rgb = await rgbOf(file, comp.width, comp.height);
  const measured = combinations.map((combination, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const x0 = Math.round((gap + column * (cellW + gap)) * comp.width) + 4;
    const y0 = Math.round((gap + row * (cellH + gap)) * comp.height) + 4;
    const x1 = Math.round((gap + column * (cellW + gap) + cellW) * comp.width) - 4;
    const y1 = Math.round((gap + row * (cellH + gap) + cellH) * comp.height) - 4;
    let sum = 0;
    let sumSq = 0;
    let count = 0;
    for (let y = y0; y < y1; y += 2) {
      for (let x = x0; x < x1; x += 2) {
        const offset = (y * comp.width + x) * 3;
        const luma = 0.2126 * rgb[offset] + 0.7152 * rgb[offset + 1] + 0.0722 * rgb[offset + 2];
        sum += luma;
        sumSq += luma * luma;
        count += 1;
      }
    }
    const mean = sum / Math.max(1, count);
    const variance = sumSq / Math.max(1, count) - mean * mean;
    // How far the cell strays from the gradient it was drawn on.
    return { ...combination, drawn: variance > 6, deviation: Math.round(Math.sqrt(Math.max(0, variance)) * 100) / 100, mean: Math.round(mean * 10) / 10 };
  });

  const drawn = measured.filter((entry) => entry.drawn).length;
  const expected = GEOMETRY_IDS.reduce((total, geometry) => total + RENDER_MATRIX[geometry].length, 0);
  check(
    'M1',
    `V2 매트릭스 ${expected}조합 전부 렌더`,
    drawn === expected && combinations.length === expected,
    `${drawn}/${expected} 조합이 실제로 그려짐 (지오메트리 ${GEOMETRY_IDS.length}종 · 조합 ${combinations.length}개) · ${path.basename(file)}`,
    [file],
  );
  const weak = measured.filter((entry) => !entry.drawn).map((entry) => `${entry.geometry}/${entry.style}`);
  check('M2', '매트릭스 조합에 빠진 칸 없음', weak.length === 0, weak.length ? `미검출: ${weak.join(', ')}` : `빠진 조합 0개 · 최소 편차 ${Math.min(...measured.map((entry) => entry.deviation))}`);

  // The matrix the code ships and the matrix the Inspector offers are one list.
  const perGeometry = GEOMETRY_IDS.map((geometry) => `${geometry}:${RENDER_MATRIX[geometry].length}`).join(' · ');
  check('M3', '지오메트리별 허용 스타일 목록', Object.keys(RENDER_MATRIX).length === 7, perGeometry);

  // A spot check that the drawing itself is V2 (not the legacy fallback).
  const probe = canvasSurface(180, 120);
  let calls = 0;
  const proxy = new Proxy(probe.ctx as any, {
    get(target, key) {
      const value = target[key];
      if (typeof value === 'function') {
        return (...args: unknown[]) => {
          calls += 1;
          return value.apply(target, args);
        };
      }
      return value;
    },
  });
  drawVisualizerV2(proxy as any, frameAt(cells[0].config as any, time), cells[0].config as any, { x: 0, y: 0, w: 180, h: 120 });
  check('M4', 'V2 렌더러가 실제로 그리기 호출을 함', calls > 20, `${calls} canvas 호출`);

  writeFileSync(
    path.join(DIRS.matrix, 'matrix-report.json'),
    JSON.stringify({ expected, combinations: measured }, null, 2),
  );
  return { checks, combinations: measured, file };
}
