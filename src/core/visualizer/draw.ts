import type { VisualizerConfig } from '../scene/types';
import type { VisualizerFrame } from './frame';

export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

type Ctx = CanvasRenderingContext2D;
type Paint = string | CanvasGradient;

function paintFor(ctx: Ctx, config: VisualizerConfig, rect: PixelRect, vertical: boolean): Paint {
  if (config.colorMode === 'solid') return config.color1;
  if (typeof ctx.createLinearGradient !== 'function') return config.color1;
  const gradient = vertical
    ? ctx.createLinearGradient(rect.x, rect.y + rect.h, rect.x, rect.y)
    : ctx.createLinearGradient(rect.x, rect.y, rect.x + rect.w, rect.y);
  gradient.addColorStop(0, config.color1);
  gradient.addColorStop(1, config.color2);
  return gradient;
}

function withGlow(ctx: Ctx, config: VisualizerConfig, draw: () => void): void {
  const glow = Math.max(0, config.glow);
  if (glow > 0) {
    ctx.save();
    ctx.shadowColor = config.color2;
    ctx.shadowBlur = glow * 36;
    draw();
    ctx.restore();
  } else {
    draw();
  }
}

/** Bar widths for a linear/mirrored layout. */
export function barGeometry(count: number, rect: PixelRect, barWidth: number, barSpacing: number): Array<{ x: number; w: number }> {
  if (count <= 0) return [];
  const slot = rect.w / count;
  const width = Math.max(1, slot * Math.min(1, Math.max(0.05, barWidth)) * (1 - Math.min(0.9, Math.max(0, barSpacing)) * 0.5));
  return Array.from({ length: count }, (_, index) => ({
    x: rect.x + index * slot + (slot - width) / 2,
    w: width,
  }));
}

export function drawVisualizer(ctx: Ctx, frame: VisualizerFrame, config: VisualizerConfig, rect: PixelRect): void {
  if (config.preset === 'off' || rect.w <= 0 || rect.h <= 0) return;
  const bars = frame.bars;
  const count = bars.length;
  if (count === 0) return;

  if (config.preset === 'linear' || config.preset === 'mirrored') {
    const geometry = barGeometry(count, rect, config.barWidth, config.barSpacing);
    const paint = paintFor(ctx, config, rect, true);
    withGlow(ctx, config, () => {
      ctx.fillStyle = paint;
      for (let i = 0; i < count; i += 1) {
        const value = Math.min(1, Math.max(0, bars[i]));
        const height = Math.max(1, value * rect.h * (config.preset === 'mirrored' ? 0.5 : 1));
        const x = geometry[i].x;
        const w = geometry[i].w;
        if (config.preset === 'mirrored') {
          const center = rect.y + rect.h / 2;
          ctx.fillRect(x, center - height, w, height);
          ctx.fillRect(x, center, w, height);
        } else {
          ctx.fillRect(x, rect.y + rect.h - height, w, height);
        }
      }
    });
    return;
  }

  if (config.preset === 'circular') {
    const cx = rect.x + rect.w / 2;
    const cy = rect.y + rect.h / 2;
    const extent = Math.min(rect.w, rect.h) / 2;
    const inner = extent * Math.min(0.95, Math.max(0.05, config.radius));
    const maxLength = Math.max(2, extent - inner);
    const paint = paintFor(ctx, config, rect, false);
    withGlow(ctx, config, () => {
      ctx.strokeStyle = paint;
      ctx.lineCap = 'round';
      ctx.lineWidth = Math.max(1, (2 * Math.PI * inner) / count * Math.max(0.1, config.barWidth) * 0.8);
      for (let i = 0; i < count; i += 1) {
        const angle = (i / count) * Math.PI * 2 - Math.PI / 2;
        const value = Math.min(1, Math.max(0, bars[i]));
        const length = Math.max(1, value * maxLength);
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner);
        ctx.lineTo(cx + Math.cos(angle) * (inner + length), cy + Math.sin(angle) * (inner + length));
        ctx.stroke();
      }
    });
    return;
  }

  if (config.preset === 'waveform') {
    const wave = frame.wave.length ? frame.wave : bars;
    const mid = rect.y + rect.h / 2;
    const amplitude = (rect.h / 2) * Math.min(1, 0.85 + config.sensitivity * 0.1);
    const paint = paintFor(ctx, config, rect, false);
    withGlow(ctx, config, () => {
      ctx.strokeStyle = paint;
      ctx.lineWidth = Math.max(1.5, rect.h * 0.02);
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = 0; i < wave.length; i += 1) {
        const x = rect.x + (rect.w * i) / (wave.length - 1 || 1);
        const y = mid - Math.max(-1, Math.min(1, wave[i])) * amplitude;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    });
    return;
  }

  if (config.preset === 'progress') {
    const height = Math.max(2, rect.h * 0.12);
    const y = rect.y + (rect.h - height) / 2;
    const radius = height / 2;
    const paint = paintFor(ctx, config, rect, false);
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    roundedRect(ctx, rect.x, y, rect.w, height, radius);
    ctx.fill();
    ctx.fillStyle = paint;
    const progress = Math.min(1, Math.max(0, frame.progress));
    if (progress > 0) {
      roundedRect(ctx, rect.x, y, Math.max(height, rect.w * progress), height, radius);
      ctx.fill();
    }
    ctx.restore();
  }
}

export function roundedRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.max(0, Math.min(r, Math.min(w, h) / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.arcTo(x + w, y, x + w, y + radius, radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius);
  ctx.lineTo(x + radius, y + h);
  ctx.arcTo(x, y + h, x, y + h - radius, radius);
  ctx.lineTo(x, y + radius);
  ctx.arcTo(x, y, x + radius, y, radius);
  ctx.closePath();
}
