/**
 * Builds the review sheets for Reactive Polish 02.
 *
 *   reactive-before-after.png  the ring and the whole scene, baseline vs now,
 *                              at a quiet moment and on the kick
 *   spectrum-response.png      the bar field over ten seconds as a heat strip
 *                              plus the frame-peak curve, before and after
 *   aurora-reactivity.png      the veil quiet / on the kick, and the same kick
 *                              with Audio Reactive off
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Canvas, Image } from 'skia-canvas';
import { registerFonts } from '../../companion/src/canvas';

const W = 960;
const H = 540;
const PAD = 24;
const LABEL = 54;

function load(file: string): Image {
  const image = new Image();
  image.src = readFileSync(file);
  return image;
}

function tile(ctx: CanvasRenderingContext2D, image: Image, x: number, y: number, title: string, width = W, height = H) {
  ctx.drawImage(image as unknown as CanvasImageSource, x, y, width, height);
  ctx.fillStyle = 'rgba(4,6,14,0.72)';
  ctx.fillRect(x, y, Math.min(width, 660), 52);
  ctx.fillStyle = '#eef2ff';
  ctx.font = '600 28px Pretendard, sans-serif';
  ctx.fillText(title, x + 18, y + 36);
}

function heading(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size = 30) {
  ctx.fillStyle = '#dfe6ff';
  ctx.font = `600 ${size}px Pretendard, sans-serif`;
  ctx.fillText(text, x, y);
}

export function compose(out: string): void {
  registerFonts(['/workspace/.tools/fonts', '/usr/share/fonts']);

  // ── 1. stills sheet ─────────────────────────────────────────────────────
  {
    const rows: Array<[string, string, string, string]> = [
      ['01-ring-quiet.png', '01-ring-quiet.png', 'before · quiet bar', 'after · quiet bar'],
      ['02-ring-kick.png', '02-ring-kick.png', 'before · kick', 'after · kick'],
      ['05-scene-kick.png', '05-scene-kick.png', 'before · full scene', 'after · full scene'],
    ];
    const sheet = new Canvas(W * 2 + PAD * 3, LABEL + rows.length * (H + PAD) + PAD);
    const ctx = sheet.getContext('2d') as unknown as CanvasRenderingContext2D;
    ctx.fillStyle = '#05060d';
    ctx.fillRect(0, 0, sheet.width, sheet.height);
    heading(ctx, 'LJÓMA — Visualizer FFT response (Reactive Polish 02)', PAD, 40);
    rows.forEach(([before, after, left, right], row) => {
      const y = LABEL + row * (H + PAD);
      tile(ctx, load(join(out, 'before', 'stills', before)), PAD, y, left);
      tile(ctx, load(join(out, 'after', 'stills', after)), PAD + W + PAD, y, right);
    });
    writeFileSync(join(out, 'reactive-before-after.png'), sheet.toBufferSync('png') as Buffer);
    console.log('comparison → reactive-before-after.png');
  }

  // ── 2. spectrum + peak curve ────────────────────────────────────────────
  {
    const before = JSON.parse(readFileSync(join(out, 'before', 'spectrum.json'), 'utf8')) as { columns: number; rows: number; fps: number; values: number[][]; peaks: number[] };
    const after = JSON.parse(readFileSync(join(out, 'after', 'spectrum.json'), 'utf8')) as typeof before;
    const heatW = 1200;
    const heatH = 260;
    const chartH = 260;
    const sheet = new Canvas(heatW + PAD * 2, LABEL + (heatH + 26) * 2 + chartH + PAD * 2);
    const ctx = sheet.getContext('2d') as unknown as CanvasRenderingContext2D;
    ctx.fillStyle = '#05060d';
    ctx.fillRect(0, 0, sheet.width, sheet.height);
    heading(ctx, 'LJÓMA — Bar field over 10 s (drawn length)', PAD, 34);

    const drawHeat = (data: typeof after, x: number, y: number, title: string) => {
      for (let column = 0; column < heatW; column += 1) {
        const frame = data.values[Math.floor((column / heatW) * data.values.length)];
        for (let row = 0; row < data.rows; row += 1) {
          const value = Math.min(1.15, Math.max(0, frame[row]));
          // 0.2 (silent stub) → 1.18 (peak): a blue→cyan→amber ramp, so a
          // difference of a few percent is visible instead of washed to white.
          const t = Math.min(1, Math.max(0, (value - 0.2) / 0.98));
          const r = Math.round(20 + 235 * Math.pow(t, 1.7));
          const g = Math.round(30 + 200 * Math.pow(t, 0.9));
          const b = Math.round(70 + 120 * (1 - Math.pow(t, 0.6)));
          ctx.fillStyle = `rgb(${r},${g},${b})`;
          ctx.fillRect(x + column, y + (data.rows - 1 - row) * (heatH / data.rows), 1, Math.ceil(heatH / data.rows));
        }
      }
      // Badge last, so the strip's own cells cannot paint over it.
      ctx.fillStyle = 'rgba(4,6,14,0.78)';
      ctx.fillRect(x, y, 130, 36);
      ctx.fillStyle = '#eef2ff';
      ctx.font = '600 22px Pretendard, sans-serif';
      ctx.fillText(title, x + 12, y + 26);
    };
    drawHeat(before, PAD, 50, 'before');
    drawHeat(after, PAD, 50 + heatH + 26, 'after');

    // Peak curve.
    const chartY = 50 + (heatH + 26) * 2 + 34;
    heading(ctx, 'Frame peak (highest bar) — before vs after', PAD, chartY - 10, 24);
    const plot = { x: PAD, y: chartY, w: heatW, h: chartH - 40 };
    ctx.strokeStyle = 'rgba(220,228,255,0.25)';
    ctx.lineWidth = 1;
    ctx.strokeRect(plot.x, plot.y, plot.w, plot.h);
    for (const value of [0, 0.5, 1, 1.18]) {
      const y = plot.y + plot.h - (value / 1.2) * plot.h;
      ctx.strokeStyle = 'rgba(220,228,255,0.12)';
      ctx.beginPath();
      ctx.moveTo(plot.x, y);
      ctx.lineTo(plot.x + plot.w, y);
      ctx.stroke();
      ctx.fillStyle = 'rgba(220,228,255,0.5)';
      ctx.font = '500 16px Pretendard, sans-serif';
      ctx.fillText(value.toFixed(2), plot.x + 6, y - 4);
    }
    const drawLine = (peaks: number[], color: string) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      peaks.forEach((value, index) => {
        const x = plot.x + (index / (peaks.length - 1)) * plot.w;
        const y = plot.y + plot.h - (Math.min(1.2, value) / 1.2) * plot.h;
        if (index === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    };
    drawLine(before.peaks, '#7c8cff');
    drawLine(after.peaks, '#ffc861');
    ctx.fillStyle = '#7c8cff';
    ctx.font = '600 18px Pretendard, sans-serif';
    ctx.fillText('■ before', plot.x + plot.w - 230, plot.y - 6);
    ctx.fillStyle = '#ffc861';
    ctx.fillText('■ after', plot.x + plot.w - 130, plot.y - 6);
    writeFileSync(join(out, 'spectrum-response.png'), sheet.toBufferSync('png') as Buffer);
    console.log('comparison → spectrum-response.png');
  }

  // ── 3. aurora reactivity sheet ──────────────────────────────────────────
  {
    const rows: Array<[string, string, string, string]> = [
      ['03-mist-quiet.png', '04-mist-kick.png', 'after · quiet bar', 'after · kick — the veil rises'],
      ['06-scene-not-reactive.png', '05-scene-kick.png', 'same frame · Audio Reactive OFF', 'same frame · Audio Reactive ON'],
    ];
    const sheet = new Canvas(W * 2 + PAD * 3, LABEL + rows.length * (H + PAD) + PAD);
    const ctx = sheet.getContext('2d') as unknown as CanvasRenderingContext2D;
    ctx.fillStyle = '#05060d';
    ctx.fillRect(0, 0, sheet.width, sheet.height);
    heading(ctx, 'LJÓMA — Aurora Mist audio reactivity (Reactive Polish 02)', PAD, 40);
    rows.forEach(([left, right, leftTitle, rightTitle], row) => {
      const y = LABEL + row * (H + PAD);
      const leftFile = join(out, 'after', 'stills', left);
      const rightFile = join(out, 'after', 'stills', right);
      if (existsSync(leftFile)) tile(ctx, load(leftFile), PAD, y, leftTitle);
      if (existsSync(rightFile)) tile(ctx, load(rightFile), PAD + W + PAD, y, rightTitle);
    });
    writeFileSync(join(out, 'aurora-reactivity.png'), sheet.toBufferSync('png') as Buffer);
    console.log('comparison → aurora-reactivity.png');
  }
  mkdirSync(out, { recursive: true });
}
