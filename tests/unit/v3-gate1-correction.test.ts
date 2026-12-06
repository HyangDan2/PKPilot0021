/**
 * LJÓMA V3 — Gate 1 Final Correction (FIX-01 … FIX-07 contracts).
 *
 * Each block here fails on the pre-correction code and passes on the corrected
 * one, so the fixes cannot quietly regress:
 *
 *   FIX-01  a VFX layer is composited once with its own blend + opacity
 *   FIX-02  circular colour fields close their seam for every spread
 *   FIX-03  ping-pong travel is continuous (no phase jump at the turn)
 *   FIX-04  the AE renderer shares the V3 colour contract (per-unit, core
 *           priority, Glow 0, all six presets)
 *   FIX-05  Stardust moves at a resolution-independent, speed-proportional rate
 *   FIX-06  Audio Reactivity 0 = the music changes no colour
 */

import { describe, expect, it, vi } from 'vitest';
import { compOf, createVfxLayer, DEFAULT_VISUALIZER } from '../../src/core/scene/defaults';
import type { Layer, VisualizerConfig, VfxLayer } from '../../src/core/scene/types';
import type { VisualizerFrame } from '../../src/core/visualizer/frame';
import { drawVisualizerV2 } from '../../src/core/visualizer/v2/draw';
import { aeCoreColorAt, aeUnitColorAt, aeUnitCount, aeUnitValues, isAeRing, isSupportedShader } from '../../src/core/visualizer/v2/shader';
import { cuttingEdgePresets } from '../../src/core/visualizer/v2/types';
import {
  COLOR_RENDER_IDS,
  colorRenderAt,
  hexToHsl,
  unitColorizer,
  type VisualizerColorRenderMode,
} from '../../src/core/visualizer/v3/colorRender';
import { renderScene, setLayerBufferFactory, type LayerBufferLike } from '../../src/core/render/scene';
import { makeVfxData, VFX_KIND_IDS } from '../../src/core/vfx/types';
import { stardustEdgeFade, stardustParticles } from '../../src/core/vfx/render';

// ── helpers ────────────────────────────────────────────────────────────────

const COMP = compOf('16:9');
const RECT = { x: -480, y: -190, w: 960, h: 380 };

function v3Config(patch: Partial<VisualizerConfig> = {}): VisualizerConfig {
  return {
    ...DEFAULT_VISUALIZER,
    preset: 'linear',
    geometry: 'circular',
    renderStyle: 'bar',
    motionStyle: 'serene',
    palette: 'aurora',
    colorMode: 'gradient',
    sensitivity: 0.8,
    ...patch,
  };
}

/** Minimal shortest-path hue distance in degrees. */
function hueDelta(a: string, b: string): number {
  const d = Math.abs(hexToHsl(a).h - hexToHsl(b).h);
  return d > 180 ? 360 - d : d;
}

interface Mock {
  ctx: CanvasRenderingContext2D;
  calls: string[];
  /** (stroke|fill)Style values, in the order they were assigned. */
  colors: string[];
  /** composite operations observed at each drawImage call. */
  composites: Array<{ op: string; alpha: number }>;
  opsSeen: string[];
}

function mockCtx(options: { drawImageAs?: string } = {}): Mock {
  const calls: string[] = [];
  const colors: string[] = [];
  const composites: Array<{ op: string; alpha: number }> = [];
  const opsSeen: string[] = [];
  const gradient = { addColorStop: vi.fn() };
  const state = { fillStyle: '', strokeStyle: '', op: 'source-over' };
  const record = (name: string) => () => {
    calls.push(name);
  };
  const stack: Array<{ alpha: number; op: string }> = [];
  const ctx: Record<string, unknown> = {
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    shadowColor: '',
    shadowBlur: 0,
    clearRect: record('clearRect'),
    save: () => {
      calls.push('save');
      stack.push({ alpha: Number(ctx.globalAlpha), op: String(ctx.globalCompositeOperation) });
    },
    restore: () => {
      calls.push('restore');
      const previous = stack.pop();
      if (previous) {
        ctx.globalAlpha = previous.alpha;
        ctx.globalCompositeOperation = previous.op;
      }
    },
    translate: record('translate'),
    rotate: record('rotate'),
    scale: record('scale'),
    setTransform: record('setTransform'),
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
    drawImage: () => {
      calls.push(`${String(options.drawImageAs ?? 'drawImage')}`);
      composites.push({ op: String(ctx.globalCompositeOperation), alpha: Number(ctx.globalAlpha) });
    },
  };
  Object.defineProperty(ctx, 'globalCompositeOperation', {
    get: () => state.op,
    set: (value: string) => {
      state.op = value;
      opsSeen.push(value);
    },
  });
  Object.defineProperty(ctx, 'fillStyle', {
    get: () => state.fillStyle,
    set: (value: string) => {
      state.fillStyle = value;
      if (value) colors.push(String(value));
    },
  });
  Object.defineProperty(ctx, 'strokeStyle', {
    get: () => state.strokeStyle,
    set: (value: string) => {
      state.strokeStyle = value;
      if (value) colors.push(String(value));
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls, colors, composites, opsSeen };
}

/** Install a mock offscreen canvas factory and always uninstall it afterwards. */
function withBufferFactory(run: (mocks: { buffers: Mock[] }) => void, size = { w: 0, h: 0 }): void {
  const buffers: Mock[] = [];
  setLayerBufferFactory((width, height) => {
    const mock = mockCtx({ drawImageAs: `buffer:${width}x${height}` });
    buffers.push(mock);
    const canvas: LayerBufferLike = {
      width: width || size.w,
      height: height || size.h,
      getContext: () => mock.ctx,
      // A real canvas exposes live width/height; the factory result is read back.
    } as LayerBufferLike;
    return canvas;
  });
  try {
    run({ buffers });
  } finally {
    setLayerBufferFactory(null);
  }
}

function vfxLayerOf(kind: 'stardust' | 'lens-flare' | 'aurora-mist', patch: Partial<VfxLayer> = {}): VfxLayer {
  return { ...createVfxLayer(kind, COMP), ...patch } as VfxLayer;
}

function sceneRender(layers: Layer[], time = 2): Mock {
  const surface = mockCtx();
  renderScene(surface.ctx, {
    layers,
    comp: COMP,
    time,
    visualizer: null,
    lyrics: null,
    tokens: {},
    artwork: null,
    background: null,
    duration: 30,
    analysis: { time, rms: 0.3, energy: 0.4, bass: 0.6, mid: 0.3, treble: 0.2, bassPulse: 0.5, beat: 0, bands: [], progress: 0.1 } as never,
  });
  return surface;
}

function frameWith(bars: Float32Array, time = 3.4): VisualizerFrame {
  return { bars, wave: new Float32Array(64).fill(0.2), level: 0.7, bass: 0.6, mid: 0.5, treble: 0.3, peak: 1, progress: 0.2, time };
}

function bassHeavy(count = 116, tilt = 3): Float32Array {
  const values = new Float32Array(count);
  for (let i = 0; i < count; i += 1) values[i] = Math.max(0, Math.min(1, Math.pow(1 - i / count, tilt) * 0.95));
  return values;
}

// ── FIX-01 — VFX blend mode & opacity ─────────────────────────────────────

describe('FIX-01 — a VFX layer carries its own blend and opacity', () => {
  it('composites the finished effect once, with the layer blend and opacity', () => {
    withBufferFactory(({ buffers }) => {
      const layer = vfxLayerOf('aurora-mist', { blend: 'screen', transform: { ...createVfxLayer('aurora-mist', COMP).transform, opacity: 0.4 } });
      const scene = sceneRender([layer]);
      expect(buffers).toHaveLength(1);
      // The effect draws into its own buffer with its internal additive style…
      expect(buffers[0].opsSeen).toContain('lighter');
      // …and the scene receives exactly one composite, at the layer's own blend
      // and opacity, instead of every internal stroke landing on the scene.
      const composites = scene.composites.filter((entry) => entry.op !== undefined);
      expect(composites).toHaveLength(1);
      expect(composites[0].op).toBe('screen');
      expect(composites[0].alpha).toBeCloseTo(0.4, 5);
    });
  });

  it('lets three stacked effects keep three different blends', () => {
    withBufferFactory(() => {
      const layers = [
        vfxLayerOf('stardust', { blend: 'lighter', z: 20 }),
        vfxLayerOf('lens-flare', { blend: 'normal', z: 22 }),
        vfxLayerOf('aurora-mist', { blend: 'screen', z: 4 }),
      ];
      const scene = sceneRender(layers);
      // Screen (mist, z 4) and Normal (flare, z 22) are composited as pictures;
      // Add (dust, z 20) draws straight onto the scene additively — the same
      // result as compositing, without a buffer pass.
      expect(scene.composites.map((entry) => entry.op)).toEqual(['screen', 'source-over']);
      expect(scene.opsSeen).toContain('lighter');
    });
  });

  it('changes the pixels when the blend changes (Normal ≠ Add ≠ Screen)', () => {
    withBufferFactory(() => {
      const applied = (blend: Layer['blend']) => {
        const layer = vfxLayerOf('stardust', { blend, z: 20 });
        const scene = sceneRender([layer]);
        return scene.composites.length ? scene.composites[0].op : scene.opsSeen.filter((op) => op !== 'source-over')[0];
      };
      expect(applied('normal')).toBe('source-over');
      expect(applied('lighter')).toBe('lighter');
      expect(applied('screen')).toBe('screen');
    });
  });

  it('reuses one buffer instead of allocating a canvas per frame', () => {
    withBufferFactory(({ buffers }) => {
      const layers = [vfxLayerOf('stardust', { blend: 'screen', z: 20 })];
      const surface = mockCtx();
      for (const time of [1, 2, 3]) {
        renderScene(surface.ctx, {
          layers,
          comp: COMP,
          time,
          visualizer: null,
          lyrics: null,
          tokens: {},
          artwork: null,
          background: null,
          duration: 30,
        });
      }
      expect(buffers).toHaveLength(1);
    });
  });

  it('keeps the scene alpha untouched after the composite', () => {
    withBufferFactory(() => {
      const layer = vfxLayerOf('stardust', { transform: { ...createVfxLayer('stardust', COMP).transform, opacity: 0.3 } });
      const scene = mockCtx();
      renderScene(scene.ctx, {
        layers: [layer],
        comp: COMP,
        time: 1,
        visualizer: null,
        lyrics: null,
        tokens: {},
        artwork: null,
        background: null,
        duration: 30,
      });
      expect(scene.ctx.globalAlpha).toBe(1);
    });
  });
});

// ── FIX-02 — circular colour continuity ───────────────────────────────────

describe('FIX-02 — a ring’s colour field closes its seam', () => {
  const UNITS = 96;
  const energy = 0.6;
  const spreads = [0, 0.08, 0.35, 0.5, 0.9, 1, 1.1, 1.37, 1.5, 1.8, 2];

  for (const mode of COLOR_RENDER_IDS) {
    for (const spread of spreads) {
      it(`${mode} · spread ${spread}: the last unit is as close to the first as any neighbours`, () => {
        const config = v3Config({ colorRender: mode, colorSpread: spread, colorSpeed: 0.5 });
        const colours = Array.from({ length: UNITS }, (_, i) => colorRenderAt(config, i / UNITS, energy, 1.7, true)!);
        // The seam is the step from the last *rendered* unit to the first one —
        // not the difference between the u=0 and u=1 ends of a mathematical
        // parameter, which a fractional spread would always break.
        const seam = hueDelta(colours[UNITS - 1], colours[0]);
        let worstNeighbour = 0;
        for (let i = 1; i < UNITS; i += 1) worstNeighbour = Math.max(worstNeighbour, hueDelta(colours[i - 1], colours[i]));
        expect(seam, `${mode} ${spread}: seam ${seam.toFixed(1)}° vs neighbours ${worstNeighbour.toFixed(1)}°`).toBeLessThanOrEqual(
          Math.max(worstNeighbour * 1.6, 3),
        );
      });
    }
  }

  it('keeps the plain ramp on an open shape (a row has two different ends)', () => {
    const config = v3Config({ colorRender: 'chromatic-spectrum', colorSpread: 0.9 });
    const start = hexToHsl(colorRenderAt(config, 0, 0.5, 1, false)!).h;
    // The last real unit of a 96-unit row, not the u=1 end of the parameter.
    const end = hexToHsl(colorRenderAt(config, 95 / 96, 0.5, 1, false)!).h;
    // 0.9 spread on a row runs 324° forward between its two ends — that is the
    // design of an open shape, and the ring version must close that gap.
    const forward = ((end - start) % 360 + 360) % 360;
    expect(forward).toBeGreaterThan(318);
    expect(colorRenderAt(config, 0, 0.5, 1, true)).toBe(colorRenderAt(config, 1, 0.5, 1, true));
  });

  it('wraps the drawing code’s colour function for every closed geometry', () => {
    for (const geometry of ['circular', 'elliptical', 'liquid', 'tunnel'] as const) {
      const config = v3Config({ geometry, colorRender: 'chromatic-spectrum', colorSpread: 1.1, barCount: 64 });
      const surface = mockCtx();
      drawVisualizerV2(surface.ctx, frameWith(bassHeavy(64)), config, RECT);
      const colorAt = unitColorizer(config, 1.5, true)!;
      expect(colorAt(63 / 64, 0.5)).toBe(colorRenderAt(config, 63 / 64, 0.5, 1.5, true));
      expect(hueDelta(colorAt(63 / 64, 0.5), colorAt(0, 0.5))).toBeLessThan(30);
    }
  });
});

// ── FIX-03 — Gradient Sweep motion ────────────────────────────────────────

describe('FIX-03 — the sweep turns around without a phase jump', () => {
  const config = (patch: Partial<VisualizerConfig> = {}) =>
    v3Config({ colorRender: 'gradient-sweep', colorSpread: 1.2, colorSpeed: 1, colorDirection: 'pingpong', ...patch });

  it('is frame-to-frame continuous in every direction', () => {
    for (const direction of ['forward', 'reverse', 'pingpong'] as const) {
      const cfg = config({ colorDirection: direction });
      let worst = 0;
      let previous = colorRenderAt(cfg, 0.3, 0.5, 0)!;
      for (let frame = 1; frame <= 360; frame += 1) {
        const current = colorRenderAt(cfg, 0.3, 0.5, frame / 30)!;
        worst = Math.max(worst, hueDelta(previous, current));
        previous = current;
      }
      expect(worst, `${direction}: ${worst.toFixed(2)}° per frame`).toBeLessThan(8);
    }
  });

  it('spends no more than a step at the turn, where the old sign flip jumped', () => {
    const cfg = config();
    // The turn of the triangle is at t = 4 / speed = 4 s; sample across it.
    const before = colorRenderAt(cfg, 0.3, 0.5, 4 - 1 / 30)!;
    const at = colorRenderAt(cfg, 0.3, 0.5, 4)!;
    const after = colorRenderAt(cfg, 0.3, 0.5, 4 + 1 / 30)!;
    expect(hueDelta(before, at)).toBeLessThan(8);
    expect(hueDelta(at, after)).toBeLessThan(8);
  });

  it('reverse is forward played backwards, and ping-pong returns to its start', () => {
    const forward = config({ colorDirection: 'forward' });
    const reverse = config({ colorDirection: 'reverse' });
    for (const time of [0.4, 1.3, 2.7]) {
      expect(colorRenderAt(reverse, 0.42, 0.5, time)).toBe(colorRenderAt(forward, 0.42, 0.5, -time));
    }
    const pingpong = config();
    expect(colorRenderAt(pingpong, 0.42, 0.5, 0)).toBe(colorRenderAt(pingpong, 0.42, 0.5, 4));
  });

  it('freezes at Speed 0 and is deterministic after a seek', () => {
    const frozen = config({ colorSpeed: 0 });
    expect(colorRenderAt(frozen, 0.31, 0.5, 0)).toBe(colorRenderAt(frozen, 0.31, 0.5, 97));
    const moving = config();
    const a = colorRenderAt(moving, 0.31, 0.5, 12.34);
    expect(colorRenderAt(moving, 0.31, 0.5, 12.34)).toBe(a);
    expect(colorRenderAt(moving, 0.31, 0.5, 5)).not.toBe(a);
  });

  it('lets Speed scale the travel', () => {
    const slow = config({ colorSpeed: 0.25 });
    const fast = config({ colorSpeed: 1 });
    // After one second the fast band has travelled four times as far.
    expect(colorRenderAt(fast, 0.5, 0.5, 1)).toBe(colorRenderAt(slow, 0.5, 0.5, 4));
  });
});

// ── FIX-04 — AE colour contract ───────────────────────────────────────────

describe('FIX-04 — the AE overlays share the V3 colour contract', () => {
  const aePreset = (id: string, patch: Partial<VisualizerConfig> = {}) =>
    ({ ...DEFAULT_VISUALIZER, smoothing: 0, ...cuttingEdgePresets().find((p) => p.id === id)!.config, ...patch }) as VisualizerConfig;

  it('paints the core per unit instead of in twelve steps', () => {
    const config = aePreset('ae-ring', { colorRender: 'chromatic-spectrum', colorSpread: 1, colorSaturation: 0.9 });
    const surface = mockCtx();
    drawVisualizerV2(surface.ctx, frameWith(bassHeavy(120)), config, RECT);
    const distinct = new Set(surface.colors.filter((value) => value.startsWith('rgba(')));
    expect(distinct.size).toBeGreaterThan(40);
  });

  it('keeps Energy Chromatic’s per-unit reaction on the AE core', () => {
    const config = aePreset('ae-horizon', { colorRender: 'energy-chromatic', colorAudioReactivity: 1, barCount: 116 });
    // A field with loud units next to quiet ones: a bucketed mean would flatten it.
    const field = new Float32Array(116);
    for (let i = 0; i < field.length; i += 1) field[i] = i % 2 === 0 ? 0.95 : 0.08;
    const values = aeUnitValues('ae-horizon', config, field, 116);
    const loud = aeCoreColorAt(config, 0.5, values[10], 1.2);
    const quiet = aeCoreColorAt(config, 0.5, values[11], 1.2);
    expect(loud).not.toBe(quiet);
    expect(hexToHsl(loud).l).toBeGreaterThan(hexToHsl(quiet).l + 0.1);
  });

  it('gives the core one stated priority: picked colour → V3 mode → white → palette', () => {
    const base = aePreset('ae-horizon');
    const withMode = { ...base, colorRender: 'chromatic-spectrum' as const };
    // 1. a picked core colour always wins (this is how White Hot Core survives)
    expect(aeCoreColorAt({ ...withMode, coreColor: '#ffffff' }, 0.4, 0.6, 1)).toBe('#ffffff');
    expect(aeCoreColorAt({ ...withMode, coreColor: '#ff00aa' }, 0.4, 0.6, 1)).toBe('#ff00aa');
    // 2. a V3 mode then takes the core, so colour survives Glow 0
    expect(aeCoreColorAt(withMode, 0.4, 0.6, 1)).toBe(colorRenderAt(withMode, 0.4, 0.6, 1));
    // 3. otherwise the pre-V3 default: a white centre, or the palette ramp
    expect(aeCoreColorAt({ ...base, coreColorMode: 'white', coreColor: undefined }, 0.4, 0.6, 1)).toBe('#FFFFFF');
    expect(aeCoreColorAt({ ...base, coreColorMode: 'palette', coreColor: undefined }, 0.4, 0.6, 1)).not.toBe('#FFFFFF');
  });

  it('keeps colour on screen at Glow 0', () => {
    const config = aePreset('ae-horizon', { colorRender: 'gradient-sweep', glow: 0 });
    const surface = mockCtx();
    drawVisualizerV2(surface.ctx, frameWith(bassHeavy(116)), config, RECT);
    const core = surface.colors.filter((value) => value.startsWith('rgba('));
    expect(core.length).toBeGreaterThan(20);
    expect(new Set(core).size).toBeGreaterThan(10);
  });

  it('draws all six AE presets with all four colour modes', () => {
    for (const preset of cuttingEdgePresets()) {
      expect(isSupportedShader(preset.config.shader)).toBe(true);
      for (const mode of COLOR_RENDER_IDS) {
        const config = { ...DEFAULT_VISUALIZER, smoothing: 0, ...preset.config, colorRender: mode } as VisualizerConfig;
        const surface = mockCtx();
        drawVisualizerV2(surface.ctx, frameWith(bassHeavy(100)), config, RECT);
        expect(surface.calls.filter((call) => call === 'stroke').length, `${preset.id} · ${mode}`).toBeGreaterThan(0);
        // Every one of them shows the mode on the core, not the old white line.
        expect(aeCoreColorAt(config, 0.5, 0.6, 1)).toBe(colorRenderAt(config, 0.5, 0.6, 1));
      }
    }
  });

  it('lets the AE WAVE read the V3 field instead of a private palette', () => {
    const config = aePreset('ae-wave', { colorRender: 'chromatic-spectrum', colorSpread: 1, colorSaturation: 0.9 });
    const surface = mockCtx();
    drawVisualizerV2(surface.ctx, frameWith(bassHeavy(120)), config, RECT);
    const core = surface.colors.filter((value) => value.startsWith('rgba('));
    expect(new Set(core).size).toBeGreaterThan(24);
  });

  it('gives the ring overlays a wrapping colour field', () => {
    expect(isAeRing('ae-ring')).toBe(true);
    expect(isAeRing('ae-horizon')).toBe(false);
    const config = aePreset('ae-ring', { colorRender: 'chromatic-spectrum', colorSpread: 1.1 });
    const count = aeUnitCount('ae-ring', config);
    // Last unit and first unit: the same kind of step as any other neighbours.
    const last = aeUnitColorAt(config, (count - 1) / count, 0.5, 2, true);
    const first = aeUnitColorAt(config, 0, 0.5, 2, true);
    expect(hueDelta(last, first)).toBeLessThan(30);
  });
});

// ── FIX-05 — Stardust motion ──────────────────────────────────────────────

describe('FIX-05 — Stardust travels at a real, resolution-independent speed', () => {
  const big = { w: 1920, h: 1080 };
  const small = { w: 960, h: 540 };

  it('moves the same fraction of the box at any resolution', () => {
    const data = makeVfxData('stardust', { speed: 1, direction: 0 });
    const a = stardustParticles(data, big, 2);
    const b = stardustParticles(data, small, 2);
    // A smaller box holds fewer grains (density is per unit area), but every
    // grain that exists in both is in the same place relative to its box.
    const shared = Math.min(a.length, b.length);
    expect(shared).toBeGreaterThan(40);
    for (let i = 0; i < shared; i += 1) {
      expect(a[i].x / big.w).toBeCloseTo(b[i].x / small.w, 6);
      expect(a[i].y / big.h).toBeCloseTo(b[i].y / small.h, 6);
    }
  });

  it('actually travels: Speed 1 covers a visible distance in a second', () => {
    const data = makeVfxData('stardust', { speed: 1, direction: 0 });
    const start = stardustParticles(data, big, 0);
    const later = stardustParticles(data, big, 1);
    // Grains are addressed by index; compare the unwrapped drift of the first
    // few (0.06 box widths per second at Speed 1).
    const moved = Math.abs(later[0].x - start[0].x) + Math.abs(later[0].y - start[0].y);
    expect(moved).toBeGreaterThan(big.w * 0.02);
    expect(moved).toBeLessThan(big.w * 0.12);
  });

  it('scales the distance with Speed and stops at Speed 0', () => {
    // Direction 90 (downwards) keeps the sway out of the measurement, and the
    // shortest way across the box handles a grain that wraps during the sample.
    const yAt = (speed: number, time: number) => stardustParticles(makeVfxData('stardust', { speed, direction: 90 }), big, time)[0].y;
    const delta = (a: number, b: number) => {
      let d = b - a;
      if (d > big.h / 2) d -= big.h;
      if (d < -big.h / 2) d += big.h;
      return d;
    };
    const slow = delta(yAt(0.5, 0), yAt(0.5, 0.25));
    const fast = delta(yAt(1.5, 0), yAt(1.5, 0.25));
    expect(fast).toBeCloseTo(slow * 3, 0);
    const frozen = stardustParticles(makeVfxData('stardust', { speed: 0, direction: 90 }), big, 0)[0];
    const still = stardustParticles(makeVfxData('stardust', { speed: 0, direction: 90 }), big, 40)[0];
    // Speed 0 freezes the motion; the sparkle twinkle is part of the look and
    // keeps breathing (the brief asks for it to stay).
    expect(still.x).toBeCloseTo(frozen.x, 6);
    expect(still.y).toBeCloseTo(frozen.y, 6);
  });

  it('follows Direction', () => {
    const drift = (direction: number) => {
      const data = makeVfxData('stardust', { speed: 1.5, direction });
      const a = stardustParticles(data, big, 0)[3];
      const b = stardustParticles(data, big, 0.4)[3];
      return { dx: b.x - a.x, dy: b.y - a.y };
    };
    const right = drift(0);
    expect(Math.abs(right.dx)).toBeGreaterThan(Math.abs(right.dy));
    const down = drift(90);
    expect(Math.abs(down.dy)).toBeGreaterThan(Math.abs(down.dx));
  });

  it('fades a grain at the box edge, so the wrap is a drift back in', () => {
    expect(stardustEdgeFade(0)).toBe(0);
    expect(stardustEdgeFade(1)).toBe(0);
    expect(stardustEdgeFade(0.5)).toBe(1);
    expect(stardustEdgeFade(0.02)).toBeLessThan(0.3);
  });

  it('stays deterministic and keeps its sparkle & audio reaction', () => {
    const data = makeVfxData('stardust', { audioReactive: true, sensitivity: 1 });
    expect(stardustParticles(data, big, 3.25)).toEqual(stardustParticles(data, big, 3.25));
    const loud = stardustParticles(data, big, 3.25, { bass: 1, mid: 0, treble: 0, level: 1 });
    const quiet = stardustParticles(data, big, 3.25, { bass: 0, mid: 0, treble: 0, level: 0 });
    const mean = (list: typeof loud) => list.reduce((sum, p) => sum + p.alpha, 0) / list.length;
    expect(mean(loud)).toBeGreaterThan(mean(quiet));
    expect(loud.some((p) => p.sparkle > 0)).toBe(true);
  });
});

// ── FIX-06 — Audio Reactivity contract ────────────────────────────────────

describe('FIX-06 — Audio Reactivity 0 means the music changes no colour', () => {
  for (const mode of COLOR_RENDER_IDS) {
    it(`${mode}: 0% is deaf to the FFT, 100% is not`, () => {
      const deaf = v3Config({ colorRender: mode, colorAudioReactivity: 0, colorSpeed: 0.6 });
      expect(colorRenderAt(deaf, 0.37, 0, 2.2)).toBe(colorRenderAt(deaf, 0.37, 1.3, 2.2));
      expect(colorRenderAt(deaf, 0.37, 0.2, 2.2)).toBe(colorRenderAt(deaf, 0.37, 1.1, 2.2));

      const full = v3Config({ colorRender: mode, colorAudioReactivity: 1, colorSpeed: 0.6 });
      expect(colorRenderAt(full, 0.37, 0.03, 2.2)).not.toBe(colorRenderAt(full, 0.37, 1.2, 2.2));
    });
  }

  it('keeps spatial and temporal colour independent of Reactivity', () => {
    const deaf = v3Config({ colorRender: 'chromatic-spectrum', colorAudioReactivity: 0, colorSpread: 1 });
    // Still a spatial field…
    expect(colorRenderAt(deaf, 0.1, 0.5, 1)).not.toBe(colorRenderAt(deaf, 0.6, 0.5, 1));
    const sweep = v3Config({ colorRender: 'gradient-sweep', colorAudioReactivity: 0, colorSpeed: 1 });
    // …and still a moving one.
    expect(colorRenderAt(sweep, 0.3, 0.5, 0)).not.toBe(colorRenderAt(sweep, 0.3, 0.5, 1.5));
    const iridescent = v3Config({ colorRender: 'iridescent', colorAudioReactivity: 0, colorSpeed: 0.6 });
    expect(colorRenderAt(iridescent, 0.3, 0.5, 0)).not.toBe(colorRenderAt(iridescent, 0.3, 0.5, 4));
  });

  it('interpolates: 50% sits between 0% and 100%', () => {
    const at = (reactivity: number) =>
      hexToHsl(colorRenderAt(v3Config({ colorRender: 'energy-chromatic', colorAudioReactivity: reactivity }), 0.5, 1.2, 1)!).l;
    expect(at(0.5)).toBeGreaterThan(at(0));
    expect(at(1)).toBeGreaterThan(at(0.5));
  });

  it('does not touch the motion settings themselves', () => {
    const config = v3Config({ colorRender: 'gradient-sweep', colorAudioReactivity: 0 });
    const colorAt = unitColorizer(config, 1)!;
    // A colour-only control: the frame the engine is handed is unchanged.
    const frame = frameWith(bassHeavy(64));
    const a = mockCtx();
    const b = mockCtx();
    drawVisualizerV2(a.ctx, frame, config, RECT);
    drawVisualizerV2(b.ctx, frame, { ...config, colorAudioReactivity: 1 }, RECT);
    expect(a.calls.filter((call) => call === 'moveTo').length).toBe(b.calls.filter((call) => call === 'moveTo').length);
    expect(colorAt(0.5, 0.9)).toBe(colorRenderAt(config, 0.5, 0.9, 1));
  });
});

// ── held-together invariants ──────────────────────────────────────────────

describe('V3 correction — no new engine, no changed defaults', () => {
  it('leaves the VFX family and the four colour modes as they are', () => {
    // Gate 1's three effects keep their ids (later phases may append more —
    // this correction must not rename or remove any of them).
    expect(VFX_KIND_IDS.slice(0, 3)).toEqual(['stardust', 'lens-flare', 'aurora-mist']);
    expect(COLOR_RENDER_IDS).toHaveLength(4);
  });

  it('draws a project without V3 exactly as before (no colour function)', () => {
    expect(unitColorizer(v3Config({ colorRender: undefined }), 1)).toBeNull();
    const surface = mockCtx();
    drawVisualizerV2(surface.ctx, frameWith(bassHeavy(48)), v3Config({ colorRender: undefined, barCount: 48 }), RECT);
    expect(surface.colors.filter((value) => /^#[0-9a-f]{6}$/i.test(value))).toHaveLength(0);
  });

  it('keeps a VFX layer without any colour mode drawing', () => {
    withBufferFactory(({ buffers }) => {
      const scene = sceneRender([vfxLayerOf('lens-flare', { blend: 'screen', z: 20 })]);
      expect(buffers).toHaveLength(1);
      expect(buffers[0].calls.filter((call) => call === 'stroke' || call === 'fill').length).toBeGreaterThan(0);
      expect(scene.calls).toContain('drawImage');
    });
  });
});

/** Guard: the mock context must expose the same composite ops a real canvas does. */
export const __mockOps = ['source-over', 'lighter', 'screen', 'normal'] as const;

// Keep the imported types referenced (they document the contracts above).
export type _Contracts = { mode: VisualizerColorRenderMode; layer: Layer };
