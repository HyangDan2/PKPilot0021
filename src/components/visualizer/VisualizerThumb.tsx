import { useEffect, useRef } from 'react';
import { DEFAULT_VISUALIZER } from '../../core/scene/defaults';
import type { VisualizerConfig } from '../../core/scene/types';
import type { VisualizerFrame } from '../../core/visualizer/frame';
import { drawVisualizerV2 } from '../../core/visualizer/v2/draw';

/**
 * One preview surface for every visualizer thumbnail.
 *
 * The Preset Library, the Shape tab and the Render Style chips all draw through
 * `drawVisualizerV2` — the same entry point the preview canvas and the offline
 * renderer use — with the same backdrop and the same synthetic "track", so two
 * cards can be compared without wondering whether a difference is the look or
 * the picture behind it.
 *
 * The frame is deterministic: the same bars at the same clock for every card and
 * every run, which is what makes the thumbnails comparable and the QA contact
 * sheets reproducible.
 */

export const PREVIEW_WIDTH = 320;
export const PREVIEW_HEIGHT = 180;

/** Deterministic synthetic musical spectrum shared by every thumbnail. */
export function makePreviewFrame(count: number): VisualizerFrame {
  const bars = new Float32Array(count);
  const wave = new Float32Array(64);
  for (let i = 0; i < count; i += 1) {
    const u = i / Math.max(1, count - 1);
    const bass = Math.exp(-Math.pow((u - 0.16) / 0.14, 2)) * 0.92;
    const mid = Math.exp(-Math.pow((u - 0.48) / 0.18, 2)) * 0.72;
    const high = Math.exp(-Math.pow((u - 0.78) / 0.14, 2)) * 0.56;
    const ripple = 0.14 * Math.sin(u * Math.PI * 11) + 0.08 * Math.cos(u * Math.PI * 23);
    bars[i] = Math.min(1, Math.max(0.06, bass + mid + high + ripple));
  }
  for (let i = 0; i < wave.length; i += 1) {
    const u = i / wave.length;
    wave[i] = Math.sin(u * Math.PI * 6) * 0.6 + Math.sin(u * Math.PI * 15) * 0.25;
  }
  return { bars, wave, level: 0.72, bass: 0.85, mid: 0.65, treble: 0.5, peak: 0.94, progress: 0.42, time: 1.8 };
}

/** The one backdrop every card is drawn on (deep studio vignette). */
export function paintPreviewBackdrop(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const bg = ctx.createRadialGradient(width * 0.5, height * 0.48, 8, width * 0.5, height * 0.5, width * 0.68);
  bg.addColorStop(0, '#12182d');
  bg.addColorStop(1, '#060811');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);
}

/** Draws one visualizer configuration into a thumbnail canvas. */
export function drawThumbnail(canvas: HTMLCanvasElement, config: Partial<VisualizerConfig>): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  paintPreviewBackdrop(ctx, w, h);
  const cfg: VisualizerConfig = { ...DEFAULT_VISUALIZER, ...config };
  const count = Math.max(24, Math.min(96, cfg.barCount ?? 56));
  const frame = makePreviewFrame(count);
  const rect = { x: w * 0.04, y: h * 0.12, w: w * 0.92, h: h * 0.76 };
  drawVisualizerV2(ctx, frame, cfg, rect);
}

/** A canvas that draws `config`, redrawn only when the look actually changes. */
export function VisualizerThumb({
  config,
  className = 'viz-card-canvas',
  width = PREVIEW_WIDTH,
  height = PREVIEW_HEIGHT,
  label,
}: {
  config: Partial<VisualizerConfig>;
  className?: string;
  width?: number;
  height?: number;
  label?: string;
}) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const signature = JSON.stringify(config);
  useEffect(() => {
    const canvas = ref.current;
    if (canvas) drawThumbnail(canvas, JSON.parse(signature) as Partial<VisualizerConfig>);
  }, [signature]);
  return <canvas ref={ref} width={width} height={height} className={className} aria-label={label} role={label ? 'img' : undefined} />;
}
