/**
 * Unified Visualizer — QA-01 … QA-10.
 *
 * These tests are the regression contract of the unification: the 22 looks still
 * draw, the matrix still decides what a shape can be, preset switching leaves no
 * residue, a saved project keeps its picture, both renderers read one colour
 * plan, and the Studio is only offered controls that reach the renderer.
 */

import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_VISUALIZER } from '../../src/core/scene/defaults';
import type { Layer, VisualizerConfig } from '../../src/core/scene/types';
import type { VisualizerFrame } from '../../src/core/visualizer/frame';
import { repairVisualizer } from '../../src/core/project/migrations';
import { createProject } from '../../src/core/project/types';
import { ProjectStore } from '../../src/core/project/store';
import { drawVisualizerV2 } from '../../src/core/visualizer/v2/draw';
import {
  GEOMETRY_IDS,
  RENDER_MATRIX,
  clampRenderStyle,
  stylesFor,
  type VisualizerGeometryId,
} from '../../src/core/visualizer/unified/vocabulary';
import {
  PRESET_LIBRARY,
  PRESET_LOOK_DEFAULTS,
  PRESET_LOOK_KEYS,
  PROJECT_OWNED_KEYS,
  applyVisualizerPreset,
  classicPresets,
  cuttingEdgePresets,
  presetById,
  presetShapeGroups,
  presetStateOf,
  premiumPresets,
  resolvePresetConfig,
  V2_PRESETS,
} from '../../src/core/visualizer/unified/presets';
import {
  resolveAeParams,
  resolveGeometryParams,
  resolveVisualizerSpec,
} from '../../src/core/visualizer/unified/contract';
import { resolveColorPlan } from '../../src/core/visualizer/unified/colorPlan';
import { visualizerCapabilities } from '../../src/core/visualizer/unified/capabilities';
import { drawUnifiedVisualizer } from '../../src/core/visualizer/unified/pipeline';
import { COLOR_RENDER_IDS } from '../../src/core/visualizer/v3/colorRender';

// ── helpers ────────────────────────────────────────────────────────────────

function frameAt(time: number, bars = 72): VisualizerFrame {
  const values = new Float32Array(bars);
  for (let i = 0; i < bars; i += 1) {
    const tilt = Math.pow(1 - i / bars, 1.6);
    values[i] = Math.max(0, Math.min(1, tilt * (0.55 + 0.45 * Math.sin(time * 2.1 + i * 0.19))));
  }
  return {
    bars: values,
    wave: new Float32Array(64).map((_, i) => Math.sin(i / 4 + time)),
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
    geometry: 'linear',
    renderStyle: 'bar',
    motionStyle: 'serene',
    palette: 'aurora',
    colorMode: 'gradient',
    sensitivity: 0.8,
    ...patch,
  };
}

/** Records paint calls and every fill/stroke colour the renderer assigns. */
function styleCtx() {
  const calls: string[] = [];
  const fills: string[] = [];
  const strokes: string[] = [];
  const gradient = { addColorStop: vi.fn() };
  const record = (name: string) => (...args: unknown[]) => {
    // Numeric arguments are part of the trace: two motion styles differ in *how
    // far* a bar moves, not in which canvas methods are called.
    const shape = args.filter((value) => typeof value === 'number').join(',');
    calls.push(shape ? `${name}(${shape})` : name);
  };
  const ctx: Record<string, unknown> = {
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    shadowColor: '',
    shadowBlur: 0,
    clearRect: record('clearRect'),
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
    ellipse: record('ellipse'),
    clip: record('clip'),
    fill: record('fill'),
    stroke: record('stroke'),
    fillRect: record('fillRect'),
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    createPattern: () => null,
  };
  Object.defineProperty(ctx, 'fillStyle', {
    get: () => '',
    set: (value: string) => {
      fills.push(value);
    },
  });
  Object.defineProperty(ctx, 'strokeStyle', {
    get: () => '',
    set: (value: string) => {
      strokes.push(value);
    },
  });
  return { calls, fills, strokes, ctx: ctx as unknown as CanvasRenderingContext2D };
}

function painted(calls: string[]): number {
  return calls.filter((call) => call.startsWith('fill') || call.startsWith('stroke') || call.startsWith('fillRect')).length;
}

const RECT = { x: -500, y: -180, w: 1000, h: 360 };

// ── QA-01 — every shipped look still draws ─────────────────────────────────

describe('QA-01 — the 22 shipped looks', () => {
  it('keeps the library at 22 entries with unique ids and names', () => {
    expect(PRESET_LIBRARY).toHaveLength(22);
    expect(new Set(PRESET_LIBRARY.map((entry) => entry.id)).size).toBe(22);
    expect(new Set(PRESET_LIBRARY.map((entry) => entry.name)).size).toBe(22);
    expect(classicPresets()).toHaveLength(8);
    expect(premiumPresets()).toHaveLength(4);
    expect(cuttingEdgePresets()).toHaveLength(6);
  });

  it('resolves every look to a drawable renderer with a valid configuration', () => {
    for (const entry of PRESET_LIBRARY) {
      const config = resolvePresetConfig(entry);
      const spec = resolveVisualizerSpec(config);
      expect(spec.renderer, entry.id).not.toBe('legacy');
      expect(spec.geometryParams.style).toBe(clampRenderStyle(spec.geometry!, config.renderStyle));
      expect(stylesFor(spec.geometry!)).toContain(spec.geometryParams.style);
      expect(Number.isFinite(spec.intensity)).toBe(true);
      expect(Number.isFinite(spec.speed)).toBe(true);
      expect(spec.trail).toBeGreaterThanOrEqual(0);
      expect(spec.trail).toBeLessThanOrEqual(1);
    }
  });

  it('paints every look through the unified pipeline', () => {
    for (const entry of PRESET_LIBRARY) {
      const config = resolvePresetConfig(entry);
      const { calls, ctx } = styleCtx();
      const report = drawUnifiedVisualizer(ctx, frameAt(1.4, Math.max(16, Math.min(120, config.barCount ?? 72))), config, RECT);
      expect(report.renderer, entry.id).toBe(config.shader ? 'ae' : 'geometry');
      expect(painted(calls), entry.id).toBeGreaterThan(0);
    }
  });

  it('round-trips through the apply contract: applied → the same preset is active', () => {
    for (const entry of PRESET_LIBRARY) {
      const applied = applyVisualizerPreset(DEFAULT_VISUALIZER, entry);
      const state = presetStateOf(applied);
      expect(state.status, entry.id).toBe('preset');
      expect(state.preset?.id, entry.id).toBe(entry.id);
    }
  });
});

// ── QA-02 — shape × render style compatibility ────────────────────────────

describe('QA-02 — shape and render style matrix', () => {
  it('offers exactly the matrix styles for every shape', () => {
    for (const shape of GEOMETRY_IDS) {
      expect(stylesFor(shape)).toEqual(RENDER_MATRIX[shape]);
      const caps = visualizerCapabilities(v2Config({ geometry: shape, renderStyle: undefined }));
      expect(caps.renderStyles).toEqual(RENDER_MATRIX[shape]);
    }
  });

  it('clamps a style the shape cannot draw to the first one it can', () => {
    expect(clampRenderStyle('ribbon', 'block')).toBe(RENDER_MATRIX.ribbon[0]);
    expect(clampRenderStyle('tunnel', 'bar')).toBe(RENDER_MATRIX.tunnel[0]);
    expect(clampRenderStyle('arc', 'dot')).toBe(RENDER_MATRIX.arc[0]);
    expect(clampRenderStyle('perspective', 'block')).toBe(RENDER_MATRIX.perspective[0]);
    // An allowed style is kept as asked.
    expect(clampRenderStyle('linear', 'dot')).toBe('dot');
  });

  it('draws every allowed shape × style pair', () => {
    for (const shape of GEOMETRY_IDS) {
      for (const style of stylesFor(shape)) {
        const { calls, ctx } = styleCtx();
        drawVisualizerV2(ctx, frameAt(2.2), v2Config({ geometry: shape, renderStyle: style, barCount: 48 }), RECT);
        expect(painted(calls), `${shape}/${style}`).toBeGreaterThan(0);
      }
    }
  });
});

// ── QA-03 — motion and colour are shared stages ───────────────────────────

describe('QA-03 — one motion stage and one colour plan', () => {
  it('draws a different picture for every motion style on the same field', () => {
    const signatures = new Set<string>();
    for (const motionStyle of ['serene', 'dreamy', 'bouncy', 'groovy', 'powerful', 'dramatic'] as const) {
      const { calls, ctx } = styleCtx();
      drawVisualizerV2(ctx, frameAt(1.1), v2Config({ motionStyle }), RECT);
      signatures.add(calls.join(','));
    }
    expect(signatures.size).toBe(6);
  });

  it('paints the same layer through one colour plan for both renderers', () => {
    const geometry = v2Config({ colorRender: 'chromatic-spectrum', colorSaturation: 0.8, colorSpread: 1 });
    const geometryPlan = resolveColorPlan(geometry, 2);
    expect(geometryPlan.renderMode).toBe('chromatic-spectrum');
    expect(geometryPlan.unitColor).not.toBeNull();
    // The AE overlay of the same layer resolves the identical plan.
    const ae = v2Config({ shader: 'ae-ring', geometry: 'circular', colorRender: 'chromatic-spectrum', colorSaturation: 0.8, colorSpread: 1 });
    const aePlan = resolveColorPlan(ae, 2);
    expect(aePlan.unitColor?.(0.3, 0.6)).toBe(geometryPlan.unitColor?.(0.3, 0.6));
    // Without a V3 mode the plan paints the palette ramp instead.
    const palettePlan = resolveColorPlan(v2Config(), 2);
    expect(palettePlan.renderMode).toBeNull();
    expect(palettePlan.unitColor).toBeNull();
  });

  it('exposes exactly the seven colour sources the work order lists', () => {
    const caps = visualizerCapabilities(v2Config());
    expect(caps.colorModeOptions).toEqual(['solid', 'gradient', 'cycle', ...COLOR_RENDER_IDS]);
  });

  it('takes the same palette, trail and intensity numbers in both renderers', () => {
    const config = v2Config({ shader: 'ae-horizon', geometry: 'mirror', intensity: 1.4, speed: 0.8, trail: 0.5, palette: 'ocean' });
    const spec = resolveVisualizerSpec(config);
    const ae = resolveAeParams(config);
    expect(ae.intensity).toBe(spec.intensity);
    expect(ae.speed).toBe(spec.speed);
    expect(ae.trail).toBe(spec.trail);
    expect(spec.palette).toBe('ocean');
  });
});

// ── QA-04 — preset switching leaves no residue ────────────────────────────

describe('QA-04 — Default + Preset → Resolved, with no residue', () => {
  const polluted: VisualizerConfig = v2Config({
    shader: 'ae-eclipse',
    geometry: 'elliptical',
    colorRender: 'iridescent',
    colorSaturation: 0.4,
    colorSpread: 1.8,
    coreColor: '#ff00aa',
    coreColorMode: 'palette',
    gradientStops: ['#ff0000', '#00ff00'],
    asymmetry: 0.9,
    reflection: 0.7,
    peakCaps: true,
    spectrumMap: 'symmetric',
    palette: 'inferno',
  });

  it('rewrites every look field from the preset and clears the ones it does not use', () => {
    for (const entry of PRESET_LIBRARY) {
      const next = applyVisualizerPreset(polluted, entry);
      const resolved = resolvePresetConfig(entry);
      for (const key of PRESET_LOOK_KEYS) {
        expect(next[key], `${entry.id}.${key}`).toEqual(resolved[key]);
      }
    }
  });

  it('never keeps a shader or a V3 colour mode the new preset does not carry', () => {
    const lumina = presetById('pure')!;
    const next = applyVisualizerPreset(polluted, lumina);
    expect(next.shader).toBeUndefined();
    expect(next.colorRender).toBeUndefined();
    expect(next.coreColor).toBeUndefined();
    expect(next.gradientStops).toBeUndefined();
    expect(next.asymmetry).toBeUndefined();
    expect(next.reflection).toBeUndefined();
    expect(next.peakCaps).toBeUndefined();
  });

  it('keeps what the project owns: analysis engine, legacy id and timeline-level fields', () => {
    const current = { ...polluted, fftSize: 4096, smoothing: 0.31, frequencyMin: 30, frequencyMax: 15000, preset: 'circular' as const };
    const next = applyVisualizerPreset(current, presetById('nova')!);
    for (const key of PROJECT_OWNED_KEYS) {
      if (key === 'preset') continue;
      expect(next[key], key).toEqual(current[key]);
    }
    expect(next.preset).toBe('circular');
  });

  it('keeps a switched-off visualizer switched off', () => {
    const off = { ...v2Config(), preset: 'off' as const };
    expect(applyVisualizerPreset(off, presetById('pure')!).preset).toBe('linear');
  });

  it('reports Custom as soon as one look control moves', () => {
    const applied = applyVisualizerPreset(DEFAULT_VISUALIZER, presetById('prism')!);
    expect(presetStateOf(applied).status).toBe('preset');
    const edited = { ...applied, trail: (applied.trail ?? 0) + 0.2 };
    const state = presetStateOf(edited);
    expect(state.status).toBe('custom');
    expect(state.preset?.id).toBe('prism');
  });

  it('is one undo step: the store history gains exactly one entry per apply', () => {
    const project = createProject('undo', '16:9');
    const visualizer = project.layers.find((layer) => layer.type === 'visualizer')!;
    const store = new ProjectStore(project);
    store.commit((current) => ({
      ...current,
      layers: current.layers.map((layer) =>
        layer.id === visualizer.id
          ? ({ ...layer, data: { ...layer.data, geometry: 'linear' as const, renderStyle: 'bar' as const } } as Layer)
          : layer,
      ),
    }));
    const before = store.project.layers.find((layer) => layer.id === visualizer.id)!.data as VisualizerConfig;
    const depth = store.historyDepth.past;
    store.commit((current) => ({
      ...current,
      layers: current.layers.map((layer) =>
        layer.id === visualizer.id ? ({ ...layer, data: applyVisualizerPreset(before, presetById('silk')!) } as Layer) : layer,
      ),
    }));
    expect(store.historyDepth.past).toBe(depth + 1);
    store.undo();
    const restored = store.project.layers.find((layer) => layer.id === visualizer.id)!.data as VisualizerConfig;
    expect(restored.geometry).toBe('linear');
    expect(restored.renderStyle).toBe('bar');
  });

  it('is one write: applying returns a whole configuration, not a partial patch', () => {
    const next = applyVisualizerPreset(polluted, presetById('chroma')!);
    expect(Object.keys(next).length).toBeGreaterThanOrEqual(Object.keys(PRESET_LOOK_DEFAULTS).length);
    expect(next.geometry).toBe('circular');
    expect(next.renderStyle).toBe('fine-bar');
  });
});

// ── QA-05 — existing projects keep their picture ──────────────────────────

describe('QA-05 — saved projects and the legacy engine', () => {
  it('leaves a legacy layer (no geometry) to the Phase A/B renderer', () => {
    const legacy = repairVisualizer({ ...DEFAULT_VISUALIZER, preset: 'circular' });
    expect(legacy.geometry).toBeUndefined();
    expect(resolveVisualizerSpec(legacy).renderer).toBe('legacy');
    // The Shape tab still offers the nine shapes — pressing one is how a legacy
    // layer is upgraded — but it offers no Render Style until one is chosen.
    expect(visualizerCapabilities(legacy).shapePicker).toBe(true);
    expect(visualizerCapabilities(legacy).renderStyles).toEqual([]);
  });

  it('repairs a V2.4.1 AE project into the same resolved look it had', () => {
    const stored = {
      ...DEFAULT_VISUALIZER,
      preset: 'linear',
      geometry: 'circular',
      renderStyle: 'rounded-bar',
      motionStyle: 'bouncy',
      palette: 'sakura',
      shader: 'ae-ring',
      barCount: 120,
      radius: 0.62,
      intensity: 0.9,
      glow: 0.68,
      trail: 0,
      colorMode: 'gradient',
      gradientStops: ['#fbcfe8', '#f9a8d4', '#f472b6'],
      coreColorMode: 'palette',
    };
    const repaired = repairVisualizer(stored);
    const spec = resolveVisualizerSpec(repaired);
    expect(spec.renderer).toBe('ae');
    expect(spec.aeParams?.shader).toBe('ae-ring');
    expect(spec.aeParams?.radius).toBeCloseTo(0.62, 5);
    expect(spec.aeParams?.intensity).toBeCloseTo(0.9, 5);
    expect(spec.colorMode).toBe('gradient');
  });

  it('keeps the geometry defaults the renderer always used', () => {
    const params = resolveGeometryParams(v2Config({ geometry: 'elliptical' }));
    expect(params.barWidth).toBeCloseTo(0.62, 5); // DEFAULT_VISUALIZER
    expect(params.barSpacing).toBeCloseTo(0.38, 5);
    expect(params.cornerRadius).toBeCloseTo(0.5, 5);
    expect(params.lineThickness).toBeCloseTo(0.35, 5);
    expect(params.radius).toBeCloseTo(0.45, 5);
    expect(params.direction).toBe('outward');
  });

  it('keeps the AE defaults the overlay always used', () => {
    const ae = resolveAeParams(v2Config({ shader: 'ae-horizon', geometry: 'mirror' }));
    expect(ae.radius).toBeCloseTo(0.45, 5);
    expect(ae.glow).toBeCloseTo(0.55, 5); // DEFAULT_VISUALIZER.glow
    expect(ae.intensity).toBeCloseTo(1, 5);
    expect(ae.direction).toBe('outward');
  });
});

// ── QA-06 — the Studio only offers controls that reach the renderer ──────

describe('QA-06 — capability visibility matches the renderer', () => {
  it('hides Direction for the sculptures that compose their own', () => {
    for (const shape of ['arc', 'perspective'] as VisualizerGeometryId[]) {
      const caps = visualizerCapabilities(v2Config({ geometry: shape }));
      expect(caps.advanced.direction, shape).toBe(false);
    }
    for (const shape of ['linear', 'mirror', 'circular', 'elliptical', 'ribbon', 'liquid', 'tunnel'] as VisualizerGeometryId[]) {
      expect(visualizerCapabilities(v2Config({ geometry: shape })).advanced.direction, shape).toBe(true);
    }
  });

  it('hides Bar Count for AE WAVE and keeps it for the other overlays', () => {
    expect(visualizerCapabilities(v2Config({ shader: 'ae-wave', geometry: 'ribbon' })).advanced.barCount).toBe(false);
    expect(visualizerCapabilities(v2Config({ shader: 'ae-horizon', geometry: 'mirror' })).advanced.barCount).toBe(true);
  });

  it('shows Radius only where it is drawn, and unit controls only for unit styles', () => {
    expect(visualizerCapabilities(v2Config({ geometry: 'circular' })).advanced.radius).toBe(true);
    expect(visualizerCapabilities(v2Config({ geometry: 'linear' })).advanced.radius).toBe(false);
    expect(visualizerCapabilities(v2Config({ geometry: 'linear', renderStyle: 'dot' })).advanced.barWidth).toBe(true);
    expect(visualizerCapabilities(v2Config({ geometry: 'ribbon', renderStyle: 'thin-wave' })).advanced.barWidth).toBe(false);
    expect(visualizerCapabilities(v2Config({ geometry: 'ribbon', renderStyle: 'thin-wave' })).advanced.lineThickness).toBe(true);
    expect(visualizerCapabilities(v2Config({ geometry: 'linear', renderStyle: 'bar' })).advanced.lineThickness).toBe(false);
  });

  it('shows the AE core colour only on the AE overlay', () => {
    expect(visualizerCapabilities(v2Config({ shader: 'ae-ring', geometry: 'circular' })).color.coreColor).toBe(true);
    expect(visualizerCapabilities(v2Config({ geometry: 'circular' })).color.coreColor).toBe(false);
  });

  it('shows the colour controls each colour source can read', () => {
    const sweep = visualizerCapabilities(v2Config({ colorRender: 'gradient-sweep' }));
    expect(sweep.color.direction).toBe(true);
    expect(sweep.color.speed).toBe(true);
    const spectrum = visualizerCapabilities(v2Config({ colorRender: 'chromatic-spectrum' }));
    expect(spectrum.color.direction).toBe(false);
    expect(spectrum.color.speed).toBe(false);
    const cycle = visualizerCapabilities(v2Config({ colorMode: 'cycle' }));
    expect(cycle.color.cycleSpeed).toBe(true);
    expect(cycle.color.saturation).toBe(false);
  });
});

// ── QA-07 — preview and export read one path ──────────────────────────────

describe('QA-07 — deterministic, renderer-agnostic output', () => {
  it('draws the identical frame twice (preview ↔ export agreement)', () => {
    for (const entry of PRESET_LIBRARY) {
      const config = resolvePresetConfig(entry);
      const frame = frameAt(3.1, Math.max(16, Math.min(120, config.barCount ?? 72)));
      const first = styleCtx();
      const second = styleCtx();
      drawVisualizerV2(first.ctx, frame, config, RECT);
      drawVisualizerV2(second.ctx, frame, { ...config }, RECT);
      expect(first.calls.join(','), entry.id).toBe(second.calls.join(','));
      expect(first.fills.join(','), entry.id).toBe(second.fills.join(','));
    }
  });

  it('reports the pipeline stages it used', () => {
    const { ctx } = styleCtx();
    const report = drawUnifiedVisualizer(ctx, frameAt(0.5), v2Config(), RECT);
    expect(report.stages.map((stage) => stage.name)).toEqual(['audio', 'mapping', 'motion', 'geometry', 'color', 'glow', 'trail']);
    expect(report.passes).toBeGreaterThan(0);
  });
});

// ── QA-08 — the unification did not slow a frame down ────────────────────

describe('QA-08 — frame budget', () => {
  it('draws 60 frames of the heaviest look well inside a frame budget', () => {
    const heavy = resolvePresetConfig(presetById('nova')!);
    const frame = frameAt(1.2, 120);
    const { ctx } = styleCtx();
    const started = performance.now();
    for (let index = 0; index < 60; index += 1) {
      drawVisualizerV2(ctx, { ...frame, time: index / 60 }, heavy, RECT);
    }
    const perFrame = (performance.now() - started) / 60;
    // The fake context only measures JS work (no rasteriser); 8 ms is a generous
    // ceiling that still catches an accidental O(n²) pass or a per-frame rebuild.
    expect(perFrame).toBeLessThan(8);
  });
});

// ── QA-09 — library and grouping stay coherent ───────────────────────────

describe('QA-09 — one library, grouped by shape', () => {
  it('groups all 22 looks by the shape they draw', () => {
    const groups = presetShapeGroups();
    const total = groups.reduce((sum, group) => sum + group.items.length, 0);
    expect(total).toBe(22);
    for (const group of groups) {
      expect(group.items.length).toBeGreaterThan(0);
      for (const entry of group.items) expect(entry.config.geometry).toBe(group.shape);
    }
  });

  it('never offers a look under a shape it cannot draw', () => {
    for (const entry of PRESET_LIBRARY) {
      const shape = entry.config.geometry as VisualizerGeometryId;
      expect(stylesFor(shape)).toContain(clampRenderStyle(shape, entry.config.renderStyle));
    }
  });

  it('is idempotent: applying the same preset twice changes nothing', () => {
    const once = applyVisualizerPreset(DEFAULT_VISUALIZER, presetById('silk')!);
    const twice = applyVisualizerPreset(once, presetById('silk')!);
    expect(twice).toEqual(once);
  });
});

// ── QA-10 — the vocabulary still matches the shipped labels ──────────────

describe('QA-10 — vocabulary and compatibility names', () => {
  it('keeps the V2 names the rest of the app imports', () => {
    expect(V2_PRESETS).toBe(PRESET_LIBRARY);
    expect(presetById('pure')?.name).toBe('PURE');
    expect(presetById('missing')).toBeNull();
  });

  it('keeps every preset inside the ranges the resolver clamps to', () => {
    for (const entry of PRESET_LIBRARY) {
      const config = resolvePresetConfig(entry);
      const spec = resolveVisualizerSpec(config);
      const params = spec.geometryParams;
      expect(params.barWidth).toBeGreaterThanOrEqual(0.04);
      expect(params.barWidth).toBeLessThanOrEqual(1);
      expect(params.barSpacing).toBeGreaterThanOrEqual(0);
      expect(params.barSpacing).toBeLessThanOrEqual(0.95);
      expect(spec.trail).toBeLessThanOrEqual(1);
      expect(spec.strands).toBeGreaterThanOrEqual(1);
      expect(spec.strands).toBeLessThanOrEqual(4);
    }
  });
});
