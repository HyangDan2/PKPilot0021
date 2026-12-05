/**
 * LJÓMA V2.4 — Final Correction (FIX-01 … FIX-06).
 *
 * FIX-01  the AE renderer reads the shared pipeline (FFT field, Spectrum Map,
 *         Motion Style, Dynamic Colour, Intensity/Speed/Glow/Trail)
 * FIX-02  circular / elliptical rings: balanced distribution, no seam, even
 *         spacing, explicit Mapping preserved
 * FIX-03  the selection box is the graphic the AE renderer draws
 * FIX-04  Single Colour / Spatial Gradient / Dynamic Colour Cycle
 * FIX-05  deprecated and unknown shader ids fall back instead of vanishing
 * FIX-06  the fixed background stays at the bottom, locked, and unmodified
 */

import { describe, expect, it, vi } from 'vitest';
import { compOf, createBackgroundLayer, createBackgroundVideoLayer, createDefaultLayers, createLayer } from '../../src/core/scene/defaults';
import { contentCorners, layerContentBox, resizeTransformFromContent } from '../../src/core/scene/bounds';
import { orderLayers } from '../../src/core/scene/order';
import { DEFAULT_VISUALIZER, DEFAULT_VISUALIZER_V2 } from '../../src/core/scene/defaults';
import type { Layer, VisualizerConfig } from '../../src/core/scene/types';
import { createProject } from '../../src/core/project/types';
import { DEPRECATED_SHADER_IDS, fallbackGeometryForShader, migrateProject, repairVisualizer } from '../../src/core/project/migrations';
import type { VisualizerFrame } from '../../src/core/visualizer/frame';
import { drawVisualizerV2 } from '../../src/core/visualizer/v2/draw';
import { visualizerContentRect } from '../../src/core/visualizer/v2/extent';
import {
  AE_RING_MAP,
  mapSpectrum,
  mapSpectrumRing,
  resolveAeSpectrumMap,
} from '../../src/core/visualizer/v2/mapping';
import {
  aeColorAt,
  aeEnvelope,
  aeLayout,
  aeUnitCount,
  aeUnitValues,
  isSupportedShader,
  SUPPORTED_SHADER_IDS,
} from '../../src/core/visualizer/v2/shader';
import { CUTTING_EDGE_PRESET_IDS, cuttingEdgePresets } from '../../src/core/visualizer/v2/types';

// ── helpers ────────────────────────────────────────────────────────────────

const COMP = compOf('16:9');
const RECT = { x: -480, y: -190, w: 960, h: 380 };

/** A bass-heavy field: the shape a real mix produces in analysis order. */
function bassHeavy(count = 116): Float32Array {
  const values = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    values[i] = Math.max(0, Math.min(1, Math.pow(1 - i / count, 3) * 0.95));
  }
  return values;
}

function flat(count = 116, value = 0.5): Float32Array {
  return new Float32Array(count).fill(value);
}

function frameWith(bars: Float32Array, time = 3.4): VisualizerFrame {
  return { bars, wave: flat(64, 0.2), level: 0.7, bass: 0.6, mid: 0.5, treble: 0.3, peak: 1, progress: 0.2, time };
}

type Recorded = {
  calls: string[];
  colors: string[];
  /** Every point a segment touched, relative to the drawing origin. */
  points: Array<{ x: number; y: number }>;
};

function recordingCtx() {
  const calls: string[] = [];
  const colors: string[] = [];
  const points: Array<{ x: number; y: number }> = [];
  const gradient = { addColorStop: vi.fn() };
  const state = { strokeStyle: '', fillStyle: '' };
  const record = (name: string) => (...args: unknown[]) => {
    const rounded = args.map((value) => (typeof value === 'number' ? Math.round(value * 10) / 10 : value));
    calls.push(`${name}(${rounded.join(',')})`);
  };
  const ctx = {
    calls,
    colors,
    points,
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    lineWidth: 0,
    lineCap: 'butt',
    lineJoin: 'miter',
    shadowColor: '',
    shadowBlur: 0,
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
      calls.push(`moveTo(${Math.round(x * 10) / 10},${Math.round(y * 10) / 10})`);
    },
    lineTo: (x: number, y: number) => {
      points.push({ x, y });
      calls.push(`lineTo(${Math.round(x * 10) / 10},${Math.round(y * 10) / 10})`);
    },
    arc: (x: number, y: number) => {
      points.push({ x, y });
      calls.push(`arc(${Math.round(x * 10) / 10},${Math.round(y * 10) / 10})`);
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
  return { ctx: ctx as unknown as CanvasRenderingContext2D & Recorded, calls, colors, points };
}

const preset = (id: string) => cuttingEdgePresets().find((item) => item.id === id)!;

function aeConfig(id: string, patch: Partial<VisualizerConfig> = {}): VisualizerConfig {
  return { ...DEFAULT_VISUALIZER, smoothing: 0, ...preset(id).config, ...patch } as VisualizerConfig;
}

/** Draws one AE overlay and returns what reached the canvas. */
function drawAe(config: VisualizerConfig, frame: VisualizerFrame, rect = RECT) {
  const surface = recordingCtx();
  drawVisualizerV2(surface.ctx, frame, config, rect);
  return surface;
}

// ── FIX-01: one engine ─────────────────────────────────────────────────────

describe('FIX-01 — the AE renderer reads the shared pipeline', () => {
  it('ships six AE overlays and no retired engine id', () => {
    expect([...SUPPORTED_SHADER_IDS].sort()).toEqual(
      ['ae-center', 'ae-eclipse', 'ae-horizon', 'ae-needle', 'ae-ring', 'ae-wave'].sort(),
    );
    expect([...CUTTING_EDGE_PRESET_IDS]).toEqual(SUPPORTED_SHADER_IDS);
    for (const id of SUPPORTED_SHADER_IDS) expect(isSupportedShader(id)).toBe(true);
    expect(isSupportedShader('opal-fluid')).toBe(false);
  });

  it('draws a different overlay for every Motion Style (same field, same moment)', () => {
    const frame = frameWith(bassHeavy());
    const pictures = ['serene', 'dreamy', 'bouncy', 'groovy', 'powerful', 'dramatic'].map((motionStyle) =>
      drawAe(aeConfig('ae-horizon', { motionStyle: motionStyle as never }), frame).calls.join(','),
    );
    for (let a = 0; a < pictures.length; a += 1) {
      for (let b = a + 1; b < pictures.length; b += 1) {
        expect(pictures[a], `${a} vs ${b}`).not.toBe(pictures[b]);
      }
    }
  });

  it('follows Intensity, Speed, Glow and Trail', () => {
    const frame = frameWith(bassHeavy());
    const lengths = (config: VisualizerConfig) => {
      const surface = drawAe(config, frame);
      const ys = surface.points.map((point) => Math.abs(point.y));
      return Math.max(...ys);
    };
    const soft = lengths(aeConfig('ae-horizon', { intensity: 0.4 }));
    const loud = lengths(aeConfig('ae-horizon', { intensity: 1.6 }));
    expect(loud).toBeGreaterThan(soft * 1.5);

    // Speed moves the envelopes: the same second is a different picture.
    const slow = drawAe(aeConfig('ae-horizon', { speed: 0.25 }), frameWith(bassHeavy(), 7.25));
    const fast = drawAe(aeConfig('ae-horizon', { speed: 2.5 }), frameWith(bassHeavy(), 7.25));
    expect(slow.calls).not.toEqual(fast.calls);

    // Glow is drawn (a wide shadowed pass) and Trail adds echo passes.
    const plain = drawAe(aeConfig('ae-horizon', { glow: 0 }), frame);
    const glowing = drawAe(aeConfig('ae-horizon', { glow: 0.9 }), frame);
    expect(glowing.calls.length).toBeGreaterThan(plain.calls.length);
    const noTrail = drawAe(aeConfig('ae-horizon', { trail: 0, glow: 0 }), frame);
    const withTrail = drawAe(aeConfig('ae-horizon', { trail: 0.8, glow: 0 }), frame);
    expect(withTrail.calls.length).toBeGreaterThan(noTrail.calls.length);
  });

  it('lays the same field out for every Spectrum Map, and honours an explicit one', () => {
    const frame = frameWith(bassHeavy());
    const picked = mapSpectrum(bassHeavy(), 'symmetric');
    expect(resolveAeSpectrumMap('mirror', 'symmetric')).toBe('symmetric');
    expect(resolveAeSpectrumMap('circular', undefined)).toBe(AE_RING_MAP);
    expect(resolveAeSpectrumMap('mirror', undefined)).toBe('raw');
    // A stored layout is never replaced by the ring default.
    expect(resolveAeSpectrumMap('circular', 'raw')).toBe('raw');

    const pictures = (['raw', 'balanced', 'symmetric', 'repeated'] as const).map((spectrumMap) =>
      drawAe(aeConfig('ae-horizon', { spectrumMap }), frame).calls.join(','),
    );
    for (let a = 0; a < pictures.length; a += 1) {
      for (let b = a + 1; b < pictures.length; b += 1) expect(pictures[a]).not.toBe(pictures[b]);
    }
    // The layout is a placement, not new energy: length is preserved.
    expect(picked.length).toBe(bassHeavy().length);
  });

  it('is deterministic: the same moment draws the same frame', () => {
    const frame = frameWith(bassHeavy());
    const a = drawAe(aeConfig('ae-ring'), frame);
    const b = drawAe(aeConfig('ae-ring'), frame);
    expect(a.calls).toEqual(b.calls);
  });

  it('keeps a quiet passage as pearl dots instead of an empty overlay', () => {
    const silent = drawAe(aeConfig('ae-horizon'), frameWith(new Float32Array(116), 2));
    expect(silent.points.length).toBeGreaterThan(0);
    const short = Math.max(...silent.points.map((point) => Math.abs(point.y)));
    expect(short).toBeLessThan(4);
  });
});

// ── FIX-02: circular / elliptical ──────────────────────────────────────────

describe('FIX-02 — circular / elliptical mapping', () => {
  it('defaults a ring to Balanced + Repeated and supports all four layouts', () => {
    expect(AE_RING_MAP).toBe('repeated');
    for (const geometry of ['circular', 'elliptical'] as const) {
      expect(resolveAeSpectrumMap(geometry, undefined)).toBe('repeated');
      for (const mode of ['raw', 'balanced', 'symmetric', 'repeated'] as const) {
        expect(resolveAeSpectrumMap(geometry, mode)).toBe(mode);
      }
    }
  });

  it('balanced lifts the quiet end without letting the bass own a sector', () => {
    const values = new Float32Array(120).map((_, index) => Math.max(0.18, Math.pow(1 - index / 120, 3) * 0.95));
    const raw = mapSpectrumRing(values, 'raw');
    const balanced = mapSpectrumRing(values, 'balanced');
    expect(balanced[balanced.length - 1]).toBeGreaterThan(raw[raw.length - 1] * 1.2);
    expect(balanced[0]).toBeLessThanOrEqual(1);
    const quarter = (field: Float32Array, index: number) => {
      const size = Math.floor(field.length / 4);
      let sum = 0;
      for (let i = index * size; i < (index + 1) * size; i += 1) sum += field[i];
      return sum / size;
    };
    const dominance = (field: Float32Array) => {
      const means = [0, 1, 2, 3].map((index) => quarter(field, index));
      return Math.max(...means) / (means.reduce((a, b) => a + b, 0) / 4);
    };
    expect(dominance(balanced)).toBeLessThan(dominance(raw) * 0.92);
    // …and it never invents energy: silence stays silence.
    expect(Array.from(mapSpectrumRing(new Float32Array(120), 'balanced')).every((value) => value === 0)).toBe(true);
  });

  it('repeated tiles the balanced field seamlessly (ping-pong seam)', () => {
    const mapped = mapSpectrumRing(bassHeavy(120), 'repeated');
    // Walking the ring, neighbouring values never jump: the seam is a neighbour
    // relationship like any other.
    const jumps: number[] = [];
    for (let i = 0; i < mapped.length; i += 1) {
      jumps.push(Math.abs(mapped[(i + 1) % mapped.length] - mapped[i]));
    }
    const median = jumps.slice().sort((a, b) => a - b)[Math.floor(jumps.length / 2)];
    const seam = Math.abs(mapped[0] - mapped[mapped.length - 1]);
    expect(seam).toBeLessThanOrEqual(Math.max(0.02, median * 2.5));
  });

  it('distributes the ring around the whole circumference', () => {
    const frame = frameWith(bassHeavy());
    const surface = drawAe(aeConfig('ae-ring'), frame, { x: -300, y: -300, w: 600, h: 600 });
    const radiiByQuadrant: number[][] = [[], [], [], []];
    for (const point of surface.points) {
      const angle = Math.atan2(point.y, point.x);
      const quadrant = (Math.floor(((angle + Math.PI / 2 + Math.PI * 2) % (Math.PI * 2)) / (Math.PI / 2)) % 4 + 4) % 4;
      radiiByQuadrant[quadrant].push(Math.hypot(point.x, point.y));
    }
    const means = radiiByQuadrant.map((list) => list.reduce((a, b) => a + b, 0) / Math.max(1, list.length));
    const ratio = Math.max(...means) / Math.max(1e-6, Math.min(...means));
    // The raw field put the whole low end in one sector (≈2.5×); the ring default
    // keeps every sector moving within a readable range.
    expect(ratio).toBeLessThan(1.6);
  });

  it('spaces elliptical units by arc length, not by the ellipse parameter', () => {
    const config = aeConfig('ae-eclipse');
    const rect = { x: -400, y: -200, w: 800, h: 400 };
    const layout = aeLayout('ae-eclipse', config, rect, () => 0.6);
    const gaps: number[] = [];
    for (let i = 0; i < layout.units.length; i += 1) {
      const a = layout.units[i];
      const b = layout.units[(i + 1) % layout.units.length];
      gaps.push(Math.hypot(b.x1 - a.x1, b.y1 - a.y1));
    }
    const mean = gaps.reduce((x, y) => x + y, 0) / gaps.length;
    const spread = Math.sqrt(gaps.reduce((sum, gap) => sum + (gap - mean) ** 2, 0) / gaps.length) / mean;
    // Parameter spacing on a 2:1 ellipse varies by ~40 %; arc spacing is even.
    expect(spread).toBeLessThan(0.06);
  });

  it('keeps the ring and its bars inside the layer box plus the allowed overflow', () => {
    for (const id of ['ae-ring', 'ae-eclipse'] as const) {
      const config = aeConfig(id);
      const layout = aeLayout(id, config, RECT, () => 1.18);
      for (const unit of layout.units) {
        // The ECLIPSE ring is rotated -18°, so its axis-aligned extent is a
        // little wider than the box while its own reach stays inside it.
        expect(Math.abs(unit.x2 - (RECT.x + RECT.w / 2))).toBeLessThan(RECT.w / 2 * 1.06);
        expect(Math.abs(unit.y2 - (RECT.y + RECT.h / 2))).toBeLessThan(RECT.h / 2 * 1.16);
      }
    }
  });
});

// ── FIX-03: bounds ─────────────────────────────────────────────────────────

describe('FIX-03 — the selection box is the graphic', () => {
  it('wraps the AE overlay instead of the old empty authoring box', () => {
    const config = aeConfig('ae-ring');
    const content = visualizerContentRect(config, { x: -480, y: -190, w: 960, h: 380 });
    const layer = {
      id: 'viz',
      name: 'v',
      type: 'visualizer',
      visible: true,
      locked: false,
      z: 10,
      start: 0,
      end: 0,
      blend: 'normal',
      transform: { x: 0.5, y: 0.5, w: 0.5, h: 0.35, rotation: 0, opacity: 1 },
      data: config,
    } as Layer;
    const box = layerContentBox(layer, COMP);
    const framePx = { w: layer.transform.w * COMP.width, h: layer.transform.h * COMP.height };
    // A circle on a wide layer used to be framed by a 2.4× wide box.
    expect(box.w).toBeLessThan(framePx.w * 0.9);
    expect(box.h).toBeLessThanOrEqual(framePx.h * 1.25);
    expect(content.w).toBeGreaterThan(10);
  });

  it('covers every point the renderer can paint', () => {
    for (const id of ['ae-horizon', 'ae-ring', 'ae-eclipse', 'ae-needle', 'ae-wave'] as const) {
      const config = aeConfig(id, { motionStyle: 'groovy' });
      const envelope = aeEnvelope(id, config, RECT);
      const surface = drawAe(config, frameWith(flat(116, 1.3)));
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

  it('keeps a circular overlay circular and lets an elliptical one follow each axis', () => {
    const square = { x: 0, y: 0, w: 400, h: 400 };
    const wide = { x: 0, y: 0, w: 1200, h: 400 };
    const circleSquare = visualizerContentRect(aeConfig('ae-ring'), square);
    const circleWide = visualizerContentRect(aeConfig('ae-ring'), wide);
    // A circle ignores the extra width: the box stays square (the aura is
    // measured off the frame like the renderer draws it, so a wider frame may
    // add a few px of halo to both sides — the shape stays round).
    expect(Math.abs(circleSquare.w - circleSquare.h)).toBeLessThan(2);
    expect(Math.abs(circleWide.w - circleWide.h)).toBeLessThan(2);
    // …an ellipse uses it.
    const ellipseSquare = visualizerContentRect(aeConfig('ae-eclipse'), square);
    const ellipseWide = visualizerContentRect(aeConfig('ae-eclipse'), wide);
    expect(ellipseWide.w - ellipseWide.h).toBeGreaterThan(ellipseSquare.w - ellipseSquare.h);
  });

  it('resizes the graphic 1:1 with the handle drag', () => {
    const config = aeConfig('ae-eclipse');
    const layer = {
      id: 'viz',
      name: 'v',
      type: 'visualizer',
      visible: true,
      locked: false,
      z: 10,
      start: 0,
      end: 0,
      blend: 'normal',
      transform: { x: 0.5, y: 0.5, w: 0.5, h: 0.35, rotation: 0, opacity: 1 },
      data: config,
    } as Layer;
    const before = layerContentBox(layer, COMP);
    const next = resizeTransformFromContent(layer, layer.transform, 'e', 100, 0, COMP);
    const after = layerContentBox({ ...layer, transform: next } as Layer, COMP);
    expect(after.w - before.w).toBeCloseTo(100, 0);
    // The opposite edge stays put.
    const cornersBefore = contentCorners(layer, COMP);
    const cornersAfter = contentCorners({ ...layer, transform: next } as Layer, COMP);
    expect(cornersAfter[0].x).toBeCloseTo(cornersBefore[0].x, 0);
  });
});

// ── FIX-04: colour ─────────────────────────────────────────────────────────

describe('FIX-04 — Dynamic Colour', () => {
  it('uses the custom single colour for the aura and keeps the core white', () => {
    const config = aeConfig('ae-horizon', { colorMode: 'solid', color1: '#7BE0D6' });
    expect(aeColorAt(config, 0.2, 1)).toBe('#7BE0D6');
    expect(aeColorAt(config, 0.8, 1)).toBe('#7BE0D6');
    const surface = drawAe(config, frameWith(flat(116, 0.8)));
    expect(surface.colors.some((color) => color.startsWith('rgba(123,224,214'))).toBe(true);
    // The hot core is always pure white, independent of the chosen colour.
    expect(surface.colors).toContain('rgba(255,255,255,0.97)');
  });

  it('lays a spatial gradient along the shape and reverses it with the angle', () => {
    const config = aeConfig('ae-horizon', { colorMode: 'gradient', gradientStops: ['#ff0000', '#0000ff'], gradientAngle: 0 });
    const left = aeColorAt(config, 0, 1);
    const right = aeColorAt(config, 1, 1);
    expect(left).not.toBe(right);
    const reversed = aeColorAt({ ...config, gradientAngle: 180 }, 0, 1);
    expect(reversed).toBe(right);
  });

  it('moves the ramp with the cycle speed and only with it', () => {
    const config = aeConfig('ae-horizon', { colorMode: 'cycle', cycleSpeed: 0.4, gradientStops: ['#ff0000', '#00ff00', '#0000ff'] });
    const t0 = aeColorAt(config, 0.3, 0);
    const t1 = aeColorAt(config, 0.3, 1.4);
    expect(t0).not.toBe(t1);
    const stopped = aeColorAt({ ...config, cycleSpeed: 0 }, 0.3, 0);
    expect(stopped).toBe(aeColorAt({ ...config, cycleSpeed: 0 }, 0.3, 9));
    // A gradient does not drift on its own.
    const gradient = aeConfig('ae-horizon', { colorMode: 'gradient' });
    expect(aeColorAt(gradient, 0.3, 0)).toBe(aeColorAt(gradient, 0.3, 12));
  });

  it('never randomises: the same moment gives the same colours', () => {
    const config = aeConfig('ae-ring', { colorMode: 'cycle', cycleSpeed: 0.3 });
    const a = drawAe(config, frameWith(bassHeavy(), 4.4));
    const b = drawAe(config, frameWith(bassHeavy(), 4.4));
    expect(a.colors).toEqual(b.colors);
  });
});

// ── FIX-05: project compatibility ──────────────────────────────────────────

describe('FIX-05 — project compatibility', () => {
  const legacy = (shader: string, patch: Record<string, unknown> = {}) => ({
    ...DEFAULT_VISUALIZER,
    geometry: 'arc',
    renderStyle: 'glass-blade',
    motionStyle: 'dreamy',
    palette: 'opal',
    colorMode: 'gradient',
    gradientStops: ['#FFB8A2', '#E5B2FF', '#8EECE2'],
    barCount: 88,
    intensity: 1.05,
    shader,
    ...patch,
  });

  it('drops every retired shader id and keeps geometry, layout and colours', () => {
    for (const id of DEPRECATED_SHADER_IDS) {
      const repaired = repairVisualizer(legacy(id));
      expect(repaired.shader, id).toBeUndefined();
      expect(repaired.geometry).toBe('arc');
      expect(repaired.renderStyle).toBe('glass-blade');
      expect(repaired.motionStyle).toBe('dreamy');
      expect(repaired.palette).toBe('opal');
      expect(repaired.gradientStops).toEqual(['#FFB8A2', '#E5B2FF', '#8EECE2']);
      expect(repaired.barCount).toBe(88);
      expect(repaired.intensity).toBe(1.05);
    }
  });

  it('drops an unknown shader id as well', () => {
    const repaired = repairVisualizer(legacy('my-custom-shader'));
    expect(repaired.shader).toBeUndefined();
    expect(repaired.geometry).toBe('arc');
  });

  it('keeps a supported shader id', () => {
    for (const id of SUPPORTED_SHADER_IDS) {
      expect(repairVisualizer(legacy(id)).shader).toBe(id);
    }
  });

  it('gives a shader-only layer the shape its look belonged to', () => {
    const repaired = repairVisualizer({ ...DEFAULT_VISUALIZER, shader: 'opal-fluid' });
    expect(repaired.shader).toBeUndefined();
    expect(repaired.geometry).toBe(fallbackGeometryForShader('opal-fluid'));
  });

  it('survives a save → load round trip and still draws', () => {
    const project = createProject('V2.3 project', '16:9');
    const layer = createDefaultLayers('16:9').find((item) => item.type === 'visualizer') as Layer;
    const saved = {
      ...project,
      layers: [{ ...layer, data: { ...layer.data, ...legacy('opal-fluid') } }],
    };
    const json = JSON.parse(JSON.stringify(saved));
    const { project: migrated, report } = migrateProject(json);
    expect(report.future).toBe(false);
    const restored = (migrated?.layers as Layer[]).find((item) => item.type === 'visualizer')!;
    const data = restored.data as VisualizerConfig;
    expect(data.shader).toBeUndefined();
    expect(data.geometry).toBe('arc');
    const surface = recordingCtx();
    drawVisualizerV2(surface.ctx, frameWith(bassHeavy()), data, RECT);
    expect(surface.calls.some((call) => call.startsWith('lineTo(') || call.startsWith('fill('))).toBe(true);
    // Saving the repaired layer keeps it loadable.
    const again = migrateProject(JSON.parse(JSON.stringify({ ...migrated, layers: [restored] })));
    const data2 = ((again.project?.layers as Layer[])[0].data as VisualizerConfig);
    expect(data2.shader).toBeUndefined();
    expect(data2.geometry).toBe('arc');
  });

  it('never lets an unknown shader blank a layer', () => {
    const config = { ...aeConfig('ae-horizon'), shader: 'not-a-shader' as never };
    const surface = recordingCtx();
    drawVisualizerV2(surface.ctx, frameWith(bassHeavy()), config, RECT);
    expect(surface.calls.length).toBeGreaterThan(10);
  });
});

// ── FIX-06: fixed background ───────────────────────────────────────────────

describe('FIX-06 — fixed background', () => {
  it('starts on the canvas, locked, neutral and at the bottom', () => {
    const image = createBackgroundLayer(COMP);
    expect(image.transform).toMatchObject({ x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0 });
    expect(image.locked).toBe(true);
    expect(image.z).toBe(0);
    expect(image.data.fit).toBe('cover');
    expect(image.data.dim).toBe(0);
    const video = createBackgroundVideoLayer(COMP);
    expect(video.locked).toBe(true);
    expect(video.transform).toMatchObject({ x: 0.5, y: 0.5, w: 1, h: 1 });
    expect(video.data.loop).toBe(true);
    expect(video.data.dim).toBe(0);
  });

  it('adds a background at the bottom without nudging it or any other layer', () => {
    const existing = createDefaultLayers('16:9');
    const before = existing.map((layer) => ({ ...layer.transform }));
    const added = createLayer('background-image', '16:9', existing);
    expect(added.z).toBe(0);
    expect(added.locked).toBe(true);
    expect(added.transform).toMatchObject({ x: 0.5, y: 0.5 });
    existing.forEach((layer, index) => expect(layer.transform).toEqual(before[index]));
    // …and the painter order keeps it under everything, whatever its z.
    const ordered = orderLayers([...existing, added]);
    expect(ordered[0].type).toBe('background-image');
  });

  it('keeps a background picture free of spring colour changes', () => {
    const repaired = repairVisualizer({ ...DEFAULT_VISUALIZER_V2 });
    expect(repaired.shader).toBe('ae-horizon');
    // A picture or clip is shown with no dim/blur/colour shift unless asked for.
    const image = createBackgroundLayer(COMP, { data: { ...createBackgroundLayer(COMP).data } });
    expect(image.data).toMatchObject({ dim: 0, blur: 0, brightness: 1, fit: 'cover' });
    const video = createBackgroundVideoLayer(COMP, { data: { ...createBackgroundVideoLayer(COMP).data } });
    expect(video.data).toMatchObject({ dim: 0, blur: 0, brightness: 1 });
  });

  it('ships the default project on AE HORIZON with the retuned level', () => {
    const layer = createDefaultLayers('16:9').find((item) => item.type === 'visualizer') as Layer;
    const data = layer.data as VisualizerConfig;
    expect(data.shader).toBe('ae-horizon');
    expect(data.intensity).toBe(DEFAULT_VISUALIZER_V2.intensity);
    expect(aeUnitCount('ae-horizon', data)).toBeGreaterThan(0);
    expect(aeUnitValues('ae-horizon', data, bassHeavy(), 64).length).toBe(64);
  });
});
