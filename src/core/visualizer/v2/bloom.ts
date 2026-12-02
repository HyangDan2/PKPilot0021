/**
 * Multi-pass offscreen additive bloom for Visualizer V2.2.
 *
 * Draws the shape once onto a scratch buffer, downsamples through two blurred
 * passes (tight inner halo + wide atmospheric glow), and composites them with
 * `lighter` before the caller draws the crisp core on top.
 *
 * Pure & deterministic: same input frame → identical pixels. Gracefully falls
 * back to single-pass `shadowBlur` in headless/mock environments that lack
 * `document.createElement('canvas')` or `ctx.filter`.
 */

type Ctx = CanvasRenderingContext2D;

interface ScratchLayer {
  canvas: HTMLCanvasElement;
  ctx: Ctx;
}

let coreBuf: ScratchLayer | null = null;
let halfBuf: ScratchLayer | null = null;
let quarterBuf: ScratchLayer | null = null;

function ensureScratch(current: ScratchLayer | null, w: number, h: number): ScratchLayer | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  const targetW = Math.max(1, Math.min(2048, Math.ceil(w)));
  const targetH = Math.max(1, Math.min(2048, Math.ceil(h)));
  if (current && current.canvas.width === targetW && current.canvas.height === targetH) {
    current.ctx.setTransform(1, 0, 0, 1, 0, 0);
    current.ctx.clearRect(0, 0, targetW, targetH);
    return current;
  }
  const canvas = current?.canvas ?? document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, targetW, targetH);
  return { canvas, ctx };
}

export interface BloomOptions {
  /** Logical bounding box in the caller's coordinate space. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Bloom strength 0…1. */
  amount: number;
  /** Fallback shadow colour when offscreen bloom is unavailable. */
  haloColor: string;
}

/**
 * Renders a two-pass additive bloom behind the main shape.
 * Returns `true` if offscreen bloom succeeded, `false` if caller should use
 * the lightweight `shadowBlur` fallback.
 */
export function drawMultiPassBloom(
  target: Ctx,
  options: BloomOptions,
  renderCore: (ctx: Ctx) => void,
): boolean {
  const { x, y, w, h, amount } = options;
  if (amount <= 0.001 || w < 4 || h < 4) return false;
  if (typeof target.drawImage !== 'function') return false;

  // Pad around the layer box so wide halos never clip at the layer edges.
  const pad = Math.min(96, Math.max(24, Math.min(w, h) * 0.16));
  const fullW = w + pad * 2;
  const fullH = h + pad * 2;

  coreBuf = ensureScratch(coreBuf, fullW, fullH);
  if (!coreBuf) return false;

  // 1. Render the clean shape into the scratch core buffer.
  coreBuf.ctx.save();
  coreBuf.ctx.translate(-x + pad, -y + pad);
  renderCore(coreBuf.ctx);
  coreBuf.ctx.restore();

  // 2. Tight halo (1/2 scale) + wide atmospheric halo (1/4 scale).
  const halfW = Math.max(2, Math.ceil(fullW * 0.5));
  const halfH = Math.max(2, Math.ceil(fullH * 0.5));
  const quarterW = Math.max(2, Math.ceil(fullW * 0.25));
  const quarterH = Math.max(2, Math.ceil(fullH * 0.25));

  halfBuf = ensureScratch(halfBuf, halfW, halfH);
  quarterBuf = ensureScratch(quarterBuf, quarterW, quarterH);
  if (!halfBuf || !quarterBuf) return false;

  const tightBlur = Math.max(2, Math.min(18, amount * 14));
  const wideBlur = Math.max(4, Math.min(32, amount * 26));

  halfBuf.ctx.save();
  if ('filter' in halfBuf.ctx) halfBuf.ctx.filter = `blur(${tightBlur.toFixed(1)}px)`;
  halfBuf.ctx.drawImage(coreBuf.canvas, 0, 0, halfW, halfH);
  halfBuf.ctx.restore();

  quarterBuf.ctx.save();
  if ('filter' in quarterBuf.ctx) quarterBuf.ctx.filter = `blur(${wideBlur.toFixed(1)}px)`;
  quarterBuf.ctx.drawImage(halfBuf.canvas, 0, 0, quarterW, quarterH);
  quarterBuf.ctx.restore();

  // 3. Composite both bloom passes additively onto the target canvas.
  const prevAlpha = target.globalAlpha;
  target.save();
  target.globalCompositeOperation = 'lighter';
  target.globalAlpha = prevAlpha * Math.min(0.65, amount * 0.62);
  target.drawImage(halfBuf.canvas, x - pad, y - pad, fullW, fullH);
  target.globalAlpha = prevAlpha * Math.min(0.5, amount * 0.45);
  target.drawImage(quarterBuf.canvas, x - pad, y - pad, fullW, fullH);
  target.restore();

  return true;
}
