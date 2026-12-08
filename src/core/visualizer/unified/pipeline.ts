/**
 * Unified visualizer — the pipeline.
 *
 * One entry point draws any layer LJÓMA can hold, and it draws it the same way
 * in the preview, in the exported frame and in the QA harness:
 *
 *   Audio Input → Spectrum Mapping → Motion → Shape + Render Style → Colour
 *              → Glow & Trail → (Preview | Export)
 *
 * The stages are the ones the stages always were; what is new is that they are
 * named, ordered and owned here instead of being spread between an entry point
 * in the geometry renderer and a second copy inside the AE renderer. Both
 * renderers are handed the same prepared field, the same resolved parameters and
 * the same colour plan, so the two can no longer disagree about what a layer's
 * `intensity`, `trail` or `palette` means.
 *
 * The stage the pipeline deliberately does not own is the audio analysis itself
 * (`visualizer/fft.ts` + `visualizer/frame.ts`): the FFT algorithm is frozen.
 */

import type { VisualizerConfig } from '../../scene/types';
import type { VisualizerFrame } from '../frame';
import { drawMultiPassBloom } from '../v2/bloom';
import { clampDirection, clampGeometry } from './vocabulary';
import { resolveColorPlan, type ColorPlan } from './colorPlan';
import { resolveVisualizerSpec, type GeometryParams, type PixelRect } from './contract';
import { drawGeometryShape } from './geometry';
import { mapSpectrum, mapSpectrumRing, type VisualizerSpectrumMapId } from '../v2/mapping';
import { modulateBars, shapeShift } from '../v2/motion';
import { drawShaderVisualizer, isSupportedShader } from '../v2/shader';

export type PipelineRenderer = 'ae' | 'geometry';

export interface VisualizerPipelineStage {
  name: 'audio' | 'mapping' | 'motion' | 'geometry' | 'color' | 'glow' | 'trail';
  /** What the stage was handed, for the Studio's diagnostics and the QA report. */
  detail: string;
}

export interface VisualizerPipelineReport {
  renderer: PipelineRenderer;
  geometry: string;
  style: string;
  motion: string;
  spectrumMap: VisualizerSpectrumMapId;
  color: string;
  passes: number;
  stages: VisualizerPipelineStage[];
}

const clamp = (value: number, min: number, max: number) => (value < min ? min : value > max ? max : value);
const clamp01 = (value: number) => clamp(value, 0, 1);

/**
 * Draws one visualizer frame into `rect`, in the caller's local coordinates.
 *
 * Returns a report of the decisions it made; a caller that only wants pixels can
 * ignore it. The report is what lets the Studio show the resolved stage values
 * and what the QA harness asserts on, without either of them re-deriving them.
 */
export function drawUnifiedVisualizer(
  ctx: CanvasRenderingContext2D,
  frame: VisualizerFrame,
  config: VisualizerConfig,
  rect: PixelRect,
): VisualizerPipelineReport {
  const geometry = clampGeometry(config.geometry);
  const spec = resolveVisualizerSpec(config);
  const plan = resolveColorPlan(config, frame.time);
  const report: VisualizerPipelineReport = {
    renderer: spec.renderer === 'ae' ? 'ae' : 'geometry',
    geometry: geometry ?? 'legacy',
    style: spec.geometryParams.style,
    motion: spec.motion,
    spectrumMap: spec.spectrumMap,
    color: plan.renderMode ?? plan.paletteMode,
    passes: 0,
    stages: [
      { name: 'audio', detail: `fft ${spec.analysis.fftSize} · sensitivity ${spec.analysis.sensitivity}` },
      { name: 'mapping', detail: spec.spectrumMap },
      { name: 'motion', detail: spec.motion },
      { name: 'geometry', detail: geometry ? `${geometry} · ${spec.geometryParams.style}` : 'legacy' },
      { name: 'color', detail: plan.renderMode ?? plan.paletteMode },
      { name: 'glow', detail: `amount ${(config.glow ?? 0).toFixed(2)} × ${plan.glowIntensity.toFixed(2)}` },
      { name: 'trail', detail: spec.trail.toFixed(2) },
    ],
  };
  if (!geometry || rect.w <= 0 || rect.h <= 0) return report;

  const bars = frame.bars;
  const speed = spec.speed;
  const intensity = spec.intensity;
  const trail = spec.trail;
  const shift = shapeShift(spec.profile, frame, speed);
  const local: PixelRect = { x: -rect.w / 2, y: -rect.h / 2, w: rect.w, h: rect.h };
  const short = Math.min(rect.w, rect.h);
  const baseAlpha = ctx.globalAlpha;
  const time = frame.time;

  // Echoes are the trail, so the trail amount alone decides how many copies
  // there are; `layerCount` is the strand/layer depth of the shape itself.
  const echoLayers = clamp(Math.round(trail * 3), 0, 3);
  const passes: Array<{ layer: number; scale: number; alpha: number }> = [];
  for (let i = echoLayers; i >= 1; i -= 1) {
    passes.push({ layer: i, scale: 1 + i * 0.015 + trail * 0.01 * i, alpha: trail * (0.36 / i) });
  }
  passes.push({ layer: 0, scale: 1, alpha: 1 });
  report.passes = passes.length;

  // ── AE Audio Spectrum overlays ────────────────────────────────────────────
  // The AE renderer reads the same pipeline as the geometric engine: the
  // analysed field is modulated by the Motion Style, laid out by the Spectrum
  // Map — `repeated` on a ring tiles the *balanced* field so the low end cannot
  // own one sector — and drawn with the resolved colour plan. An unknown shader
  // id is ignored instead of blanking the layer, so a half-loaded project still
  // shows its geometry.
  if (config.shader && isSupportedShader(config.shader) && spec.aeParams) {
    const shader = config.shader;
    const ring = spec.aeParams.ring;
    const map = spec.spectrumMap;
    const fieldFor = (layer: number): Float32Array => {
      if (!bars || bars.length === 0) return new Float32Array(0);
      // The AE overlay applies Intensity once, in `shader.ts`, and divides the
      // motion style's static level out of the field: the styles then differ in
      // *how* the overlay moves (travel, overshoot, echo, sway) instead of only
      // in how large it is, which is what keeps a one-pixel unit from clipping
      // into a solid band on a loud passage.
      const base = modulateBars(bars, frame, spec.profile, {
        speed,
        intensity: 1,
        layer,
        wrap: ring,
        normalize: true,
        preserveContrast: true,
      });
      return ring ? mapSpectrumRing(base, map) : mapSpectrum(base, map);
    };
    for (const pass of passes) {
      ctx.globalAlpha = baseAlpha * clamp01(pass.alpha);
      drawShaderVisualizer({
        ctx,
        frame,
        config,
        rect,
        shader,
        field: fieldFor(pass.layer),
        passScale: pass.scale,
        passRotation: (pass.layer * Math.PI) / 110,
        shiftX: shift.dx * short * (1 + pass.layer * 0.2),
        shiftY: shift.dy * short * (1 + pass.layer * 0.2),
        shiftRotation: shift.rotation,
        params: spec.aeParams,
        plan,
      });
    }
    ctx.globalAlpha = baseAlpha;
    return report;
  }

  if (!bars || bars.length === 0) return report;
  const strands = spec.strands;

  // The analysed field is laid out on the shape by the layer's spectrum map. The
  // map only reorders (or tiles) the same values, so every mode stays as
  // reactive as the analysis itself, and the export reads the same table.
  const spectrumMap: VisualizerSpectrumMapId = spec.spectrumMap;
  const valuesFor = (layer: number) =>
    mapSpectrum(modulateBars(bars, frame, spec.profile, { speed, intensity, layer, wrap: spec.wrap }), spectrumMap);

  const params: GeometryParams = spec.geometryParams;
  const drawClockOn = (targetCtx: CanvasRenderingContext2D, layer: number, extraRotation: number, passScale: number) => {
    const values = valuesFor(layer);
    const paint = plan.paint(targetCtx, local, params.geometry);
    targetCtx.save();
    targetCtx.translate(
      rect.x + rect.w / 2 + shift.dx * short * (1 + layer * 0.2),
      rect.y + rect.h / 2 + shift.dy * short * (1 + layer * 0.2),
    );
    if (typeof targetCtx.rotate === 'function') targetCtx.rotate(shift.rotation + extraRotation);
    if (typeof targetCtx.scale === 'function') targetCtx.scale(shift.scale * passScale, shift.scale * passScale);
    targetCtx.fillStyle = paint;
    targetCtx.strokeStyle = paint;
    drawGeometryShape({
      ctx: targetCtx,
      values,
      params,
      plan,
      rect: local,
      time,
      speed,
      strands,
      paint,
    });
    targetCtx.restore();
  };

  // Multi-pass additive bloom (1/2 + 1/4 offscreen blur composited with
  // 'lighter') with a seamless fallback to single-pass shadowBlur in headless
  // tests. The colour system's own Glow Intensity multiplies the shape's glow,
  // so bloom can be tuned without touching the shape's settings. A kick blooms:
  // the halo breathes with the low end instead of sitting at one brightness for
  // the whole song — the same pure function of the frame as every other value
  // here, so the export blooms the same way the preview does.
  const bloomPulse = Math.pow(clamp01(frame.bass ?? 0), 2);
  const glowAmount = clamp01((config.glow ?? 0) * plan.glowIntensity * (1 + 0.6 * bloomPulse));
  if (glowAmount > 0.001) {
    const usedMultiPass = drawMultiPassBloom(
      ctx,
      {
        x: rect.x,
        y: rect.y,
        w: rect.w,
        h: rect.h,
        amount: glowAmount,
        haloColor: plan.haloColor,
      },
      (scratch) => drawClockOn(scratch, 0, 0, 1),
    );
    if (!usedMultiPass) {
      ctx.save();
      ctx.shadowColor = plan.haloColor;
      ctx.shadowBlur = glowAmount * clamp(Math.min(rect.w, rect.h) * 0.06, 6, 42);
      ctx.globalAlpha = baseAlpha * 0.45;
      drawClockOn(ctx, 0, 0, 1);
      ctx.restore();
      ctx.globalAlpha = baseAlpha;
    }
  }

  for (const pass of passes) {
    ctx.globalAlpha = baseAlpha * clamp01(pass.alpha);
    drawClockOn(ctx, pass.layer, (pass.layer * Math.PI) / 110, pass.scale);
  }
  ctx.globalAlpha = baseAlpha;
  return report;
}

/** Direction of a layer, resolved through the shared clamp (used by the Studio). */
export function resolvedDirection(config: VisualizerConfig): string {
  return clampDirection(config.direction);
}

/** Re-exported type for callers that only want the plan. */
export type { ColorPlan };
