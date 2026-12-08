/**
 * Cover Layout — shared QA helpers.
 *
 * Fonts, the offscreen surface the Skia render path expects, image loading and
 * the contact-sheet layout. `main.ts` (cover QA) and `lyrics.ts` (lyrics QA)
 * both draw through the shipping render path, so they share this plumbing.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Canvas, FontLibrary, Image } from 'skia-canvas';
import { setTileCanvasFactory } from '../../src/core/render/effects';
import { clearBackdropCaches } from '../../src/core/render/backdrop';

let fontsReady = false;

export function useFonts(fontDir: string): void {
  if (fontsReady) return;
  const files = ['Pretendard-Bold.otf', 'Pretendard-SemiBold.otf', 'Pretendard-Medium.otf', 'Pretendard-Regular.otf'].map((name) =>
    join(fontDir, name),
  );
  for (const family of ['Pretendard', 'system-ui', 'sans-serif']) {
    try {
      FontLibrary.use(family, files);
    } catch {
      /* a missing font must not stop the render */
    }
  }
  fontsReady = true;
}

export function installSkiaSurface(): void {
  clearBackdropCaches();
  setTileCanvasFactory((width: number, height: number) => {
    const canvas = new Canvas(width, height);
    return canvas as unknown as { width: number; height: number; getContext(type: '2d'): CanvasRenderingContext2D | null };
  });
}

export function load(path: string): Image {
  const image = new Image();
  image.src = readFileSync(path);
  return image;
}

export function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, color = '#dfe4ff', weight = 600): void {
  ctx.save();
  ctx.font = `${weight} ${size}px Pretendard, sans-serif`;
  ctx.fillStyle = color;
  ctx.textBaseline = 'top';
  ctx.fillText(text, x, y);
  ctx.restore();
}

export interface SheetCell {
  canvas: Canvas;
  label: string;
}

/** A dark contact sheet: cells with an optional caption under each. */
export function sheet(cells: SheetCell[], columns: number, cellWidth = 640, title?: string, cellAspect = 9 / 16): Canvas {
  const gap = 20;
  const pad = 34;
  const titleH = title ? 58 : 0;
  const cellHeight = Math.round(cellWidth * cellAspect);
  const labelH = 32;
  const rows = Math.ceil(cells.length / columns);
  const width = pad * 2 + columns * cellWidth + (columns - 1) * gap;
  const height = pad * 2 + titleH + rows * (cellHeight + labelH) + (rows - 1) * gap;
  const canvas = new Canvas(width, height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = '#0a0d18';
  ctx.fillRect(0, 0, width, height);
  if (title) label(ctx, title, pad, pad, 26, '#eef1ff', 700);
  cells.forEach((cell, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const x = pad + column * (cellWidth + gap);
    const y = pad + titleH + row * (cellHeight + labelH + gap);
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 18;
    ctx.drawImage(cell.canvas as unknown as CanvasImageSource, x, y, cellWidth, cellHeight);
    ctx.restore();
    label(ctx, cell.label, x + 2, y + cellHeight + 8, 16, '#c7cff2', 500);
  });
  return canvas;
}

export function save(canvas: Canvas, path: string): void {
  writeFileSync(path, canvas.toBufferSync('png') as Buffer);
}
