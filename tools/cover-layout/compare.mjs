/**
 * Cover Layout — comparison helpers shared by the parity tools.
 *
 * `ssim` is the standard structural measure on luma with 8×8 windows;
 * `writeComparison` lays preview | export | amplified difference side by side so
 * a person can see where (and how little) two frames differ.
 */

import { writeFile } from 'node:fs/promises';
import { Canvas } from 'skia-canvas';

/** Global SSIM on luma (8×8 windows). */
export function ssim(a, b, width, height) {
  const C1 = (0.01 * 255) ** 2;
  const C2 = (0.03 * 255) ** 2;
  const luma = (buffer) => {
    const out = new Float64Array(width * height);
    for (let i = 0, p = 0; i < buffer.length; i += 3, p += 1) {
      out[p] = 0.299 * buffer[i] + 0.587 * buffer[i + 1] + 0.114 * buffer[i + 2];
    }
    return out;
  };
  const la = luma(a);
  const lb = luma(b);
  const block = 8;
  let total = 0;
  let windows = 0;
  for (let y = 0; y + block <= height; y += block) {
    for (let x = 0; x + block <= width; x += block) {
      let sa = 0;
      let sb = 0;
      let saa = 0;
      let sbb = 0;
      let sab = 0;
      for (let dy = 0; dy < block; dy += 1) {
        for (let dx = 0; dx < block; dx += 1) {
          const index = (y + dy) * width + (x + dx);
          const va = la[index];
          const vb = lb[index];
          sa += va;
          sb += vb;
          saa += va * va;
          sbb += vb * vb;
          sab += va * vb;
        }
      }
      const n = block * block;
      const ma = sa / n;
      const mb = sb / n;
      const va = saa / n - ma * ma;
      const vb = sbb / n - mb * mb;
      const cov = sab / n - ma * mb;
      total += ((2 * ma * mb + C1) * (2 * cov + C2)) / ((ma * ma + mb * mb + C1) * (va + vb + C2));
      windows += 1;
    }
  }
  return windows ? total / windows : 0;
}

/** Preview | export | amplified difference, in one picture. */
export async function writeComparison(file, a, b, width, height) {
  const gap = 12;
  const canvas = new Canvas(width * 3 + gap * 2, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0a0d18';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const paint = (buffer, at) => {
    const image = ctx.createImageData(width, height);
    for (let i = 0; i < width * height; i += 1) {
      image.data[i * 4] = buffer[i * 3];
      image.data[i * 4 + 1] = buffer[i * 3 + 1];
      image.data[i * 4 + 2] = buffer[i * 3 + 2];
      image.data[i * 4 + 3] = 255;
    }
    const tile = new Canvas(width, height);
    tile.getContext('2d').putImageData(image, 0, 0);
    ctx.drawImage(tile, at, 0);
  };
  paint(a, 0);
  paint(b, width + gap);
  const diff = Buffer.alloc(a.length);
  for (let i = 0; i < a.length; i += 1) diff[i] = Math.min(255, Math.abs(a[i] - b[i]) * 8);
  paint(diff, (width + gap) * 2);
  await writeFile(file, canvas.toBufferSync('png'));
}
