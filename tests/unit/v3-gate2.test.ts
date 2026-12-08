import { describe, expect, it, vi } from 'vitest';
import { compOf, createVfxLayer, DEFAULT_VFX_TRANSFORM } from '../../src/core/scene/defaults';
import { createProject, parseProject, serializeProject } from '../../src/core/project/types';
import { migrateProject, repairLayer } from '../../src/core/project/migrations';
import { ProjectStore } from '../../src/core/project/store';
import type { Layer, VfxLayer } from '../../src/core/scene/types';
import { renderScene } from '../../src/core/render/scene';
import {
  DEFAULT_VFX,
  VFX_CONTROLS,
  VFX_KIND_IDS,
  VFX_PHASE2_KINDS,
  makeVfxData,
  repairVfxData,
  vfxSupports,
} from '../../src/core/vfx/types';
import {
  drawVfxLayer,
  lightStreaks,
  prismLight,
  prismRayCount,
  shockwaveRingCount,
  shockwaveRings,
  streakCount,
} from '../../src/core/vfx/render';
import {
  COMPOSITION_PRESETS,
  activeCompositionId,
  applyCompositionToProject,
  compositionKinds,
  compositionPresetById,
} from '../../src/core/scene/composition';

// ── helpers ────────────────────────────────────────────────────────────────

const BOX = { w: 1920, h: 1080 };
const LOUD = { bass: 1, mid: 0.8, treble: 0.7, level: 0.9 };
const QUIET = { bass: 0, mid: 0, treble: 0, level: 0 };

function styleCtx() {
  const calls: string[] = [];
  const fills: string[] = [];
  const strokes: string[] = [];
  const gradient = { addColorStop: vi.fn() };
  const record = (name: string) => (...args: unknown[]) => {
    calls.push(name);
    void args;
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

const painted = (calls: string[]) => calls.filter((call) => call === 'fill' || call === 'stroke' || call === 'fillRect').length;

const audio = {
  time: 0,
  rms: 0.3,
  energy: 0.5,
  bass: 0.8,
  mid: 0.5,
  treble: 0.4,
  bassPulse: 0.7,
  beat: 0.3,
  bands: [],
  progress: 0.2,
};

const COMP = compOf('16:9');

function sceneCalls(layer: VfxLayer): string[] {
  const { calls, ctx } = styleCtx();
  renderScene(ctx, {
    layers: [layer],
    comp: COMP,
    time: 2.4,
    visualizer: null,
    lyrics: null,
    tokens: {},
    artwork: null,
    background: null,
    duration: 30,
    analysis: audio as never,
  });
  return calls;
}

// ── Phase 2 vocabulary ─────────────────────────────────────────────────────

describe('v3 gate 2 — Phase 2 effects', () => {
  it('ships Shockwave, Light Streak and Prism Light after the Phase 1 trio', () => {
    expect(VFX_PHASE2_KINDS).toEqual(['shockwave', 'light-streak', 'prism-light']);
    expect(VFX_KIND_IDS.slice(3)).toEqual(VFX_PHASE2_KINDS);
    for (const kind of VFX_PHASE2_KINDS) {
      expect(DEFAULT_VFX[kind].kind).toBe(kind);
    }
  });

  it('exposes only the controls each effect reads', () => {
    // A concentric shockwave has no heading, so it must not offer Direction.
    expect(vfxSupports('shockwave', 'direction')).toBe(false);
    expect(vfxSupports('shockwave', 'density')).toBe(true);
    expect(vfxSupports('shockwave', 'color2')).toBe(true);
    // The streak family is steered, and the prism is turned.
    expect(vfxSupports('light-streak', 'direction')).toBe(true);
    expect(vfxSupports('prism-light', 'direction')).toBe(true);
    // Every Phase 2 effect is a layer like any other: opacity + blend apply.
    for (const kind of VFX_PHASE2_KINDS) {
      expect(VFX_CONTROLS[kind]).toContain('opacity');
      expect(VFX_CONTROLS[kind]).toContain('blend');
      expect(VFX_CONTROLS[kind]).toContain('audioReactive');
    }
    // …and nothing advertises a control outside the shared vocabulary.
    const vocabulary = new Set(Object.values(VFX_CONTROLS).flat());
    for (const kind of VFX_PHASE2_KINDS) {
      for (const control of VFX_CONTROLS[kind]) expect(vocabulary.has(control)).toBe(true);
    }
  });

  it('keeps a hand-edited Phase 2 payload inside its ranges', () => {
    const repaired = repairVfxData({ kind: 'prism-light', intensity: 9, density: -2, direction: -90, color: 'nope', seed: 7 });
    expect(repaired.kind).toBe('prism-light');
    expect(repaired.intensity).toBe(2);
    expect(repaired.density).toBe(0);
    expect(repaired.direction).toBe(270);
    expect(repaired.color).toBe(DEFAULT_VFX['prism-light'].color);
    expect(repaired.seed).toBe(7);
  });

  it('places the new layers in the composite order: fog under the visualizer, light over it', () => {
    // Mist is ambience; the prism, the streaks and the shock front are light
    // and sit over the visualizer but never over the title (z 30).
    expect(createVfxLayer('aurora-mist', COMP).z).toBeLessThan(5);
    for (const kind of ['prism-light', 'shockwave', 'light-streak'] as const) {
      expect(createVfxLayer(kind, COMP).z).toBeGreaterThan(5);
      expect(createVfxLayer(kind, COMP).z).toBeLessThan(30);
    }
    expect(createVfxLayer('prism-light', COMP).blend).toBe('screen');
    expect(createVfxLayer('light-streak', COMP).blend).toBe('lighter');
  });

  describe('Shockwave', () => {
    it('is deterministic for the same seed and time', () => {
      const data = makeVfxData('shockwave');
      expect(shockwaveRings(data, BOX, 3.2)).toEqual(shockwaveRings(data, BOX, 3.2));
      expect(shockwaveRings(data, BOX, 3.2)).not.toEqual(shockwaveRings(data, BOX, 3.5));
    });

    it('scales its ring count with Density and stays bounded', () => {
      expect(shockwaveRingCount(makeVfxData('shockwave', { density: 0 }))).toBe(1);
      expect(shockwaveRingCount(makeVfxData('shockwave', { density: 1 }))).toBe(7);
      for (const ring of shockwaveRings(makeVfxData('shockwave', { density: 1, scale: 3 }), BOX, 5)) {
        expect(ring.radius).toBeLessThanOrEqual(Math.hypot(BOX.w, BOX.h) * 0.5 * 3 * 1.3);
        expect(ring.thickness).toBeGreaterThan(0);
        expect(ring.age).toBeGreaterThanOrEqual(0);
        expect(ring.age).toBeLessThan(1);
        expect(ring.alpha).toBeGreaterThanOrEqual(0);
        expect(ring.alpha).toBeLessThanOrEqual(1);
      }
    });

    it('turns the bass into a bigger, brighter front — and is deaf when Audio Reactive is off', () => {
      const data = makeVfxData('shockwave', { audioReactive: true, sensitivity: 1 });
      const quiet = shockwaveRings(data, BOX, 4, QUIET);
      const loud = shockwaveRings(data, BOX, 4, LOUD);
      const sum = (rings: typeof quiet) => rings.reduce((total, ring) => total + ring.alpha, 0);
      expect(sum(loud)).toBeGreaterThan(sum(quiet));
      const deaf = makeVfxData('shockwave', { audioReactive: false });
      expect(shockwaveRings(deaf, BOX, 4, LOUD)).toEqual(shockwaveRings(deaf, BOX, 4, QUIET));
    });
  });

  describe('Light Streak', () => {
    it('is deterministic and its trails move with time', () => {
      const data = makeVfxData('light-streak');
      expect(lightStreaks(data, BOX, 2)).toEqual(lightStreaks(data, BOX, 2));
      expect(lightStreaks(data, BOX, 2)).not.toEqual(lightStreaks(data, BOX, 2.4));
    });

    it('scales its count with Density and never exceeds its cap', () => {
      expect(streakCount(makeVfxData('light-streak', { density: 0 }))).toBe(1);
      expect(streakCount(makeVfxData('light-streak', { density: 1 }))).toBe(12);
      expect(lightStreaks(makeVfxData('light-streak', { density: 1 }), BOX, 1)).toHaveLength(12);
    });

    it('fades a trail in and out instead of popping at the box edge', () => {
      const data = makeVfxData('light-streak', { audioReactive: false, density: 0.2 });
      // Sample the whole travel: no frame may jump from 0 to full alpha in one
      // step, which is what a trail entering the box would look like.
      const samples: number[] = [];
      for (let i = 0; i <= 120; i += 1) {
        const streaks = lightStreaks(data, BOX, (i / 120) * 20);
        samples.push(streaks.reduce((total, streak) => total + streak.alpha, 0));
      }
      const peak = Math.max(...samples);
      expect(peak).toBeGreaterThan(0);
      const biggestStep = samples.reduce((max, value, index) => (index ? Math.max(max, Math.abs(value - samples[index - 1])) : max), 0);
      expect(biggestStep).toBeLessThan(peak * 0.6);
    });

    it('steers the family with Direction', () => {
      const data = makeVfxData('light-streak', { audioReactive: false });
      const right = lightStreaks({ ...data, direction: 0 }, BOX, 1.2);
      const down = lightStreaks({ ...data, direction: 90 }, BOX, 1.2);
      expect(right[0].x2).not.toBeCloseTo(down[0].x2);
    });
  });

  describe('Prism Light', () => {
    it('is deterministic and its fan breathes with time', () => {
      const data = makeVfxData('prism-light');
      expect(prismLight(data, BOX, 1.5)).toEqual(prismLight(data, BOX, 1.5));
      expect(prismLight(data, BOX, 1.5).rays).not.toEqual(prismLight(data, BOX, 4.5).rays);
    });

    it('disperses into distinct hues across the fan', () => {
      const prism = prismLight(makeVfxData('prism-light', { density: 1 }), BOX, 2);
      expect(prism.rays).toHaveLength(prismRayCount(makeVfxData('prism-light', { density: 1 })));
      expect(new Set(prism.rays.map((ray) => ray.color)).size).toBeGreaterThan(6);
      // Rays leave the same glass and reach out at different angles.
      for (const ray of prism.rays) {
        expect(ray.x1).toBeCloseTo(prism.apexX);
        expect(ray.y1).toBeCloseTo(prism.apexY);
      }
      const angles = prism.rays.map((ray) => Math.atan2(ray.y2 - ray.y1, ray.x2 - ray.x1));
      expect(Math.max(...angles) - Math.min(...angles)).toBeGreaterThan(0.4);
    });

    it('reads both user colours: the accent seeds the fan, the beam takes Color', () => {
      const base = makeVfxData('prism-light', { audioReactive: false });
      const warm = prismLight({ ...base, color2: '#ff2d55' }, BOX, 2);
      const cool = prismLight({ ...base, color2: '#2d6bff' }, BOX, 2);
      expect(warm.rays[0].color).not.toBe(cool.rays[0].color);
      const white = prismLight({ ...base, color: '#ffffff' }, BOX, 2);
      const green = prismLight({ ...base, color: '#00ff66' }, BOX, 2);
      expect(white.beamColor).not.toBe(green.beamColor);
    });

    it('reacts to the treble only when Audio Reactive is on', () => {
      const data = makeVfxData('prism-light', { audioReactive: true, sensitivity: 1 });
      const sum = (loud: boolean) =>
        prismLight(data, BOX, 3, loud ? LOUD : QUIET).rays.reduce((total, ray) => total + ray.alpha, 0);
      expect(sum(true)).toBeGreaterThan(sum(false));
      const deaf = makeVfxData('prism-light', { audioReactive: false });
      expect(prismLight(deaf, BOX, 3, LOUD)).toEqual(prismLight(deaf, BOX, 3, QUIET));
    });
  });
});

// ── drawing ────────────────────────────────────────────────────────────────

describe('v3 gate 2 — drawing', () => {
  it('draws every Phase 2 effect through the shared entry point', () => {
    for (const kind of VFX_PHASE2_KINDS) {
      const { calls, ctx } = styleCtx();
      drawVfxLayer(ctx, makeVfxData(kind), BOX, 2.2, audio as never);
      expect(painted(calls), kind).toBeGreaterThan(3);
    }
  });

  it('draws Aurora Mist as soft puffs, not as a filled ribbon polygon', () => {
    const { calls, ctx } = styleCtx();
    drawVfxLayer(ctx, makeVfxData('aurora-mist'), BOX, 1.5, audio as never);
    // Gate 1 built each band from lineTo segments; Gate 2 paints overlapping
    // radial puffs, so the silhouette has no edge to trace.
    expect(calls).not.toContain('lineTo');
    expect(calls.filter((call) => call === 'arc').length).toBeGreaterThan(30);
  });

  it('starts a new Lens Flare clear of the visualizer centre', () => {
    const flare = DEFAULT_VFX_TRANSFORM['lens-flare'];
    expect(flare.x).toBeGreaterThan(0.6);
    expect(flare.w).toBeLessThan(1);
    // Every other effect keeps the full-frame default it had in Gate 1.
    expect(DEFAULT_VFX_TRANSFORM['aurora-mist']).toEqual({ x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 1 });
  });

  it('paints a visible Phase 2 layer and nothing when it is hidden or out of its range', () => {
    for (const kind of VFX_PHASE2_KINDS) {
      const layer = createVfxLayer(kind, COMP);
      expect(painted(sceneCalls(layer)), kind).toBeGreaterThan(1);
      // `renderScene` always paints the solid base, so the baseline is one fill.
      expect(painted(sceneCalls({ ...layer, visible: false })), kind).toBe(1);
      expect(painted(sceneCalls({ ...layer, start: 10, end: 20 })), kind).toBe(1);
    }
  });

  it('honours layer opacity through the scene renderer', () => {
    const layer = createVfxLayer('shockwave', COMP);
    const { ctx } = styleCtx();
    const alphas: number[] = [];
    Object.defineProperty(ctx, 'globalAlpha', {
      get: () => alphas[alphas.length - 1] ?? 1,
      set: (value: number) => alphas.push(value),
    });
    renderScene(ctx, {
      layers: [{ ...layer, transform: { ...layer.transform, opacity: 0.4 } }],
      comp: COMP,
      time: 1,
      visualizer: null,
      lyrics: null,
      tokens: {},
      artwork: null,
      background: null,
      duration: 30,
      analysis: audio as never,
    });
    expect(alphas.some((value) => Math.abs(value - 0.4) < 1e-6)).toBe(true);
  });
});

// ── persistence ────────────────────────────────────────────────────────────

describe('v3 gate 2 — persistence', () => {
  it('round-trips a project carrying all six effects', () => {
    const project = createProject('Gate 2');
    const layers: Layer[] = [
      ...project.layers,
      ...VFX_KIND_IDS.map((kind, index) => createVfxLayer(kind, COMP, project.layers, { id: `vfx-${index}` })),
    ];
    const parsed = parseProject(serializeProject({ ...project, layers }));
    expect(parsed.project).not.toBeNull();
    const kinds = parsed.project!.layers.filter((layer) => layer.type === 'vfx').map((layer) => layer.data.kind);
    expect(kinds).toEqual(VFX_KIND_IDS);
  });

  it('repairs a Phase 2 layer written by hand', () => {
    const repaired = repairLayer({
      id: 'x',
      name: 'Wave',
      type: 'vfx',
      visible: true,
      locked: false,
      z: 20,
      start: 0,
      end: 0,
      blend: 'lighter',
      transform: { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 1 },
      data: { kind: 'shockwave', intensity: 'loud', density: 4 },
    })!;
    expect(repaired.type).toBe('vfx');
    if (repaired.type === 'vfx') {
      expect(repaired.data.kind).toBe('shockwave');
      expect(repaired.data.intensity).toBe(DEFAULT_VFX.shockwave.intensity);
      expect(repaired.data.density).toBe(1);
    }
  });

  it('leaves a Gate 1 file untouched when it is re-read', () => {
    const project = createProject('gate 1 file');
    const legacy = JSON.parse(serializeProject(project)) as Record<string, unknown>;
    legacy.schemaVersion = 3;
    const { project: migrated } = migrateProject(legacy);
    expect(migrated!.schemaVersion).toBe(4);
    expect((migrated!.layers as Layer[]).some((layer) => layer.type === 'vfx')).toBe(false);
  });
});

// ── composition presets ────────────────────────────────────────────────────

describe('v3 gate 2 — Composition Presets', () => {
  it('ships six compositions across the four colour modes and all six effects', () => {
    expect(COMPOSITION_PRESETS.map((preset) => preset.id)).toEqual([
      'neon-pulse',
      'prism-bloom',
      'streak-halo',
      'aurora-veil',
      'dust-drift',
      'total-spectrum',
    ]);
    const modes = new Set(COMPOSITION_PRESETS.map((preset) => preset.visualizer.colorRender));
    expect(modes).toEqual(new Set(['chromatic-spectrum', 'gradient-sweep', 'energy-chromatic', 'iridescent']));
    const kinds = new Set(COMPOSITION_PRESETS.flatMap((preset) => compositionKinds(preset)));
    expect(kinds).toEqual(new Set(VFX_KIND_IDS));
    // Each composition names the design it was tuned with.
    for (const preset of COMPOSITION_PRESETS) {
      expect(preset.visualizer.geometry).toBeDefined();
      expect(preset.visualizer.renderStyle).toBeDefined();
      expect(preset.vfx.length).toBeGreaterThan(0);
      expect(new Set(compositionKinds(preset)).size).toBe(preset.vfx.length);
    }
  });

  it('applies the visualizer colour design and the VFX stack in one step', () => {
    const project = createProject('compose');
    const preset = compositionPresetById('prism-bloom')!;
    const next = applyCompositionToProject(project, preset);
    const visualizer = next.layers.find((layer) => layer.type === 'visualizer')!;
    if (visualizer.type === 'visualizer') {
      expect(visualizer.data.colorRender).toBe('chromatic-spectrum');
      expect(visualizer.data.geometry).toBe('circular');
      expect(visualizer.data.barCount).toBe(192);
    }
    const vfx = next.layers.filter((layer) => layer.type === 'vfx');
    expect(vfx.map((layer) => (layer as Extract<Layer, { type: 'vfx' }>).data.kind)).toEqual(compositionKinds(preset));
    // The preset's own placement is used for the flare.
    const flare = vfx.find((layer) => layer.type === 'vfx' && layer.data.kind === 'lens-flare')!;
    expect(flare.transform.x).toBeCloseTo(0.78);
    expect(flare.transform.w).toBeCloseTo(0.5);
  });

  it('keeps everything that is not part of the composition', () => {
    const project = createProject('keep');
    const before = Object.fromEntries(project.layers.filter((layer) => layer.type !== 'visualizer').map((layer) => [layer.id, layer]));
    const next = applyCompositionToProject(project, compositionPresetById('neon-pulse')!);
    for (const layer of next.layers) {
      if (layer.type === 'visualizer' || layer.type === 'vfx') continue;
      expect(layer).toEqual(before[layer.id]);
    }
    expect(next.tracks).toBe(project.tracks);
    expect(next.effects).toBe(project.effects);
    expect(next.name).toBe(project.name);
  });

  it('switching compositions replaces the previous stack instead of piling up', () => {
    let project = applyCompositionToProject(createProject('switch'), compositionPresetById('total-spectrum')!);
    expect(project.layers.filter((layer) => layer.type === 'vfx')).toHaveLength(6);
    project = applyCompositionToProject(project, compositionPresetById('neon-pulse')!);
    const vfx = project.layers.filter((layer) => layer.type === 'vfx');
    expect(vfx).toHaveLength(2);
    expect(vfx.every((layer) => layer.data.kind === 'shockwave' || layer.data.kind === 'stardust')).toBe(true);
    // …and re-applying a composition is a no-op in structure (stable ids).
    const once = applyCompositionToProject(project, compositionPresetById('neon-pulse')!);
    expect(once.layers.map((layer) => layer.id)).toEqual(project.layers.map((layer) => layer.id));
  });

  it('is one undo step: Undo restores the previous composition, Redo re-applies it', () => {
    const store = new ProjectStore(createProject('undo'));
    const before = store.project;
    store.commit((project) => applyCompositionToProject(project, compositionPresetById('aurora-veil')!));
    const applied = store.project;
    expect(store.getSnapshot().canUndo).toBe(true);
    expect(activeCompositionId(applied)).toBe('aurora-veil');

    expect(store.undo()).toBe(true);
    expect(store.project).toEqual(before);
    expect(activeCompositionId(store.project)).toBeNull();
    expect(store.getSnapshot().canRedo).toBe(true);

    expect(store.redo()).toBe(true);
    expect(store.project.layers.map((layer) => layer.id)).toEqual(applied.layers.map((layer) => layer.id));
    expect(activeCompositionId(store.project)).toBe('aurora-veil');
  });

  it('marks the active composition only while the project still matches it', () => {
    const project = applyCompositionToProject(createProject('match'), compositionPresetById('dust-drift')!);
    expect(activeCompositionId(project)).toBe('dust-drift');
    // Changing the colour rendering or removing a layer means "no longer that".
    const recoloured = {
      ...project,
      layers: project.layers.map((layer) =>
        layer.type === 'visualizer' ? { ...layer, data: { ...layer.data, colorRender: 'iridescent' as const } } : layer,
      ),
    };
    expect(activeCompositionId(recoloured)).toBeNull();
    const trimmed = { ...project, layers: project.layers.filter((layer) => layer.type !== 'vfx') };
    expect(activeCompositionId(trimmed)).toBeNull();
  });

  it('matches a project that happens to draw the same six effects in another order', () => {
    const project = applyCompositionToProject(createProject('order'), compositionPresetById('total-spectrum')!);
    const vfx = project.layers.filter((layer): layer is Extract<Layer, { type: 'vfx' }> => layer.type === 'vfx');
    const shuffled = { ...project, layers: [...project.layers.filter((layer) => layer.type !== 'vfx'), ...vfx.slice().reverse()] };
    expect(activeCompositionId(shuffled)).toBe('total-spectrum');
  });

  it('renders every composition without throwing, and the VFX really paint', () => {
    for (const preset of COMPOSITION_PRESETS) {
      const project = applyCompositionToProject(createProject(preset.id), preset);
      const { calls, ctx } = styleCtx();
      renderScene(ctx, {
        layers: project.layers,
        comp: COMP,
        time: 3.1,
        visualizer: null,
        lyrics: null,
        tokens: {},
        artwork: null,
        background: null,
        duration: 30,
        analysis: audio as never,
        showPlaceholders: false,
      });
      expect(painted(calls), preset.id).toBeGreaterThan(20);
      for (const kind of compositionKinds(preset)) {
        const layer = project.layers.find((item) => item.type === 'vfx' && item.data.kind === kind)!;
        const vfxCalls: string[] = [];
        const probe = styleCtx();
        drawVfxLayer(probe.ctx, layer.data as never, BOX, 3.1, audio as never);
        vfxCalls.push(...probe.calls);
        expect(painted(vfxCalls), `${preset.id}/${kind}`).toBeGreaterThan(0);
      }
    }
  });
});
