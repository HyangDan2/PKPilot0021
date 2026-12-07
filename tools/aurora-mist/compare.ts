/**
 * Builds the before/after review sheet: Gate 2's Aurora Mist (rendered from the
 * baseline commit in a clean worktree) beside Polish 01's, at the pair of
 * moments the work order cares about — the veil alone, and the veil behind the
 * visualizer under a title.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Canvas, Image } from 'skia-canvas';
import { registerFonts } from '../../companion/src/canvas';

const W = 1920;
const H = 1080;
const PAD = 40;
const LABEL = 64;

function load(file: string): Image {
  const image = new Image();
  image.src = readFileSync(file);
  return image;
}

function tile(ctx: CanvasRenderingContext2D, image: Image, x: number, y: number, title: string) {
  ctx.drawImage(image as unknown as CanvasImageSource, x, y, W, H);
  ctx.fillStyle = 'rgba(4,6,14,0.72)';
  ctx.fillRect(x, y, 640, 76);
  ctx.fillStyle = '#eef2ff';
  ctx.font = '600 38px Pretendard, sans-serif';
  ctx.fillText(title, x + 24, y + 52);
}

export function compose(sourceDir: string, beforeDir: string, outFile: string): void {
  registerFonts(['/workspace/.tools/fonts', '/usr/share/fonts']);
  mkdirSync(join(outFile, '..'), { recursive: true });
  const rows: Array<[string, string, string, string]> = [
    ['before-01-mist-alone.png', '01-mist-alone.png', 'Gate 2 · Aurora Mist alone', 'Polish 01 · Aurora Mist alone'],
    ['before-04-mist-visualizer-title.png', '05-mist-visualizer-title.png', 'Gate 2 · behind the visualizer', 'Polish 01 · behind the visualizer'],
  ];
  const sheet = new Canvas(W * 2 + PAD * 3, LABEL * 2 + (H + PAD) * rows.length + PAD);
  const ctx = sheet.getContext('2d') as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = '#05060d';
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  ctx.fillStyle = '#dfe6ff';
  ctx.font = '600 38px Pretendard, sans-serif';
  ctx.fillText('LJÓMA — Aurora Mist Polish 01', PAD, 56);
  rows.forEach(([beforeFile, afterFile, beforeTitle, afterTitle], row) => {
    const y = LABEL + PAD + row * (H + PAD);
    tile(ctx, load(join(beforeDir, beforeFile)), PAD, y, beforeTitle);
    tile(ctx, load(join(sourceDir, 'stills', afterFile)), PAD + W + PAD, y, afterTitle);
  });
  writeFileSync(outFile, sheet.toBufferSync('png') as Buffer);
  console.log('comparison →', outFile);
}
