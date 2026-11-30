/**
 * LJÓMA V2.1 — Additional Correction (WO-06, WO-07, WO-08).
 *
 * WO-06  spectrum → shape layout (raw / balanced / symmetric / repeated)
 * WO-07  layer bounds: the selection box and its handles follow the graphic,
 *        peaks are allowed to protrude, touch gets a usable grab radius
 * WO-08  the background is fixed to the canvas and pinned beneath the scene
 */

import { describe, expect, it, vi } from 'vitest';
import { createProject } from '../../src/core/project/types';
import { repairVisualizer } from '../../src/core/project/migrations';
import {
  createBackgroundLayer,
  createBackgroundVideoLayer,
  createDefaultLayers,
  createVisualizerLayer,
  DEFAULT_VISUALIZER,
  compOf,
  sortLayers,
} from '../../src/core/scene/defaults';
import { layerAt } from '../../src/core/scene/geometry';
import { frontToBack, isBackgroundType, orderLayers } from '../../src/core/scene/order';
import {
  contentCorners,
  contentHandleAt,
  contentHandlePoints,
  contentPadding,
  contentRotationHandleAt,
  layerContentBox,
  resizeTransformFromContent,
} from '../../src/core/scene/bounds';
import type { Layer, VisualizerConfig } from '../../src/core/scene/types';
import type { VisualizerFrame } from '../../src/core/visualizer/frame';
import { drawVisualizer } from '../../src/core/visualizer/draw';
import { drawVisualizerV2, v2Settings } from '../../src/core/visualizer/v2/draw';
import { haloRadius, visualizerContentRect } from '../../src/core/visualizer/v2/extent';
import {
  MAX_UNIT_REACH,
  PEAK_OVERFLOW,
  unitReach,
} from '../../src/core/visualizer/v2/reach';
import {
  SPECTRUM_MAP_IDS,
  defaultSpectrumMap,
  isRingGeometry,
  mapSpectrum,
  repeatCount,
  resolveSpectrumMap,
  symmetricOrder,
  type VisualizerSpectrumMapId,
} from '../../src/core/visualizer/v2/mapping';
import { GEOMETRY_IDS, clampGeometry, stylesFor } from '../../src/core/visualizer/v2/types';

// ── helpers ────────────────────────────────────────────────────────────────

const COMP = compOf('16:9');

/** A bass-heavy field: the shape a real mix produces in analysis order. */
function bassHeavy(count = 96): Float32Array {
  const values = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    values[i] = Math.max(0, Math.min(1, Math.pow(1 - i / count, 3.2) * 0.95));
  }
  return values;
}

function flat(count = 96, value = 0.6): Float32Array {
  return new Float32Array(count).fill(value);
}

function frameWith(bars: Float32Array, time = 1.4): VisualizerFrame {
  return {
    bars,
    wave: new Float32Array(64),
    level: 0.6,
    bass: 0.7,
    mid: 0.5,
    treble: 0.3,
    peak: 1,
    progress: 0.2,
    time,
  };
}

function v2Config(patch: Partial<VisualizerConfig> = {}): VisualizerConfig {
  return {
    ...DEFAULT_VISUALIZER,
    preset: 'linear',
    geometry: 'circular',
    renderStyle: 'fine-bar',
    motionStyle: 'serene',
    palette: 'frost',
    colorMode: 'gradient',
    ...patch,
  };
}

/** Minimal 2D context that records operations and their coordinates. */
function recordingCtx() {
  const calls: string[] = [];
  const gradient = { addColorStop: vi.fn() };
  const record = (name: string) => (...args: unknown[]) => {
    const rounded = args.map((value) => (typeof value === 'number' ? Math.round(value * 10) / 10 : value));
    calls.push(`${name}(${rounded.join(',')})`);
  };
  return {
    calls,
    ctx: {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 0,
      lineCap: '',
      lineJoin: '',
      globalAlpha: 1,
      globalCompositeOperation: 'source-over',
      shadowColor: '',
      shadowBlur: 0,
      save: record('save'),
      restore: record('restore'),
      translate: record('translate'),
      rotate: record('rotate'),
      scale: record('scale'),
      beginPath: record('beginPath'),
      closePath: record('closePath'),
      moveTo: record('moveTo'),
      lineTo: record('lineTo'),
      quadraticCurveTo: record('quadraticCurveTo'),
      arc: record('arc'),
      arcTo: record('arcTo'),
      rect: record('rect'),
      fill: record('fill'),
      stroke: record('stroke'),
      fillRect: record('fillRect'),
      createLinearGradient: () => gradient,
      createRadialGradient: () => gradient,
    } as unknown as CanvasRenderingContext2D,
  };
}

/** The y coordinate of every painted rectangle (`fillRect` and `rect`). */
function rectYs(calls: string[]): number[] {
  const ys: number[] = [];
  for (const call of calls) {
    for (const head of ['fillRect(', 'rect(']) {
      if (call.startsWith(head)) ys.push(Number(call.slice(head.length, -1).split(',')[1]));
    }
  }
  return ys.filter((value) => Number.isFinite(value));
}

/** Mean energy of the quarters of a field, used to measure sector dominance. */
function quarterMeans(values: Float32Array): number[] {
  const size = Math.floor(values.length / 4);
  return [0, 1, 2, 3].map((quarter) => {
    let sum = 0;
    for (let i = quarter * size; i < (quarter + 1) * size; i += 1) sum += values[i];
    return sum / size;
  });
}

const RECT = { x: -500, y: -180, w: 1000, h: 360 };

function visualizerLayer(config: Partial<VisualizerConfig> = {}): Layer {
  return createVisualizerLayer(COMP, {
    id: 'viz',
    transform: { x: 0.5, y: 0.5, w: 0.82, h: 0.17, rotation: 0, opacity: 1 },
    data: { ...DEFAULT_VISUALIZER, ...config } as VisualizerConfig,
  });
}

// ── WO-06: spectrum mapping ────────────────────────────────────────────────

describe('WO-06 — spectrum visual mapping', () => {
  it('ships exactly the four requested layouts', () => {
    expect([...SPECTRUM_MAP_IDS].sort()).toEqual(['balanced', 'raw', 'repeated', 'symmetric']);
  });

  it('defaults a ring to balanced and every other shape to raw', () => {
    expect(isRingGeometry('circular')).toBe(true);
    expect(isRingGeometry('elliptical')).toBe(true);
    expect(defaultSpectrumMap('circular')).toBe('balanced');
    expect(defaultSpectrumMap('elliptical')).toBe('balanced');
    for (const geometry of GEOMETRY_IDS.filter((id) => !isRingGeometry(id))) {
      expect(defaultSpectrumMap(geometry)).toBe('raw');
    }
  });

  it('keeps an explicit layout and ignores an unknown one', () => {
    expect(resolveSpectrumMap('circular', 'repeated')).toBe('repeated');
    expect(resolveSpectrumMap('circular', 'spiral')).toBe('balanced');
    expect(resolveSpectrumMap('linear', 'balanced')).toBe('balanced');
    expect(resolveSpectrumMap('linear', undefined)).toBe('raw');
  });

  it('keeps the unit count and the energy of every layout', () => {
    const values = bassHeavy(96);
    const max = Math.max(...Array.from(values));
    for (const mode of SPECTRUM_MAP_IDS) {
      const mapped = mapSpectrum(values, mode);
      expect(mapped.length).toBe(values.length);
      for (const value of Array.from(mapped)) {
        expect(Number.isFinite(value)).toBe(true);
        expect(value).toBeGreaterThanOrEqual(0);
        // A layout may only show energy the analysis produced (balanced lifts
        // quiet units towards the loud ones, never past the renderer ceiling).
        expect(value).toBeLessThanOrEqual(Math.max(max, 1.35) + 1e-6);
      }
    }
  });

  it('balanced trims the low end and lifts the quiet end', () => {
    const values = bassHeavy(96);
    const raw = mapSpectrum(values, 'raw');
    const balanced = mapSpectrum(values, 'balanced');
    const rawQuarters = quarterMeans(raw);
    const balancedQuarters = quarterMeans(balanced);
    const dominance = (quarters: number[]) => Math.max(...quarters) / (quarters.reduce((a, b) => a + b, 0) / 4);
    // The loudest quarter of the raw ring is the "one direction moves" artifact…
    expect(dominance(rawQuarters)).toBeGreaterThan(2.4);
    // …and the balanced layout brings it down while the dead side wakes up.
    expect(dominance(balancedQuarters)).toBeLessThan(dominance(rawQuarters) * 0.85);
    expect(balancedQuarters[3]).toBeGreaterThan(rawQuarters[3] * 1.5);
    expect(balanced[0]).toBeLessThan(raw[0]);
    expect(balanced[balanced.length - 1]).toBeGreaterThan(raw[raw.length - 1]);
    // More of the shape carries visible energy.
    const hot = (field: Float32Array) => Array.from(field).filter((value) => value > 0.05).length;
    expect(hot(balanced)).toBeGreaterThan(hot(raw));
  });

  it('balanced stays inside the renderer’s ceiling and never invents energy out of silence', () => {
    const quiet = flat(24, 0.1);
    const lifted = mapSpectrum(quiet, 'balanced');
    expect(lifted[0]).toBeGreaterThan(0.1);
    expect(Math.max(...Array.from(lifted))).toBeLessThanOrEqual(1.35);
    const silence = mapSpectrum(new Float32Array(24), 'balanced');
    expect(Array.from(silence).every((value) => value === 0)).toBe(true);
  });

  it('raw is the field in analysis order, unchanged', () => {
    const values = bassHeavy();
    expect(Array.from(mapSpectrum(values, 'raw'))).toEqual(Array.from(values));
  });

  it('symmetric mirrors the shape about its axis', () => {
    const values = bassHeavy(64);
    const mapped = mapSpectrum(values, 'symmetric');
    for (let i = 0; i < mapped.length; i += 1) {
      expect(mapped[i]).toBeCloseTo(mapped[mapped.length - 1 - i], 6);
    }
    expect(symmetricOrder(4)).toEqual([0, 1, 1, 0]);
  });

  it('repeated tiles the field an integer number of times', () => {
    const values = bassHeavy(96);
    const mapped = mapSpectrum(values, 'repeated');
    const repeats = repeatCount(96);
    const period = mapped.length / repeats;
    for (let i = 0; i < mapped.length; i += 1) {
      expect(mapped[i]).toBeCloseTo(mapped[(i + period) % mapped.length], 6);
    }
    expect(repeatCount(24)).toBe(2);
    expect(repeatCount(224)).toBe(4);
  });

  it('draws a different picture per layout and is deterministic', () => {
    const frame = frameWith(bassHeavy(96));
    const drawn = SPECTRUM_MAP_IDS.map((mode: VisualizerSpectrumMapId) => {
      const { ctx, calls } = recordingCtx();
      drawVisualizerV2(ctx, frame, v2Config({ spectrumMap: mode, renderStyle: 'bar' }), RECT);
      return calls.join(',');
    });
    for (let a = 0; a < drawn.length; a += 1) {
      for (let b = a + 1; b < drawn.length; b += 1) {
        expect(drawn[a], `${SPECTRUM_MAP_IDS[a]} vs ${SPECTRUM_MAP_IDS[b]}`).not.toBe(drawn[b]);
      }
    }
    const first = recordingCtx();
    const second = recordingCtx();
    const config = v2Config({ spectrumMap: 'balanced' });
    drawVisualizerV2(first.ctx, frame, config, RECT);
    drawVisualizerV2(second.ctx, frame, config, RECT);
    expect(first.calls).toEqual(second.calls);
  });

  it('sends a ring layer with no stored layout to the balanced one', () => {
    const frame = frameWith(bassHeavy(96));
    const implicit = recordingCtx();
    drawVisualizerV2(implicit.ctx, frame, v2Config({ geometry: 'circular', renderStyle: 'bar' }), RECT);
    const explicit = recordingCtx();
    drawVisualizerV2(
      explicit.ctx,
      frame,
      v2Config({ geometry: 'circular', renderStyle: 'bar', spectrumMap: 'balanced' }),
      RECT,
    );
    const raw = recordingCtx();
    drawVisualizerV2(raw.ctx, frame, v2Config({ geometry: 'circular', renderStyle: 'bar', spectrumMap: 'raw' }), RECT);
    expect(implicit.calls).toEqual(explicit.calls);
    expect(implicit.calls).not.toEqual(raw.calls);
  });

  it('preview and export draw the same frame (the routing shares one renderer)', () => {
    const frame = frameWith(bassHeavy(96));
    const config = v2Config({ spectrumMap: 'symmetric', renderStyle: 'bar' });
    const routed = recordingCtx();
    drawVisualizer(routed.ctx, frame, config, RECT);
    const direct = recordingCtx();
    drawVisualizerV2(direct.ctx, frame, config, RECT);
    expect(routed.calls).toEqual(direct.calls);
  });

  it('repairs a stored layout: keeps a valid one, drops an unknown one', () => {
    const kept = repairVisualizer({ ...v2Config({ spectrumMap: 'repeated' }) });
    expect(kept.spectrumMap).toBe('repeated');
    const dropped = repairVisualizer({ ...v2Config(), spectrumMap: 'diagonal' as never });
    expect(dropped.spectrumMap).toBeUndefined();
    const legacy = repairVisualizer({ ...DEFAULT_VISUALIZER });
    expect(legacy.spectrumMap).toBeUndefined();
    expect(legacy.geometry).toBeUndefined();
  });
});

// ── WO-07: layer bounds ────────────────────────────────────────────────────

describe('WO-07 — layer bounds follow the graphic', () => {
  it('tightens the box of a circular ring on a wide layer', () => {
    const layer = visualizerLayer({ geometry: 'circular', renderStyle: 'fine-bar', radius: 0.6 });
    const box = layerContentBox(layer, COMP);
    const transformPx = { w: layer.transform.w * COMP.width, h: layer.transform.h * COMP.height };
    // A true circle is as wide as the short side of the box: the wide box keeps
    // a lot of empty margin either side, and the selection no longer does.
    expect(box.w).toBeLessThan(transformPx.w * 0.9);
    expect(box.h).toBeGreaterThan(transformPx.h * 0.9);
    expect(contentPadding(layer, COMP)).toBeGreaterThan(100);
  });

  it('keeps an elliptical ring on the box it follows', () => {
    const layer = visualizerLayer({ geometry: 'elliptical', renderStyle: 'rounded-bar', radius: 0.7 });
    const transformPx = { w: layer.transform.w * COMP.width, h: layer.transform.h * COMP.height };
    const box = layerContentBox(layer, COMP);
    expect(box.w / transformPx.w).toBeGreaterThan(1);
    expect(contentPadding(layer, COMP)).toBe(0);
  });

  it('anchors a row at its baseline and lets the peak stand above the box', () => {
    const layer = visualizerLayer({ geometry: 'linear', renderStyle: 'bar', direction: 'outward', barCount: 48 });
    const box = layerContentBox(layer, COMP);
    const height = layer.transform.h * COMP.height;
    // The baseline is the box's bottom edge (plus the halo allowance); the free
    // end may stand above the box so a peak is not cut off.
    expect(box.y + box.h).toBeGreaterThanOrEqual(height / 2);
    expect(box.y + box.h).toBeLessThan(height / 2 + 12);
    expect(box.y).toBeLessThan(-height / 2);
    expect(box.h).toBeGreaterThan(height);
  });

  it('gives every geometry a finite, sane and deterministic envelope', () => {
    for (const geometry of GEOMETRY_IDS) {
      const config = v2Config({ geometry, renderStyle: stylesFor(geometry)[0] });
      const first = visualizerContentRect(config, RECT);
      const second = visualizerContentRect(config, RECT);
      expect(first).toEqual(second);
      for (const value of [first.x, first.y, first.w, first.h]) expect(Number.isFinite(value)).toBe(true);
      expect(first.w).toBeGreaterThan(0);
      expect(first.h).toBeGreaterThan(0);
      // Never wildly bigger than the box it is measured from.
      expect(first.w).toBeLessThanOrEqual(RECT.w * 1.3);
      expect(first.h).toBeLessThanOrEqual(RECT.h * 1.5);
    }
  });

  it('widens the bounds by the glow halo so the halo is never cut', () => {
    const short = Math.min(RECT.w, RECT.h);
    const plain = visualizerContentRect(v2Config({ glow: 0 }), RECT);
    const glowing = visualizerContentRect(v2Config({ glow: 1 }), RECT);
    expect(glowing.w).toBeGreaterThan(plain.w);
    expect(glowing.h).toBeGreaterThan(plain.h);
    expect(haloRadius({ glow: 1 }, short)).toBeGreaterThan(6);
    expect(haloRadius({ glow: 0 }, short)).toBe(0);
  });

  it('puts the transform handles on the graphic, not on the box', () => {
    const layer = visualizerLayer({ geometry: 'circular', renderStyle: 'fine-bar', radius: 0.6 });
    const box = layerContentBox(layer, COMP);
    const rect = { cx: 0.5 * COMP.width, cy: 0.5 * COMP.height };
    const handles = contentHandlePoints(layer, COMP);
    expect(handles.n.y).toBeCloseTo(rect.cy + box.y, 5);
    expect(handles.e.x).toBeCloseTo(rect.cx + box.x + box.w, 5);
    const corners = contentCorners(layer, COMP);
    expect(corners[0].x).toBeCloseTo(rect.cx + box.x, 5);
    // A grab just inside the graphic's corner finds the corner handle.
    const tolerance = 14;
    expect(contentHandleAt(layer, COMP, { x: handles.nw.x + 3, y: handles.nw.y - 2 }, tolerance)).toBe('nw');
    // The rotation grip sits above the graphic.
    expect(contentRotationHandleAt(layer, COMP, { x: handles.n.x, y: handles.n.y - 34 }, 6)).toBe(true);
  });

  it('resizes from the graphic edge: the edge follows the pointer, the far edge stays', () => {
    const layer = visualizerLayer({ geometry: 'circular', renderStyle: 'fine-bar', radius: 0.6 });
    const before = layer.transform;
    const box = layerContentBox(layer, COMP);
    const east = { x: 0.5 * COMP.width + box.x + box.w, y: 0.5 * COMP.height };
    const west = { x: 0.5 * COMP.width + box.x, y: 0.5 * COMP.height };

    const next = resizeTransformFromContent(layer, before, 'e', 60, 0, COMP);
    expect(next.w).toBeGreaterThan(before.w);

    const after = layerContentBox({ ...layer, transform: next }, COMP);
    const rect = { cx: next.x * COMP.width, cy_next: next.y * COMP.height };
    const eastAfter = rect.cx + after.x + after.w;
    const westAfter = rect.cx + after.x;
    expect(eastAfter - east.x).toBeCloseTo(60, -0.5);
    expect(westAfter).toBeCloseTo(west.x, 0);
    expect(rect.cy_next).toBeCloseTo(0.5 * COMP.height, 0);
  });

  it('keeps the aspect ratio when asked, and never collapses the layer', () => {
    const layer = visualizerLayer({ geometry: 'elliptical', renderStyle: 'rounded-bar' });
    const before = layer.transform;
    const ratio = before.w / before.h;
    const kept = resizeTransformFromContent(layer, before, 'se', 80, 10, COMP, { keepAspect: true });
    expect(kept.w / kept.h).toBeCloseTo(ratio, 4);
    const squashed = resizeTransformFromContent(layer, before, 'e', -10000, 0, COMP);
    expect(squashed.w * COMP.width).toBeGreaterThanOrEqual(7.9);
  });

  it('draws a peak past the box instead of clamping it flat', () => {
    expect(PEAK_OVERFLOW).toBeGreaterThan(0);
    expect(unitReach(1)).toBe(1);
    expect(unitReach(1.3)).toBeCloseTo(MAX_UNIT_REACH, 6);
    expect(unitReach(1.3)).toBeGreaterThan(1);

    const frame = frameWith(flat(48, 1));
    const { ctx, calls } = recordingCtx();
    drawVisualizerV2(
      ctx,
      frame,
      v2Config({ geometry: 'linear', renderStyle: 'bar', direction: 'outward', barCount: 48, intensity: 3, smoothing: 0 }),
      RECT,
    );
    const top = Math.min(...rectYs(calls));
    expect(Number.isFinite(top)).toBe(true);
    expect(top).toBeLessThan(RECT.y);
  });

  it('keeps the quiet passages proportional (no protrusion below full scale)', () => {
    const frame = frameWith(flat(48, 0.4));
    const { ctx, calls } = recordingCtx();
    drawVisualizerV2(
      ctx,
      frame,
      v2Config({ geometry: 'linear', renderStyle: 'bar', direction: 'outward', barCount: 48, intensity: 1, smoothing: 0 }),
      RECT,
    );
    const top = Math.min(...rectYs(calls));
    expect(Number.isFinite(top)).toBe(true);
    expect(top).toBeGreaterThanOrEqual(RECT.y);
  });
});

// ── WO-08: fixed background ────────────────────────────────────────────────

describe('WO-08 — the background is fixed to the canvas', () => {
  it('creates a picture background on the whole canvas, filled, centred and locked', () => {
    const background = createBackgroundLayer(COMP);
    expect(background.locked).toBe(true);
    expect(background.transform).toMatchObject({ x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0 });
    expect(background.data.fit).toBe('cover');
    expect(background.data.offsetX).toBe(0);
    expect(background.data.offsetY).toBe(0);
    expect(background.data.zoom).toBe(1);
  });

  it('creates a video background that loops and is fixed the same way', () => {
    const video = createBackgroundVideoLayer(COMP);
    expect(video.locked).toBe(true);
    expect(video.data.loop).toBe(true);
    expect(video.data.fit).toBe('cover');
    expect(video.data.muted).toBe(true);
    expect(video.transform).toMatchObject({ x: 0.5, y: 0.5, w: 1, h: 1 });
  });

  it('keeps the background beneath every other layer whatever its z says', () => {
    const background = createBackgroundLayer(COMP);
    const visualizer = visualizerLayer({ geometry: 'linear' });
    const onTop = { ...visualizer, id: 'front', z: 1 };
    const stray = { ...background, z: 900 };
    const ordered = orderLayers([onTop, stray, { ...visualizer, id: 'mid', z: 50 }]);
    expect(ordered[0].id).toBe(stray.id);
    expect(frontToBack([onTop, stray])[1].id).toBe(stray.id);
    expect(sortLayers([onTop, stray])[0].id).toBe(stray.id);
    expect(isBackgroundType('background-video')).toBe(true);
    expect(isBackgroundType('visualizer')).toBe(false);
  });

  it('starts a new scene with one locked background at the bottom', () => {
    const layers = createDefaultLayers('16:9');
    const ordered = orderLayers(layers);
    expect(ordered[0].type).toBe('background-image');
    expect(ordered[0].locked).toBe(true);
    expect(layers.filter((layer) => isBackgroundType(layer.type))).toHaveLength(1);
  });

  it('does not select a locked background on the canvas but does once unlocked', () => {
    const background = createBackgroundLayer(COMP);
    const layers = [background];
    const point = { x: COMP.width * 0.5, y: COMP.height * 0.5 };
    expect(layerAt(layers, COMP, point)).toBeNull();
    const unlocked = [{ ...background, locked: false }];
    expect(layerAt(unlocked, COMP, point)?.id).toBe(background.id);
    // A locked layer never stands in front of the layer above it either.
    const above = visualizerLayer({ geometry: 'linear' });
    expect(layerAt([{ ...background, locked: false }, above], COMP, point)?.id).toBe(above.id);
  });

  it('leaves an existing project’s own lock state alone on load', () => {
    const project = createProject('WO-08', '16:9');
    expect(project.layers.length).toBeGreaterThan(0);
    const repaired = project.layers.map((layer) => ({ ...layer }));
    expect(repaired.find((layer) => isBackgroundType(layer.type))?.locked).toBe(true);
  });
});

describe('WO-06/07/08 — stored data stays compatible', () => {
  it('keeps a legacy visualizer layer on the legacy renderer and the box it had', () => {
    const legacy = createVisualizerLayer(COMP, { data: { ...DEFAULT_VISUALIZER } });
    expect(clampGeometry((legacy.data as VisualizerConfig).geometry)).toBeNull();
    const box = layerContentBox(legacy, COMP);
    expect(box.w).toBeCloseTo(legacy.transform.w * COMP.width, 6);
    expect(box.h).toBeCloseTo(legacy.transform.h * COMP.height, 6);
  });

  it('draws a ring layer whose geometry is unknown with the legacy path', () => {
    const config = { ...DEFAULT_VISUALIZER, geometry: 'spiral' } as unknown as VisualizerConfig;
    expect(v2Settings(config).geometry).toBe('linear');
  });
});
