/**
 * Visualizer Engine V2.4 — After Effects Audio Spectrum Overlay Renderer.
 *
 * 100% transparent overlay — NEVER paints or dims the background image/video.
 * Renders crisp pure-white hot-core pills/dots/waves wrapped in a multi-pass
 * colored optical glow aura (inspired by After Effects Audio Spectrum):
 *   - `ae-horizon` : Full-width horizontal mirrored pill-dot spectrum (L->R musical curve)
 *   - `ae-center`  : Center-symmetrical horizontal mirrored pill-dot spectrum
 *   - `ae-ring`    : Clean circular mirrored pill-dot ring (transparent center)
 *   - `ae-eclipse` : Tilted -18° asymmetric elliptical mirrored pill-dot ring
 *   - `ae-wave`    : After Effects Analog Lines (crisp white wave + pastel echoes)
 *   - `ae-needle`  : Ultra-fine 1.5px hairline mirrored needle spectrum
 *
 * Pure & deterministic: preview and offline export render identical frames
 * with zero WebGL dependency and clean headless unit-test support.
 */

import type { VisualizerConfig, VisualizerShaderId } from '../../scene/types';
import type { VisualizerFrame } from '../frame';
import { coreStops, hexToRgba, sampleRamp } from './color';

export interface ShaderRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

type Ctx = CanvasRenderingContext2D;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Extracts razor-sharp musical spectrum magnitudes in [0, 1] for `count` bins.
 * Preserves crisp bin-to-bin contrast (tall spikes next to quiet dots) just
 * like After Effects Audio Spectrum.
 */
function sampleSpectrum(
  frame: VisualizerFrame,
  count: number,
  mode: 'horizon' | 'center' | 'ring',
  intensity: number,
): Float32Array {
  const out = new Float32Array(count);
  const bars = frame.bars;
  const n = bars ? bars.length : 0;
  if (n === 0) return out;

  const raw = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const u = count > 1 ? i / (count - 1) : 0;
    let srcU: number;
    if (mode === 'center') {
      // Bass in the middle, tapering cleanly to high frequencies at both edges
      srcU = Math.abs(u - 0.5) * 2;
    } else if (mode === 'ring') {
      // Smooth mirrored fold around the ring so the seam stays seamless
      const folded = u <= 0.5 ? u * 2 : (1 - u) * 2;
      srcU = Math.pow(folded, 0.85);
    } else {
      // Natural L->R musical frequency curve (bass/mid punch on left/mid, treble sparkle right)
      srcU = Math.pow(u, 0.78);
    }

    const pos = srcU * (n - 1);
    const i0 = Math.floor(pos);
    const i1 = Math.min(n - 1, i0 + 1);
    const frac = pos - i0;
    let v = (bars[i0] ?? 0) * (1 - frac) + (bars[i1] ?? 0) * frac;

    // Gentle frequency taper for horizon so quiet upper-treble bins settle into clean pearl dots
    if (mode === 'horizon') {
      const taper = 1 - Math.pow(u, 1.55) * 0.62;
      v *= taper;
    } else if (mode === 'center') {
      const env = Math.pow(Math.sin(u * Math.PI), 0.75);
      v *= 0.25 + 0.75 * env;
    }

    raw[i] = clamp(v * intensity, 0, 1.6);
  }

  // Local contrast sharpening: makes individual spikes pop dramatically beside quiet dots
  for (let i = 0; i < count; i += 1) {
    const prev = raw[Math.max(0, i - 1)];
    const curr = raw[i];
    const next = raw[Math.min(count - 1, i + 1)];
    const localAvg = (prev + curr + next) / 3;
    const sharpened = curr + (curr - localAvg) * 0.72;
    const shaped = Math.pow(clamp(sharpened, 0, 1.5), 1.32);
    // Gate very faint floor noise to 0 so quiet bins render as crisp pure pearl dots
    out[i] = shaped < 0.045 ? 0 : clamp(shaped, 0, 1);
  }

  return out;
}

/**
 * Draws a set of line segments in 3 optical passes (wide colored aura, tight
 * colored halo, crisp pure-white hot core) for authentic After Effects Glow.
 */
function strokeGlowingSegments(
  ctx: Ctx,
  segments: Array<{ x1: number; y1: number; x2: number; y2: number; u: number; amp: number }>,
  stops: string[],
  baseWidth: number,
  glowAmount: number,
  scale: number,
): void {
  const glowColor = sampleRamp(stops, 0.5);
  const g = clamp(glowAmount, 0, 1);

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Pass 1: Wide velvety colored optical aura
  if (g > 0.02) {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.strokeStyle = hexToRgba(glowColor, 0.42 * g);
    ctx.lineWidth = baseWidth * (2.5 + g * 1.1);
    ctx.shadowColor = hexToRgba(glowColor, 0.92 * g);
    ctx.shadowBlur = Math.max(4, 22 * scale * g);
    ctx.beginPath();
    for (let i = 0; i < segments.length; i += 1) {
      const s = segments[i];
      ctx.moveTo(s.x1, s.y1);
      ctx.lineTo(s.x2, s.y2);
    }
    ctx.stroke();
    ctx.restore();

    // Pass 2: Tight inner colored halo (gives the lavender/pastel rim around every white pill)
    ctx.save();
    ctx.strokeStyle = hexToRgba(glowColor, 0.65 * Math.min(1, g + 0.25));
    ctx.lineWidth = baseWidth * 1.48;
    ctx.shadowColor = hexToRgba(glowColor, 0.85 * g);
    ctx.shadowBlur = Math.max(2, 8 * scale * g);
    ctx.beginPath();
    for (let i = 0; i < segments.length; i += 1) {
      const s = segments[i];
      ctx.moveTo(s.x1, s.y1);
      ctx.lineTo(s.x2, s.y2);
    }
    ctx.stroke();
    ctx.restore();
  }

  // Pass 3: Razor-sharp pure white hot core
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.97)';
  ctx.lineWidth = baseWidth;
  ctx.shadowBlur = 0;
  ctx.beginPath();
  for (let i = 0; i < segments.length; i += 1) {
    const s = segments[i];
    ctx.moveTo(s.x1, s.y1);
    ctx.lineTo(s.x2, s.y2);
  }
  ctx.stroke();
  ctx.restore();
}

function drawHorizontalAe(
  ctx: Ctx,
  frame: VisualizerFrame,
  config: VisualizerConfig,
  rect: ShaderRect,
  mode: 'horizon' | 'center',
  needle: boolean,
): void {
  const count = clamp(Math.round(config.barCount ?? (needle ? 148 : 116)), 32, 220);
  const intensity = clamp(config.intensity ?? 1.05, 0.2, 2.5);
  const values = sampleSpectrum(frame, count, mode, intensity);
  const stops = coreStops(config);
  const glow = clamp(config.glow ?? 0.62, 0, 1);

  const step = rect.w / Math.max(1, count - 1);
  const scale = rect.w / 1280;
  const baseWidth = needle
    ? Math.max(1.1, Math.min(2.2, step * 0.22))
    : Math.max(2.0, Math.min(step * 0.44, 4.8 * scale));
  const cy = rect.y + rect.h * 0.5;
  const maxHalf = rect.h * 0.44;

  const segments: Array<{ x1: number; y1: number; x2: number; y2: number; u: number; amp: number }> = [];
  for (let i = 0; i < count; i += 1) {
    const u = count > 1 ? i / (count - 1) : 0;
    const x = rect.x + u * rect.w;
    const amp = values[i];
    // Quiet bins collapse to a 0.08px segment with round lineCap -> crisp glowing pearl dot!
    const halfLen = amp > 0 ? Math.max(0.08, amp * maxHalf) : 0.08;
    segments.push({
      x1: x,
      y1: cy - halfLen,
      x2: x,
      y2: cy + halfLen,
      u,
      amp,
    });
  }

  strokeGlowingSegments(ctx, segments, stops, baseWidth, glow, scale);
}

function drawRadialAe(
  ctx: Ctx,
  frame: VisualizerFrame,
  config: VisualizerConfig,
  rect: ShaderRect,
  asymmetricTilt: boolean,
): void {
  const count = clamp(Math.round(config.barCount ?? 120), 40, 220);
  const intensity = clamp(config.intensity ?? 1.05, 0.2, 2.5);
  const values = sampleSpectrum(frame, count, 'ring', intensity);
  const stops = coreStops(config);
  const glow = clamp(config.glow ?? 0.62, 0, 1);

  const cx = rect.x + rect.w * 0.5;
  const cy = rect.y + rect.h * 0.5;
  const short = Math.min(rect.w, rect.h);
  const scale = short / 720;
  const rx = asymmetricTilt ? rect.w * 0.34 : short * 0.31;
  const ry = asymmetricTilt ? rect.h * 0.24 : short * 0.31;
  const maxLen = short * 0.17;
  const baseWidth = Math.max(1.8, Math.min(4.4 * scale, (2 * Math.PI * Math.min(rx, ry)) / count * 0.42));

  const segments: Array<{ x1: number; y1: number; x2: number; y2: number; u: number; amp: number }> = [];
  ctx.save();
  ctx.translate(cx, cy);
  if (asymmetricTilt && typeof ctx.rotate === 'function') {
    ctx.rotate((-18 * Math.PI) / 180);
  }

  for (let i = 0; i < count; i += 1) {
    const u = i / count;
    const angle = u * Math.PI * 2 - Math.PI / 2;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const bx = cos * rx;
    const by = sin * ry;

    // Outward normal for ellipse
    const nxRaw = cos / Math.max(1, rx);
    const nyRaw = sin / Math.max(1, ry);
    const nLen = Math.hypot(nxRaw, nyRaw) || 1;
    const nx = nxRaw / nLen;
    const ny = nyRaw / nLen;

    const asymBoost = asymmetricTilt ? 0.25 + 1.35 * Math.pow(0.5 + 0.5 * Math.cos(angle + 0.45), 1.9) : 1;
    const amp = values[i] * asymBoost;
    const inner = amp > 0 ? Math.max(0.08, amp * maxLen * 0.42) : 0.08;
    const outer = amp > 0 ? Math.max(0.08, amp * maxLen * 0.92) : 0.08;

    segments.push({
      x1: bx - nx * inner,
      y1: by - ny * inner,
      x2: bx + nx * outer,
      y2: by + ny * outer,
      u,
      amp,
    });
  }

  strokeGlowingSegments(ctx, segments, stops, baseWidth, glow, scale);
  ctx.restore();
}

function drawAnalogWaveAe(
  ctx: Ctx,
  frame: VisualizerFrame,
  config: VisualizerConfig,
  rect: ShaderRect,
): void {
  const stops = coreStops(config);
  const glowColor = sampleRamp(stops, 0.5);
  const glow = clamp(config.glow ?? 0.65, 0, 1);
  const intensity = clamp(config.intensity ?? 1.0, 0.2, 2.5);
  const speed = clamp(config.speed ?? 1.0, 0.05, 4);
  const t = frame.time * speed;
  const wave = frame.wave;
  const bars = frame.bars;
  const scale = rect.w / 1280;
  const cy = rect.y + rect.h * 0.5;
  const pts = 180;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (let k = 2; k >= 0; k -= 1) {
    ctx.beginPath();
    for (let i = 0; i <= pts; i += 1) {
      const u = i / pts;
      const env = Math.pow(Math.sin(u * Math.PI), 1.35);
      const x = rect.x + u * rect.w;
      const wSample = wave && wave.length > 0 ? (wave[Math.floor(u * (wave.length - 1))] ?? 0) : 0;
      const bSample = bars && bars.length > 0 ? (bars[Math.floor(Math.pow(u, 0.8) * (bars.length - 1))] ?? 0) : 0;
      const harmonic =
        Math.sin(u * Math.PI * (6 + k * 3) - t * (2.2 + k * 0.6)) * (0.25 + bSample * 0.95) +
        wSample * (k === 0 ? 1.15 : 0.65);
      const amp = rect.h * (0.32 - k * 0.07) * env * intensity;
      const y = cy + harmonic * amp;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }

    if (k === 0) {
      if (glow > 0.02) {
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        ctx.strokeStyle = hexToRgba(glowColor, 0.55 * glow);
        ctx.lineWidth = Math.max(2.4, 5.5 * scale);
        ctx.shadowColor = hexToRgba(glowColor, 0.9 * glow);
        ctx.shadowBlur = Math.max(4, 18 * scale * glow);
        ctx.stroke();
        ctx.restore();
      }
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.96)';
      ctx.lineWidth = Math.max(1.2, 2.2 * scale);
      ctx.shadowBlur = 0;
      ctx.stroke();
    } else {
      ctx.strokeStyle = hexToRgba(sampleRamp(stops, k === 1 ? 0.3 : 0.75), 0.42 - k * 0.1);
      ctx.lineWidth = Math.max(0.9, (1.5 - k * 0.25) * scale);
      ctx.shadowBlur = 0;
      ctx.stroke();
    }
  }
  ctx.restore();
}

/**
 * Main entry point for V2.4 After Effects Audio Spectrum transparent overlays.
 */
export function drawShaderVisualizer(
  ctx: Ctx,
  frame: VisualizerFrame,
  config: VisualizerConfig,
  rect: ShaderRect,
  shader: VisualizerShaderId,
): void {
  if (rect.w <= 0 || rect.h <= 0) return;

  switch (shader) {
    case 'ae-horizon':
      drawHorizontalAe(ctx, frame, config, rect, 'horizon', false);
      break;
    case 'ae-center':
      drawHorizontalAe(ctx, frame, config, rect, 'center', false);
      break;
    case 'ae-needle':
      drawHorizontalAe(ctx, frame, config, rect, 'horizon', true);
      break;
    case 'ae-ring':
      drawRadialAe(ctx, frame, config, rect, false);
      break;
    case 'ae-eclipse':
      drawRadialAe(ctx, frame, config, rect, true);
      break;
    case 'ae-wave':
      drawAnalogWaveAe(ctx, frame, config, rect);
      break;
  }
}
