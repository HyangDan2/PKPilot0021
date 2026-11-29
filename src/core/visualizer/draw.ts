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

function paintFor(ctx: Ctx, config: VisualizerConfig, rect: PixelRect): Paint {
  if (config.colorMode === 'solid') return config.color1;
  if (typeof ctx.createLinearGradient !== 'function') return config.color1;
  const angle = ((config.gradientAngle || 0) * Math.PI) / 180;
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const half = Math.hypot(rect.w, rect.h) / 2;
  const gradient = ctx.createLinearGradient(
    cx - Math.cos(angle) * half,
    cy - Math.sin(angle) * half,
    cx + Math.cos(angle) * half,
    cy + Math.sin(angle) * half,
  );
  gradient.addColorStop(0, config.color1);
  gradient.addColorStop(1, config.color2);
  return gradient;
}

function withGlow(ctx: Ctx, config: VisualizerConfig, draw: () => void): void {
  const glow = Math.max(0, config.glow);
  if (glow > 0) {
    ctx.save();
    ctx.shadowColor = config.glowColor || config.color2;
    ctx.shadowBlur = glow * 36;
    draw();
    ctx.restore();
  } else {
    draw();
  }
}

/** Bar widths for a linear/mirrored/block/dot layout. */
export function barGeometry(count: number, rect: PixelRect, barWidth: number, barSpacing: number): Array<{ x: number; w: number }> {
  if (count <= 0) return [];
  const slot = rect.w / count;
  const width = Math.max(1, slot * Math.min(1, Math.max(0.05, barWidth)) * (1 - Math.min(0.9, Math.max(0, barSpacing)) * 0.5));
  return Array.from({ length: count }, (_, index) => ({
    x: rect.x + index * slot + (slot - width) / 2,
    w: width,
  }));
}

function drawColumns(
  ctx: Ctx,
  bars: Float32Array,
  config: VisualizerConfig,
  rect: PixelRect,
  mirrored: boolean,
): void {
  const count = bars.length;
  const geometry = barGeometry(count, rect, config.barWidth, config.barSpacing);
  const paint = paintFor(ctx, config, rect);
  withGlow(ctx, config, () => {
    ctx.fillStyle = paint;
    for (let i = 0; i < count; i += 1) {
      const value = Math.min(1, Math.max(0, bars[i]));
      const full = mirrored ? rect.h / 2 : rect.h;
      const height = Math.max(1, value * full);
      const { x, w } = geometry[i];
      ctx.beginPath();
      if (config.style === 'dots') {
        const size = Math.max(1.5, Math.min(w, mirrored ? full * 0.5 : full * 0.5) * 0.9);
        const cx = x + w / 2;
        if (mirrored) {
          ctx.arc(cx, rect.y + rect.h / 2 - height + size / 2, size / 2, 0, Math.PI * 2);
          ctx.arc(cx, rect.y + rect.h / 2 + height - size / 2, size / 2, 0, Math.PI * 2);
        } else {
          ctx.arc(cx, rect.y + rect.h - height + size / 2, size / 2, 0, Math.PI * 2);
        }
        ctx.fill();
      } else if (config.style === 'outline') {
        ctx.lineWidth = Math.max(1, Math.min(2.4, w * 0.18));
        ctx.strokeStyle = paint;
        if (mirrored) {
          const center = rect.y + rect.h / 2;
          ctx.strokeRect(x, center - height, w, height);
          ctx.strokeRect(x, center, w, height);
        } else {
          ctx.strokeRect(x, rect.y + rect.h - height, w, height);
        }
      } else if (mirrored) {
        const center = rect.y + rect.h / 2;
        ctx.fillRect(x, center - height, w, height);
        ctx.fillRect(x, center, w, height);
      } else {
        ctx.fillRect(x, rect.y + rect.h - height, w, height);
      }
    }
  });
}

function drawBlocks(ctx: Ctx, bars: Float32Array, config: VisualizerConfig, rect: PixelRect): void {
  const count = bars.length;
  const cells = Math.max(6, Math.min(18, Math.round(rect.h / 18)));
  const geometry = barGeometry(count, rect, config.barWidth, config.barSpacing);
  const paint = paintFor(ctx, config, rect);
  const cellGap = Math.max(1, rect.h * 0.012);
  const cellHeight = rect.h / cells - cellGap;
  withGlow(ctx, config, () => {
    ctx.fillStyle = paint;
    for (let i = 0; i < count; i += 1) {
      const value = Math.min(1, Math.max(0, bars[i]));
      const lit = Math.round(value * cells);
      for (let cell = 0; cell < cells; cell += 1) {
        const y = rect.y + rect.h - (cell + 1) * (cellHeight + cellGap);
        ctx.globalAlpha = cell < lit ? 1 : 0.1;
        ctx.fillRect(geometry[i].x, y, geometry[i].w, Math.max(1, cellHeight));
      }
    }
    ctx.globalAlpha = 1;
  });
}

function drawDots(ctx: Ctx, bars: Float32Array, config: VisualizerConfig, rect: PixelRect): void {
  const count = bars.length;
  const geometry = barGeometry(count, rect, config.barWidth, config.barSpacing);
  const paint = paintFor(ctx, config, rect);
  withGlow(ctx, config, () => {
    ctx.fillStyle = paint;
    for (let i = 0; i < count; i += 1) {
      const value = Math.min(1, Math.max(0, bars[i]));
      const radius = Math.max(1, (geometry[i].w / 2) * (0.5 + value * 1.4));
      const cy = rect.y + rect.h - radius;
      ctx.beginPath();
      ctx.arc(geometry[i].x + geometry[i].w / 2, cy, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

function drawOrbit(ctx: Ctx, bars: Float32Array, config: VisualizerConfig, rect: PixelRect): void {
  const count = bars.length;
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const extent = Math.min(rect.w, rect.h) / 2;
  const inner = extent * Math.min(0.95, Math.max(0.05, config.radius));
  const maxLength = Math.max(2, extent - inner);
  const paint = paintFor(ctx, config, rect);
  const half = Math.max(1, Math.floor(count / 2));
  withGlow(ctx, config, () => {
    ctx.strokeStyle = paint;
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(1, (2 * Math.PI * inner) / count * Math.max(0.1, config.barWidth) * 1.6);
    for (let i = 0; i < count; i += 1) {
      const ring = i % 2;
      const slot = Math.floor(i / 2);
      const angle = (slot / half) * Math.PI * 2 - Math.PI / 2 + (ring ? Math.PI / half : 0);
      const value = Math.min(1, Math.max(0, bars[i]));
      const base = inner * (ring ? 1 : 0.72);
      const length = Math.max(1, value * maxLength * (ring ? 0.72 : 1));
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(angle) * base, cy + Math.sin(angle) * base);
      ctx.lineTo(cx + Math.cos(angle) * (base + length), cy + Math.sin(angle) * (base + length));
      ctx.stroke();
    }
  });
}

export function drawVisualizer(ctx: Ctx, frame: VisualizerFrame, config: VisualizerConfig, rect: PixelRect): void {
  if (config.preset === 'off' || rect.w <= 0 || rect.h <= 0) return;
  const bars = frame.bars;
  const count = bars.length;
  if (count === 0) return;

  if (config.preset === 'linear' || config.preset === 'mirrored') {
    drawColumns(ctx, bars, config, rect, config.preset === 'mirrored');
    return;
  }

  if (config.preset === 'blocks') {
    drawBlocks(ctx, bars, config, rect);
    return;
  }

  if (config.preset === 'dots') {
    drawDots(ctx, bars, config, rect);
    return;
  }

  if (config.preset === 'circular') {
    const cx = rect.x + rect.w / 2;
    const cy = rect.y + rect.h / 2;
    const extent = Math.min(rect.w, rect.h) / 2;
    const inner = extent * Math.min(0.95, Math.max(0.05, config.radius));
    const maxLength = Math.max(2, extent - inner);
    const paint = paintFor(ctx, config, rect);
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

  if (config.preset === 'orbit') {
    drawOrbit(ctx, bars, config, rect);
    return;
  }

  if (config.preset === 'waveform') {
    const wave = frame.wave.length ? frame.wave : bars;
    const mid = rect.y + rect.h / 2;
    const amplitude = (rect.h / 2) * Math.min(1, 0.85 + config.sensitivity * 0.1);
    const paint = paintFor(ctx, config, rect);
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
    const paint = paintFor(ctx, config, rect);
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
