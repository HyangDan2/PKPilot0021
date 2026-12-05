/**
 * LJÓMA V2.4.1 — Final Hot fix (FIX-01 … FIX-03).
 *
 * FIX-01  AE WAVE reads the shared pipeline (prepared field, Motion Style,
 *         Spectrum Map, Intensity / Speed / Trail / Glow, Dynamic Colour) with
 *         its multi-curve design intact
 * FIX-02  resize: all eight handles grow *and* shrink, the opposite anchor stays
 *         put, rotation is respected, circular stays circular and elliptical
 *         keeps each axis; the selection envelope covers Trail / Glow / Motion
 * FIX-03  Core colour and Glow colour are independent; White is the default of
 *         every earlier project, Follow Palette keeps colour at Glow 0
 */

import { describe, expect, it, vi } from 'vitest';
import { compOf, DEFAULT_VISUALIZER } from '../../src/core/scene/defaults';
import {
  contentCorners,
  contentHandlePoints,
  layerContentBox,
  resizeTransformFromContent,
} from '../../src/core/scene/bounds';
import type { Layer, LayerTransform, VisualizerConfig } from '../../src/core/scene/types';
import type { VisualizerFrame } from '../../src/core/visualizer/frame';
import { drawVisualizerV2 } from '../../src/core/visualizer/v2/draw';
import {
  aeColorAt,
  aeEnvelope,
  drawShaderVisualizer,
  isSupportedShader,
  SUPPORTED_SHADER_IDS,
} from '../../src/core/visualizer/v2/shader';
import { coreColorFor, glowColorAt, rampColorAt } from '../../src/core/visualizer/v2/color';
import { repairVisualizer } from '../../src/core/project/migrations';
import {
  COLOR_MODE_LABELS,
  CORE_COLOR_LABELS,
  clampCoreColorMode,
  cuttingEdgePresets,
} from '../../src/core/visualizer/v2/types';

const COMP = compOf('16:9');
const RECT = { x: -480, y: -190, w: 960, h: 380 };

const preset = (id: string) => cuttingEdgePresets().find((item) => item.id === id)!;

function config(id: string, patch: Partial<VisualizerConfig> = {}): VisualizerConfig {
  return { ...DEFAULT_VISUALIZER, smoothing: 0, ...preset(id).config, ...patch } as VisualizerConfig;
}

function layerFor(data: VisualizerConfig, transform: Partial<LayerTransform> = {}): Layer {
  return {
    id: 'viz',
    name: '비주얼라이저',
    type: 'visualizer',
    visible: true,
    locked: false,
    z: 10,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: { x: 0.5, y: 0.5, w: 0.5, h: 0.35, rotation: 0, opacity: 1, ...transform },
    data,
  } as Layer;
}

function field(count: number, value: number | ((i: number, n: number) => number)): Float32Array {
  const out = new Float32Array(count);
  for (let i = 0; i < count; i += 1) out[i] = typeof value === 'number' ? value : value(i, count);
  return out;
}

function frameWith(bars: Float32Array, time = 4.2): VisualizerFrame {
  return {
    bars,
    wave: field(64, (i) => Math.sin((i / 64) * Math.PI * 4) * 0.5),
    level: 0.7,
    bass: 0.6,
    mid: 0.5,
    treble: 0.3,
    peak: 1,
    progress: 0.2,
    time,
  };
}

type Recorded = {
  calls: string[];
  colors: string[];
  points: Array<{ x: number; y: number }>;
  widths: number[];
  alphas: number[];
};

/** A CanvasRenderingContext2D stand-in that records every drawing call. */
function recordingCtx(): { ctx: CanvasRenderingContext2D; record: Recorded } {
  const calls: string[] = [];
  const colors: string[] = [];
  const points: Array<{ x: number; y: number }> = [];
  const widths: number[] = [];
  const alphas: number[] = [];
  const gradient = { addColorStop: vi.fn() };
  const state = { strokeStyle: '', fillStyle: '' };
  const number = (value: number) => Math.round(value * 10) / 10;
  const record = (name: string) => (...args: unknown[]) => {
    calls.push(`${name}(${args.map((value) => (typeof value === 'number' ? number(value) : value)).join(',')})`);
  };
  let lineWidth = 0;
  let globalAlpha = 1;
  const ctx = {
    calls,
    colors,
    points,
    widths,
    alphas,
    globalCompositeOperation: 'source-over',
    lineCap: 'butt',
    lineJoin: 'miter',
    shadowColor: '',
    shadowBlur: 0,
    get lineWidth() {
      return lineWidth;
    },
    set lineWidth(value: number) {
      lineWidth = value;
      widths.push(number(value));
    },
    get globalAlpha() {
      return globalAlpha;
    },
    set globalAlpha(value: number) {
      globalAlpha = value;
      alphas.push(value);
    },
    get strokeStyle() {
      return state.strokeStyle;
    },
    set strokeStyle(value: string) {
      state.strokeStyle = value;
      if (value) colors.push(value);
    },
    get fillStyle() {
      return state.fillStyle;
    },
    set fillStyle(value: string) {
      state.fillStyle = value;
      if (value) colors.push(value);
    },
    save: record('save'),
    restore: record('restore'),
    translate: record('translate'),
    rotate: record('rotate'),
    scale: record('scale'),
    beginPath: record('beginPath'),
    closePath: record('closePath'),
    moveTo: (x: number, y: number) => {
      points.push({ x, y });
      calls.push(`moveTo(${number(x)},${number(y)})`);
    },
    lineTo: (x: number, y: number) => {
      points.push({ x, y });
      calls.push(`lineTo(${number(x)},${number(y)})`);
    },
    arc: (x: number, y: number) => {
      points.push({ x, y });
      calls.push(`arc(${number(x)},${number(y)})`);
    },
    rect: record('rect'),
    arcTo: record('arcTo'),
    quadraticCurveTo: record('quadraticCurveTo'),
    fill: record('fill'),
    stroke: record('stroke'),
    fillRect: record('fillRect'),
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, record: { calls, colors, points, widths, alphas } };
}

function drawAe(data: VisualizerConfig, frame: VisualizerFrame, rect = RECT) {
  const { ctx, record } = recordingCtx();
  drawVisualizerV2(ctx, frame, data, rect);
  return record;
}

/** Draws the wave renderer directly with a prepared field and a hostile frame. */
function drawWave(data: VisualizerConfig, fieldValues: Float32Array, frame: VisualizerFrame) {
  const { ctx, record } = recordingCtx();
  drawShaderVisualizer({ ctx, frame, config: data, rect: RECT, shader: 'ae-wave', field: fieldValues });
  return record;
}

// ── FIX-01: AE WAVE rides the shared engine ────────────────────────────────

describe('FIX-01 — AE WAVE reads the shared pipeline', () => {
  it('draws the prepared field it is handed and never reads frame.bars', () => {
    const data = config('ae-wave');
    const quiet = field(72, 0);
    const loud = field(72, 1.2);
    const frame = frameWith(field(72, 1));
    expect(drawWave(data, quiet, frame).calls).not.toEqual(drawWave(data, loud, frame).calls);

    // Two hostile bar fields with the same prepared field draw the same wave:
    // the analysed bars reach the wave through the pipeline, not around it.
    const prepared = field(72, (i, n) => Math.pow(1 - i / n, 2));
    const a = drawWave(data, prepared, frameWith(field(72, 0.1)));
    const b = drawWave(data, prepared, frameWith(field(72, 1.3)));
    expect(a.calls).toEqual(b.calls);
  });

  it('takes a different picture from every Motion Style', () => {
    const frame = frameWith(field(72, (i, n) => Math.max(0, Math.pow(1 - i / n, 3))));
    const pictures = ['serene', 'dreamy', 'bouncy', 'groovy', 'powerful', 'dramatic'].map((motionStyle) =>
      drawAe(config('ae-wave', { motionStyle: motionStyle as never }), frame).calls.join(','),
    );
    for (let a = 0; a < pictures.length; a += 1) {
      for (let b = a + 1; b < pictures.length; b += 1) expect(pictures[a], `${a} vs ${b}`).not.toBe(pictures[b]);
    }
  });

  it('takes a different picture from every Spectrum Map', () => {
    const frame = frameWith(field(72, (i, n) => Math.max(0, Math.pow(1 - i / n, 3))));
    const pictures = (['raw', 'balanced', 'symmetric', 'repeated'] as const).map((spectrumMap) =>
      drawAe(config('ae-wave', { spectrumMap }), frame).calls.join(','),
    );
    for (let a = 0; a < pictures.length; a += 1) {
      for (let b = a + 1; b < pictures.length; b += 1) expect(pictures[a], `${a} vs ${b}`).not.toBe(pictures[b]);
    }
  });

  it('follows Intensity, Speed, Trail and Glow', () => {
    const frame = frameWith(field(72, (i, n) => Math.max(0, Math.pow(1 - i / n, 2))));
    const spread = (data: VisualizerConfig) => {
      const surface = drawAe(data, frame);
      const ys = surface.points.map((point) => Math.abs(point.y - (RECT.y + RECT.h / 2)));
      return Math.max(...ys);
    };
    expect(spread(config('ae-wave', { intensity: 1.8 }))).toBeGreaterThan(spread(config('ae-wave', { intensity: 0.4 })) * 1.4);

    const slow = drawAe(config('ae-wave', { speed: 0.3 }), frameWith(frame.bars, 7.25));
    const fast = drawAe(config('ae-wave', { speed: 2.4 }), frameWith(frame.bars, 7.25));
    expect(slow.calls).not.toEqual(fast.calls);

    const plain = drawAe(config('ae-wave', { glow: 0, trail: 0 }), frame);
    const glowing = drawAe(config('ae-wave', { glow: 0.9, trail: 0 }), frame);
    expect(glowing.calls.length).toBeGreaterThan(plain.calls.length);
    const trailing = drawAe(config('ae-wave', { glow: 0, trail: 0.9 }), frame);
    expect(trailing.calls.length).toBeGreaterThan(plain.calls.length);
  });

  it('keeps the multi-curve design and ignores Bar Count', () => {
    const frame = frameWith(field(72, 0.8));
    const a = drawAe(config('ae-wave', { barCount: 40, glow: 0 }), frame);
    const b = drawAe(config('ae-wave', { barCount: 192, glow: 0 }), frame);
    expect(a.calls).toEqual(b.calls);
    // Three curves: the two pastel echoes plus the main line.
    expect(a.calls.filter((call) => call === 'beginPath()').length).toBeGreaterThanOrEqual(3);
    // The design is the wave's own 180 samples, not the spectrum's bin count.
    expect(a.points.length).toBeGreaterThan(3 * 100);
  });

  it('is deterministic: the same moment draws the same wave', () => {
    const frame = frameWith(field(72, 0.6), 5.5);
    expect(drawAe(config('ae-wave'), frame).calls).toEqual(drawAe(config('ae-wave'), frame).calls);
  });

  it('still ships six AE overlays', () => {
    expect([...SUPPORTED_SHADER_IDS].sort()).toEqual(
      ['ae-center', 'ae-eclipse', 'ae-horizon', 'ae-needle', 'ae-ring', 'ae-wave'].sort(),
    );
    for (const id of SUPPORTED_SHADER_IDS) expect(isSupportedShader(id)).toBe(true);
  });
});

// ── FIX-02: resize in both directions ──────────────────────────────────────

const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;

/** A drag in the handle's own direction, in composition px, rotated with it. */
function dragFor(handle: string, distance: number, rotation = 0): { dx: number; dy: number } {
  const sx = handle.includes('e') ? 1 : handle.includes('w') ? -1 : 0;
  const sy = handle.includes('s') ? 1 : handle.includes('n') ? -1 : 0;
  const rad = (rotation * Math.PI) / 180;
  const x = sx * distance;
  const y = sy * distance;
  return { dx: x * Math.cos(rad) - y * Math.sin(rad), dy: x * Math.sin(rad) + y * Math.cos(rad) };
}

function boxAfter(layer: Layer, handle: (typeof HANDLES)[number], distance: number, rotation = 0) {
  const t = { ...layer.transform, rotation };
  const withRotation = { ...layer, transform: t } as Layer;
  const drag = dragFor(handle, distance, rotation);
  const next = resizeTransformFromContent(withRotation, t, handle, drag.dx, drag.dy, COMP);
  return { before: layerContentBox(withRotation, COMP), after: layerContentBox({ ...withRotation, transform: next } as Layer, COMP), next };
}

describe('FIX-02 — all eight handles grow and shrink', () => {
  it('shrinks and grows a circular AE ring from every handle', () => {
    const layer = layerFor(config('ae-ring'));
    for (const handle of HANDLES) {
      const grow = boxAfter(layer, handle, 90);
      const shrink = boxAfter(layer, handle, -40);
      expect(grow.after.w, `${handle} grow w`).toBeGreaterThan(grow.before.w + 20);
      expect(grow.after.h, `${handle} grow h`).toBeGreaterThan(grow.before.h + 20);
      // The regression: a side handle's shrink used to snap back to the size it
      // had, because the untouched axis (scale 1) won the uniform comparison.
      expect(shrink.after.w, `${handle} shrink w`).toBeLessThan(shrink.before.w - 10);
      expect(shrink.after.h, `${handle} shrink h`).toBeLessThan(shrink.before.h - 10);
      // A true circle stays a circle.
      expect(Math.abs(shrink.after.w - shrink.after.h), `${handle} round`).toBeLessThan(1.5);
    }
  });

  it('keeps the opposite anchor still while shrinking and growing', () => {
    // A horizon row and a ring carry no built-in tilt, so their anchor edge is
    // exactly axis-aligned: it must not move at all.
    for (const id of ['ae-horizon', 'ae-ring']) {
      const layer = layerFor(config(id));
      // Which edges are anchored, and on which axis that anchor is exact: a
      // side handle pins one edge (its own axis), a corner pins one point.
      const anchors: Record<string, { corners: number[]; axes: Array<'x' | 'y'> }> = {
        e: { corners: [0, 3], axes: ['x'] },
        w: { corners: [1, 2], axes: ['x'] },
        n: { corners: [2, 3], axes: ['y'] },
        s: { corners: [0, 1], axes: ['y'] },
        nw: { corners: [2], axes: ['x', 'y'] },
        ne: { corners: [3], axes: ['x', 'y'] },
        se: { corners: [0], axes: ['x', 'y'] },
        sw: { corners: [1], axes: ['x', 'y'] },
      };
      for (const distance of [-60, 80]) {
        for (const handle of HANDLES) {
          const drag = dragFor(handle, distance);
          const next = resizeTransformFromContent(layer, layer.transform, handle, drag.dx, drag.dy, COMP);
          const before = contentCorners(layer, COMP);
          const after = contentCorners({ ...layer, transform: next } as Layer, COMP);
          const anchor = anchors[handle];
          for (const index of anchor.corners) {
            for (const axis of anchor.axes) {
              expect(Math.abs(after[index][axis] - before[index][axis]), `${id} ${handle} ${distance} corner ${index} ${axis}`).toBeLessThan(1.5);
            }
          }
        }
      }
    }
  });

  it('holds the anchor of a tilted ellipse along the drag axis', () => {
    const layer = layerFor(config('ae-eclipse'));
    for (const distance of [-60, 80]) {
      const t = layer.transform;
      const drag = dragFor('e', distance);
      const next = resizeTransformFromContent(layer, t, 'e', drag.dx, drag.dy, COMP);
      // The west edge of the graphic is the anchor: it stays where it was.
      const before = contentCorners(layer, COMP);
      const after = contentCorners({ ...layer, transform: next } as Layer, COMP);
      expect(Math.abs(after[0].x - before[0].x)).toBeLessThan(1.5);
      expect(Math.abs(after[3].x - before[3].x)).toBeLessThan(1.5);
    }
  });

  it('resizes a rotated layer along its own axes with the far corner fixed', () => {
    const layer = layerFor(config('ae-eclipse'), { rotation: 32 });
    for (const handle of ['e', 'n', 'sw', 'ne'] as const) {
      const { next } = boxAfter(layer, handle, -50, 32);
      const rotated = { ...layer, transform: { ...layer.transform, rotation: 32 } } as Layer;
      const moved = { ...rotated, transform: next } as Layer;
      const beforeCorners = contentCorners(rotated, COMP);
      const afterCorners = contentCorners(moved, COMP);
      const opposite: Record<string, number> = { e: 0, w: 1, n: 2, s: 3, ne: 3, sw: 1, nw: 2, se: 0 };
      const index = opposite[handle];
      // A rotated, non-square graphic mixes the two axes in its own bounding
      // box, so a drag on one axis moves the far corner by a few px; the exact
      // anchor is asserted on untilted layers above.
      expect(Math.abs(afterCorners[index].x - beforeCorners[index].x), `${handle} x`).toBeLessThan(6);
      expect(Math.abs(afterCorners[index].y - beforeCorners[index].y), `${handle} y`).toBeLessThan(6);
      // The drag is not lost: the box really got smaller.
      const before = layerContentBox(rotated, COMP);
      const after = layerContentBox(moved, COMP);
      expect(after.w).toBeLessThan(before.w - 5);
    }
  });

  it('lets an elliptical ring follow each axis on its own', () => {
    const layer = layerFor(config('ae-eclipse'));
    const wide = boxAfter(layer, 'e', 120);
    const grewW = wide.after.w - wide.before.w;
    expect(grewW).toBeGreaterThan(80);
    // A tilted ellipse's bounding box mixes the axes a little (the tilt turns
    // the wider ellipse into a slightly taller box); it must stay a fraction of
    // the axis that was dragged.
    expect(wide.after.h - wide.before.h).toBeLessThan(grewW * 0.35);
    const tall = boxAfter(layer, 's', 60);
    expect(tall.after.h).toBeGreaterThan(tall.before.h + 30);
    expect(tall.after.w - tall.before.w).toBeLessThan((tall.after.h - tall.before.h) * 1.4);
    // …and each axis shrinks on its own too.
    const narrow = boxAfter(layer, 'w', -50);
    expect(narrow.after.w).toBeLessThan(narrow.before.w - 20);
    expect(narrow.after.h).toBeLessThan(narrow.before.h + 1);
  });

  it('keeps the aspect ratio when the corner is dragged with keepAspect', () => {
    const layer = layerFor(config('ae-eclipse'));
    const ratio = layerContentBox(layer, COMP);
    const ratioBefore = ratio.w / ratio.h;
    const drag = dragFor('se', -45);
    const next = resizeTransformFromContent(layer, layer.transform, 'se', drag.dx, drag.dy, COMP, { keepAspect: true });
    const after = layerContentBox({ ...layer, transform: next } as Layer, COMP);
    expect(after.w).toBeLessThan(ratio.w);
    expect(after.w / after.h).toBeCloseTo(ratioBefore, 1);
  });

  it('handles the selection through the same handle points that are drawn', () => {
    const layer = layerFor(config('ae-ring'));
    const handles = contentHandlePoints(layer, COMP);
    for (const handle of HANDLES) {
      expect(Number.isFinite(handles[handle].x)).toBe(true);
      expect(Number.isFinite(handles[handle].y)).toBe(true);
    }
  });
});

describe('FIX-02 — the envelope covers Trail, Glow and Motion', () => {
  it('contains every painted point at the loudest setting', () => {
    for (const id of SUPPORTED_SHADER_IDS) {
      const data = config(id, { motionStyle: 'groovy', glow: 1, trail: 0.9, intensity: 2 });
      const envelope = aeEnvelope(id, data, RECT);
      const surface = drawAe(data, frameWith(field(72, 1.3)));
      const cx = RECT.x + RECT.w / 2;
      const cy = RECT.y + RECT.h / 2;
      for (const point of surface.points) {
        expect(point.x - cx, `${id} x`).toBeGreaterThanOrEqual(envelope.left - 8);
        expect(point.x - cx, `${id} x`).toBeLessThanOrEqual(envelope.right + 8);
        expect(point.y - cy, `${id} y`).toBeGreaterThanOrEqual(envelope.top - 8);
        expect(point.y - cy, `${id} y`).toBeLessThanOrEqual(envelope.bottom + 8);
      }
    }
  });

  it('grows with the Trail echo passes it has to cover', () => {
    for (const id of ['ae-horizon', 'ae-ring', 'ae-wave'] as const) {
      const quiet = aeEnvelope(id, config(id, { trail: 0, glow: 0 }), RECT);
      const trailing = aeEnvelope(id, config(id, { trail: 1, glow: 0 }), RECT);
      expect(trailing.right - trailing.left, id).toBeGreaterThan(quiet.right - quiet.left);
    }
  });
});

// ── FIX-03: core and glow colour are independent ───────────────────────────

describe('FIX-03 — Core / Glow colour independence', () => {
  it('defaults to the white core of every earlier project', () => {
    expect(clampCoreColorMode(undefined)).toBe('white');
    expect(clampCoreColorMode('nonsense')).toBe('white');
    expect(clampCoreColorMode('palette')).toBe('palette');

    const solid = config('ae-horizon', { colorMode: 'solid', color1: '#7BE0D6' });
    const surface = drawAe(solid, frameWith(field(72, 0.8)));
    expect(surface.colors).toContain('rgba(255,255,255,0.97)');
    expect(coreColorFor(solid, 0.5, 1)).toBe('#FFFFFF');
  });

  it('paints the centre line in the palette when it follows it — even at Glow 0', () => {
    const data = config('ae-horizon', { colorMode: 'solid', color1: '#7BE0D6', coreColorMode: 'palette', glow: 0 });
    expect(coreColorFor(data, 0.5, 1)).toBe('#7BE0D6');
    const surface = drawAe(data, frameWith(field(72, 0.8)));
    expect(surface.colors.some((color) => color.startsWith('rgba(123,224,214'))).toBe(true);
    // No white hot core is left over in this mode.
    expect(surface.colors).not.toContain('rgba(255,255,255,0.97)');
  });

  it('keeps the glow in palette colour whatever the core does', () => {
    const base = config('ae-horizon', { colorMode: 'gradient', gradientStops: ['#ff0000', '#00ff00', '#0000ff'] });
    const whiteCore = drawAe({ ...base, coreColorMode: 'white', glow: 1 }, frameWith(field(72, 0.6)));
    const paletteCore = drawAe({ ...base, coreColorMode: 'palette', glow: 1 }, frameWith(field(72, 0.6)));
    const auraCalls = (colors: string[]) => colors.filter((color) => color.includes(',0.'));
    expect(auraCalls(whiteCore.colors).length).toBeGreaterThan(10);
    expect(auraCalls(paletteCore.colors).length).toBeGreaterThan(10);
    // The aura of both draws starts from the same ramp colour.
    expect(glowColorAt(base, 0.2, 1)).toBe(rampColorAt(base, 0.2, 1));
    expect(aeColorAt(base, 0.2, 1)).toBe(rampColorAt(base, 0.2, 1));
  });

  it('varies with the Glow amount, keeping the core sharp', () => {
    const data = config('ae-ring', { coreColorMode: 'palette', colorMode: 'cycle', cycleSpeed: 0.3 });
    const pictures = [0, 0.5, 1].map((glow) => {
      const surface = drawAe({ ...data, glow }, frameWith(field(72, 0.7)));
      return `${surface.widths.join(',')}|${surface.colors.join(',')}`;
    });
    expect(pictures[0]).not.toBe(pictures[1]);
    expect(pictures[1]).not.toBe(pictures[2]);
    // The core line is drawn at its own thin width, never with the aura's.
    const surface = drawAe({ ...data, glow: 0 }, frameWith(field(72, 0.7)));
    expect(surface.widths.every((width) => width < 8)).toBe(true);
  });

  it('supports the three Colour Modes by name', () => {
    expect(COLOR_MODE_LABELS.solid).toBe('Single Color');
    expect(COLOR_MODE_LABELS.gradient).toBe('Spatial Gradient');
    expect(COLOR_MODE_LABELS.cycle).toBe('Dynamic Color Cycle');
    expect(CORE_COLOR_LABELS.white).toContain('White');
    expect(CORE_COLOR_LABELS.palette).toBe('Follow Palette');
  });

  it('applies the core colour to AE WAVE as well', () => {
    const white = drawAe(config('ae-wave', { coreColorMode: 'white', glow: 0 }), frameWith(field(72, 0.8)));
    const palette = drawAe(
      config('ae-wave', { coreColorMode: 'palette', glow: 0, colorMode: 'solid', color1: '#FF7A00' }),
      frameWith(field(72, 0.8)),
    );
    expect(white.colors).toContain('rgba(255,255,255,0.96)');
    expect(palette.colors.some((color) => color.startsWith('rgba(255,122,0'))).toBe(true);
    expect(palette.colors).not.toContain('rgba(255,255,255,0.96)');
  });

  it('keeps White for an old project and stores Follow Palette for a new one', () => {
    const old = repairVisualizer({ ...DEFAULT_VISUALIZER, geometry: 'mirror', shader: 'ae-horizon' });
    expect(old.coreColorMode).toBeUndefined();
    expect(drawAe(old, frameWith(field(72, 0.6))).colors).toContain('rgba(255,255,255,0.97)');

    const saved = repairVisualizer({ ...DEFAULT_VISUALIZER, geometry: 'mirror', shader: 'ae-horizon', coreColorMode: 'palette' });
    expect(saved.coreColorMode).toBe('palette');
    const roundTrip = JSON.parse(JSON.stringify({ layers: [layerFor(saved)] }));
    const restored = repairVisualizer(roundTrip.layers[0].data);
    expect(restored.coreColorMode).toBe('palette');
  });
});
