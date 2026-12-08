import { describe, expect, it, vi } from 'vitest';
import type { VisualizerFrame } from '../../src/core/visualizer/frame';
import { DEFAULT_VISUALIZER, compOf, createDefaultLayers, createLayer, createVfxLayer, sortLayers } from '../../src/core/scene/defaults';
import type { Layer, VisualizerConfig, VfxLayer } from '../../src/core/scene/types';
import { createProject, parseProject, serializeProject } from '../../src/core/project/types';
import { migrateProject, repairLayer } from '../../src/core/project/migrations';
import { drawVisualizerV2 } from '../../src/core/visualizer/v2/draw';
import { V2_PRESETS, classicPresets, creativePresets, premiumPresets } from '../../src/core/visualizer/v2/types';
import {
  COLOR_RENDER_IDS,
  anchorHues,
  colorRenderAt,
  colorRenderSettings,
  hexToHsl,
  hslToHex,
  isColorRenderMode,
  unitColorizer,
} from '../../src/core/visualizer/v3/colorRender';
import {
  auroraMistPalette,
  auroraMistPuffs,
  dustCount,
  flareGhostCount,
  lensFlareGhosts,
  stardustParticles,
  withAlpha,
} from '../../src/core/vfx/render';
import { VFX_CONTROLS, VFX_KIND_IDS, VFX_PHASE1_KINDS, VFX_PHASE2_KINDS, makeVfxData, repairVfxData, vfxSupports } from '../../src/core/vfx/types';
import { renderScene } from '../../src/core/render/scene';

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

/** Records paint calls *and* every fill/stroke colour the renderer assigns. */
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

function painted(calls: string[]): number {
  return calls.filter((call) => call === 'fill' || call === 'stroke' || call === 'fillRect').length;
}

const RECT = { x: -500, y: -180, w: 1000, h: 360 };

// ── TRACK 1 — colour rendering ─────────────────────────────────────────────

describe('v3 — colour rendering modes', () => {
  it('is off for every project that carries no mode', () => {
    const config = v2Config();
    expect(colorRenderSettings(config)).toBeNull();
    expect(unitColorizer(config, 1)).toBeNull();
    expect(colorRenderAt(config, 0.4, 0.7, 1)).toBeNull();
  });

  it('ships exactly the four modes the work order names', () => {
    expect(COLOR_RENDER_IDS).toEqual(['chromatic-spectrum', 'gradient-sweep', 'energy-chromatic', 'iridescent']);
    expect(isColorRenderMode('iridescent')).toBe(true);
    expect(isColorRenderMode('rainbow')).toBe(false);
  });

  it('clamps every control into its range', () => {
    const settings = colorRenderSettings(
      v2Config({
        colorRender: 'chromatic-spectrum',
        colorSaturation: 9,
        colorSpread: -3,
        colorSpeed: 7,
        colorAudioReactivity: 4,
        glowIntensity: -2,
      }),
    )!;
    expect(settings.saturation).toBe(1);
    expect(settings.spread).toBe(0);
    expect(settings.speed).toBe(2);
    expect(settings.reactivity).toBe(1);
    expect(settings.glowIntensity).toBe(0);
  });

  it('round-trips hue conversion', () => {
    for (const hex of ['#8f7bff', '#3fe6d0', '#ff0000', '#00ff88', '#ffffff']) {
      const { h, s, l } = hexToHsl(hex);
      expect(hslToHex(h, s, l).toLowerCase()).toBe(hex.toLowerCase());
    }
  });

  describe('A. Chromatic Spectrum', () => {
    const config = v2Config({ colorRender: 'chromatic-spectrum', colorSpread: 1, colorSaturation: 0.9, colorAudioReactivity: 0 });

    it('gives every unit its own colour, with neighbours close together', () => {
      const palette = Array.from({ length: 24 }, (_, i) => colorRenderAt(config, i / 24, 0.5, 2)!);
      expect(new Set(palette).size).toBeGreaterThanOrEqual(20);
      for (let i = 1; i < palette.length; i += 1) {
        const a = hexToHsl(palette[i - 1]);
        const b = hexToHsl(palette[i]);
        let delta = Math.abs(a.h - b.h);
        if (delta > 180) delta = 360 - delta;
        // One step around the wheel is 360/24 = 15°, and the ramp is continuous.
        expect(delta).toBeLessThan(20);
      }
    });

    it('closes the ring seam: the last unit meets the first', () => {
      const first = colorRenderAt(config, 0, 0.5, 3)!;
      const last = colorRenderAt(config, 1, 0.5, 3)!;
      expect(last).toBe(first);
    });

    it('is stable in time (the field is spatial, not temporal)', () => {
      expect(colorRenderAt(config, 0.31, 0.4, 0)).toBe(colorRenderAt(config, 0.31, 0.4, 9.5));
    });
  });

  describe('B. Gradient Sweep', () => {
    const config = v2Config({
      colorRender: 'gradient-sweep',
      colorSpeed: 0.5,
      colorSpread: 1.2,
      colorAudioReactivity: 0,
      gradientStops: ['#4dffc8', '#8f7bff', '#ff7bd5'],
    });

    it('moves the band over time', () => {
      const a = colorRenderAt(config, 0.25, 0.5, 0)!;
      const b = colorRenderAt(config, 0.25, 0.5, 1.3)!;
      expect(a).not.toBe(b);
    });

    it('runs the other way when reversed', () => {
      const forward = colorRenderAt(config, 0.3, 0.5, 1)!;
      const reverse = colorRenderAt({ ...config, colorDirection: 'reverse' }, 0.3, 0.5, 1)!;
      expect(forward).not.toBe(reverse);
    });

    it('uses the user’s own stops as the multi-colour band', () => {
      const hues = anchorHues(config);
      expect(hues).toHaveLength(3);
      const colours = Array.from({ length: 12 }, (_, i) => hexToHsl(colorRenderAt(config, i / 12, 0.5, 0)!));
      expect(new Set(colours.map((c) => Math.round(c.h))).size).toBeGreaterThan(4);
    });
  });

  describe('C. Energy Chromatic', () => {
    const config = v2Config({ colorRender: 'energy-chromatic', colorSaturation: 0.9, colorSpread: 0.9 });

    it('reads only the FFT amplitude: quiet is dim, loud is bright', () => {
      const quiet = hexToHsl(colorRenderAt(config, 0.5, 0.03, 2)!);
      const loud = hexToHsl(colorRenderAt(config, 0.5, 1.2, 2)!);
      expect(loud.l).toBeGreaterThan(quiet.l + 0.15);
      expect(loud.s).toBeGreaterThan(quiet.s);
    });

    it('is stable in time for the same amplitude', () => {
      expect(colorRenderAt(config, 0.5, 0.6, 1)).toBe(colorRenderAt(config, 0.5, 0.6, 8));
    });
  });

  describe('D. Iridescent', () => {
    const config = v2Config({ colorRender: 'iridescent', colorSaturation: 0.62, colorSpread: 1.1, colorSpeed: 0.3 });

    it('keeps the colour continuous and changes only slowly in time', () => {
      const a = colorRenderAt(config, 0.42, 0.4, 1)!;
      const b = colorRenderAt(config, 0.42, 0.4, 1.05)!;
      const a2 = hexToHsl(a);
      const b2 = hexToHsl(b);
      let dh = Math.abs(a2.h - b2.h);
      if (dh > 180) dh = 360 - dh;
      // One frame at 30 fps is 0.033 s: no visible flicker.
      expect(dh).toBeLessThan(3);
      expect(Math.abs(a2.l - b2.l)).toBeLessThan(0.02);
    });

    it('stays pastel (no fully saturated or black output)', () => {
      for (let i = 0; i < 20; i += 1) {
        const { s, l } = hexToHsl(colorRenderAt(config, i / 20, 0.5, i * 0.3)!);
        expect(s).toBeLessThan(0.75);
        expect(l).toBeGreaterThan(0.45);
      }
    });
  });
});

describe('v3 — drawing with a colour mode', () => {
  it('paints each bar with its own colour', () => {
    const { calls, fills, ctx } = styleCtx();
    const config = v2Config({ colorRender: 'chromatic-spectrum', barCount: 32, colorSpread: 1 });
    drawVisualizerV2(ctx, frameAt(1), config, RECT);
    expect(painted(calls)).toBeGreaterThan(10);
    const coloured = fills.filter((value) => /^#[0-9a-f]{6}$/i.test(value));
    expect(new Set(coloured).size).toBeGreaterThan(8);
  });

  it('keeps the pre-V3 paint path when no mode is set', () => {
    const plain = styleCtx();
    drawVisualizerV2(plain.ctx, frameAt(1), v2Config({ barCount: 24 }), RECT);
    const coloured = plain.fills.filter((value) => /^#[0-9a-f]{6}$/i.test(value));
    expect(coloured).toHaveLength(0);
    expect(painted(plain.calls)).toBeGreaterThan(10);
  });

  it('draws all four modes on all four reference presets without throwing', () => {
    for (const preset of creativePresets()) {
      for (const mode of COLOR_RENDER_IDS) {
        const { calls, ctx } = styleCtx();
        drawVisualizerV2(
          ctx,
          frameAt(2.4),
          v2Config({ ...preset.config, colorRender: mode, smoothing: 0 }),
          RECT,
        );
        expect(painted(calls), `${preset.name} · ${mode}`).toBeGreaterThan(0);
      }
    }
  });

  it('draws every geometry with a colour mode (per-unit styles)', () => {
    const geometries = ['linear', 'mirror', 'circular', 'elliptical', 'ribbon', 'liquid', 'tunnel'] as const;
    for (const geometry of geometries) {
      const { calls, ctx } = styleCtx();
      drawVisualizerV2(
        ctx,
        frameAt(1.7),
        v2Config({ geometry, renderStyle: geometry === 'ribbon' || geometry === 'liquid' ? 'thin-wave' : 'bar', colorRender: 'chromatic-spectrum' }),
        RECT,
      );
      expect(painted(calls), geometry).toBeGreaterThan(0);
    }
  });
});

describe('v3 — presets', () => {
  it('ships CHROMA, SPECTRA, PULSE and IRIS as the reference designs', () => {
    expect(creativePresets().map((preset) => preset.id)).toEqual(['chroma', 'spectra', 'pulse', 'iris']);
    expect(creativePresets().map((preset) => preset.name)).toEqual(['CHROMA', 'SPECTRA', 'PULSE', 'IRIS']);
    expect(creativePresets().map((preset) => preset.config.colorRender)).toEqual([...COLOR_RENDER_IDS]);
  });

  it('adds them without touching the existing groups', () => {
    expect(classicPresets()).toHaveLength(8);
    expect(premiumPresets()).toHaveLength(4);
    expect(V2_PRESETS.filter((preset) => preset.group === 'creative')).toHaveLength(4);
    // A creative preset never carries a stale custom stop from another design.
    for (const preset of creativePresets()) {
      expect(preset.config.shader).toBeUndefined();
      expect(preset.config.geometry).toBeDefined();
    }
  });
});

// ── TRACK 2 — VFX layers ───────────────────────────────────────────────────

describe('v3 — VFX layer', () => {
  const box = { w: 1920, h: 1080 };

  it('ships the three Phase 1 effects and exposes only the controls each reads', () => {
    // Gate 2 added Phase 2 after them; the Phase 1 trio is unchanged and still
    // leads the list the UI shows.
    expect(VFX_PHASE1_KINDS).toEqual(['stardust', 'lens-flare', 'aurora-mist']);
    expect(VFX_PHASE2_KINDS).toEqual(['shockwave', 'light-streak', 'prism-light']);
    expect(VFX_KIND_IDS.slice(0, 3)).toEqual(VFX_PHASE1_KINDS);
    expect(VFX_KIND_IDS).toHaveLength(6);
    expect(VFX_CONTROLS.stardust).toContain('density');
    expect(VFX_CONTROLS['aurora-mist']).toContain('speed');
    expect(vfxSupports('stardust', 'color2')).toBe(false);
    expect(vfxSupports('lens-flare', 'color2')).toBe(true);
    // Reactive Polish 02: the veil is audio-reactive, so it reads the switch
    // and its sensitivity again; the controls it still does not read stay out.
    expect(VFX_CONTROLS['aurora-mist']).toEqual([
      'intensity',
      'speed',
      'opacity',
      'scale',
      'color',
      'blend',
      'audioReactive',
      'sensitivity',
    ]);
    for (const control of ['density', 'direction', 'color2'] as const) {
      expect(vfxSupports('aurora-mist', control)).toBe(false);
    }
  });

  it('creates a layer in the default composite order', () => {
    const stardust = createVfxLayer('stardust', compOf('16:9'));
    const mist = createVfxLayer('aurora-mist', compOf('16:9'));
    const flare = createVfxLayer('lens-flare', compOf('16:9'));
    // Foreground effects sit above the visualizer (z 5), ambient below it.
    expect(stardust.z).toBeGreaterThan(5);
    expect(flare.z).toBeGreaterThan(5);
    expect(mist.z).toBeLessThan(5);
    // …and never above the title (z 30).
    expect(stardust.z).toBeLessThan(30);
    const layered = sortLayers([...createDefaultLayers('16:9'), stardust, mist]);
    // Title (30) and lyrics (40) stay on top; a foreground VFX never covers them.
    expect(layered.indexOf(stardust)).toBeLessThan(layered.findIndex((layer) => layer.type === 'text'));
    expect(layered.indexOf(mist)).toBeLessThan(layered.findIndex((layer) => layer.type === 'visualizer'));
  });

  it('creates one through the generic layer factory too', () => {
    const layer = createLayer('vfx', '16:9', createDefaultLayers('16:9'));
    expect(layer.type).toBe('vfx');
    if (layer.type === 'vfx') expect(layer.data.kind).toBe('stardust');
  });

  describe('Stardust', () => {
    it('is deterministic for the same seed and time', () => {
      const data = makeVfxData('stardust');
      const a = stardustParticles(data, box, 4.25);
      const b = stardustParticles(data, box, 4.25);
      expect(a).toEqual(b);
      expect(stardustParticles(data, box, 5)).not.toEqual(a);
    });

    it('scales its count with density and never runs away', () => {
      const spare = makeVfxData('stardust', { density: 0.1 });
      const dense = makeVfxData('stardust', { density: 1 });
      expect(dustCount(spare, box)).toBeLessThan(dustCount(dense, box));
      expect(dustCount(dense, box)).toBeLessThanOrEqual(460);
      expect(dustCount(makeVfxData('stardust', { density: 0 }), box)).toBe(0);
    });

    it('reacts to the bass when Audio Reactive is on', () => {
      const data = makeVfxData('stardust', { audioReactive: true, sensitivity: 1 });
      const quiet = stardustParticles(data, box, 2, { bass: 0, mid: 0, treble: 0, level: 0 });
      const loud = stardustParticles(data, box, 2, { bass: 1, mid: 0, treble: 0, level: 1 });
      const meanAlpha = (list: typeof quiet) => list.reduce((sum, p) => sum + p.alpha, 0) / Math.max(1, list.length);
      expect(meanAlpha(loud)).toBeGreaterThan(meanAlpha(quiet));
      // Audio Reactive off → the music may not change a single grain.
      const deaf = makeVfxData('stardust', { audioReactive: false });
      expect(stardustParticles(deaf, box, 2, { bass: 1, mid: 0, treble: 0, level: 1 })).toEqual(
        stardustParticles(deaf, box, 2, { bass: 0, mid: 0, treble: 0, level: 0 }),
      );
    });
  });

  describe('Lens Flare', () => {
    it('is deterministic and honours density', () => {
      const data = makeVfxData('lens-flare', { density: 0.6 });
      expect(lensFlareGhosts(data, box, 3)).toEqual(lensFlareGhosts(data, box, 3));
      expect(flareGhostCount(makeVfxData('lens-flare', { density: 0.1 }))).toBeLessThan(
        flareGhostCount(makeVfxData('lens-flare', { density: 1 })),
      );
    });

    it('keeps the ghosts inside a sane extent of the layer box', () => {
      const data = makeVfxData('lens-flare', { scale: 1 });
      for (const ghost of lensFlareGhosts(data, box, 1)) {
        expect(Math.abs(ghost.x)).toBeLessThan(box.w);
        expect(Math.abs(ghost.y)).toBeLessThan(box.h);
        expect(ghost.radius).toBeGreaterThan(0);
      }
    });
  });

  describe('Aurora Mist', () => {
    it('is deterministic and the veil moves with time', () => {
      const data = makeVfxData('aurora-mist');
      const a = auroraMistPuffs(data, box, 2);
      expect(a).toEqual(auroraMistPuffs(data, box, 2));
      expect(a.length).toBeGreaterThan(60);
      expect(auroraMistPuffs(data, box, 3.4)).not.toEqual(a);
    });

    it('hangs from the top and is gone before the middle of the frame', () => {
      const data = makeVfxData('aurora-mist');
      for (const time of [0, 2.5, 6.25]) {
        const puffs = auroraMistPuffs(data, box, time);
        const total = puffs.reduce((sum, puff) => sum + puff.alpha, 0);
        const weightedY = puffs.reduce((sum, puff) => sum + (puff.y + box.h / 2) * puff.alpha, 0) / Math.max(1e-6, total);
        // All light sits in the upper third of the box…
        expect(weightedY).toBeLessThan(box.h * 0.34);
        for (const puff of puffs) {
          expect(puff.y).toBeGreaterThanOrEqual(-box.h * 0.75);
          expect(puff.y).toBeLessThanOrEqual(box.h * 0.5);
          expect(puff.alpha).toBeGreaterThan(0);
          expect(puff.alpha).toBeLessThanOrEqual(1);
          expect(puff.rx).toBeGreaterThan(0);
          expect(puff.ry).toBeGreaterThan(0);
        }
        // The curtains are the tall ones; only the few top-fog ellipses are wide.
        const tall = puffs.filter((puff) => puff.ry > puff.rx);
        expect(tall.length / puffs.length).toBeGreaterThan(0.9);
      }
    });

    it('reads only the controls the Inspector offers', () => {
      const data = makeVfxData('aurora-mist');
      const plain = auroraMistPuffs(data, box, 3);
      // Stored values with no control must not change the picture.
      const stored = makeVfxData('aurora-mist', { density: 0, direction: 210, color2: '#ff00ff' });
      expect(auroraMistPuffs(stored, box, 3)).toEqual(plain);
      // …and the ones it does offer do.
      expect(auroraMistPuffs(makeVfxData('aurora-mist', { intensity: 0 }), box, 3)).toEqual([]);
      expect(auroraMistPuffs(makeVfxData('aurora-mist', { intensity: 1.6 }), box, 3)).not.toEqual(plain);
      const slower = auroraMistPuffs(makeVfxData('aurora-mist', { speed: 0 }), box, 3);
      const faster = auroraMistPuffs(makeVfxData('aurora-mist', { speed: 3 }), box, 3);
      expect(faster).not.toEqual(slower);
      expect(auroraMistPuffs(makeVfxData('aurora-mist', { scale: 2 }), box, 3)).not.toEqual(plain);
      expect(auroraMistPuffs(makeVfxData('aurora-mist', { color: '#a9e8c4' }), box, 3)).not.toEqual(plain);
    });

    /** A quiet bar and a kick, in the shape the renderer hands the effect. */
    const quietAudio = { bass: 0.15, mid: 0.1, treble: 0.05, level: 0.08, pulse: 0.15, beat: 0 };
    const loudAudio = { bass: 0.95, mid: 0.7, treble: 0.55, level: 1, pulse: 0.98, beat: 1 };
    const totalAlpha = (puffs: ReturnType<typeof auroraMistPuffs>) => puffs.reduce((sum, puff) => sum + puff.alpha, 0);

    it('is audio-reactive by default: a kick flares the veil and a quiet bar lets it fall back', () => {
      const data = makeVfxData('aurora-mist');
      expect(data.audioReactive).toBe(true);
      const quiet = auroraMistPuffs(data, box, 3, quietAudio);
      const loud = auroraMistPuffs(data, box, 3, loudAudio);
      // Brighter overall…
      expect(totalAlpha(loud)).toBeGreaterThan(totalAlpha(quiet) * 1.3);
      // …and the curtains reach further down the frame.
      const deepest = (puffs: ReturnType<typeof auroraMistPuffs>) => Math.max(...puffs.map((puff) => puff.y + puff.ry));
      expect(deepest(loud)).toBeGreaterThan(deepest(quiet) * 1.05);
      // Deterministic for the same moment and the same music.
      expect(auroraMistPuffs(data, box, 3, loudAudio)).toEqual(loud);
      // A silent window is the Polish 01 picture: no reaction out of nothing.
      const silentAudio = { bass: 0, mid: 0, treble: 0, level: 0, pulse: 0, beat: 0 };
      expect(auroraMistPuffs(data, box, 3, silentAudio)).toEqual(auroraMistPuffs(data, box, 3));
    });

    it('ignores the music completely when Audio Reactive is off', () => {
      const off = makeVfxData('aurora-mist', { audioReactive: false });
      expect(auroraMistPuffs(off, box, 3, loudAudio)).toEqual(auroraMistPuffs(off, box, 3));
      // Sensitivity is the strength of the reaction, so it changes the picture
      // only while the switch is on.
      const soft = makeVfxData('aurora-mist', { sensitivity: 0.1 });
      const hard = makeVfxData('aurora-mist', { sensitivity: 2 });
      expect(totalAlpha(auroraMistPuffs(hard, box, 3, loudAudio))).toBeGreaterThan(totalAlpha(auroraMistPuffs(soft, box, 3, loudAudio)));
    });

    it('keeps the palette in one cool family', () => {
      const data = makeVfxData('aurora-mist');
      const palette = auroraMistPalette(data);
      expect(palette).toHaveLength(3);
      const base = hexToHsl(data.color).h;
      for (const hex of palette) {
        const { h, s } = hexToHsl(hex);
        expect(s).toBeLessThanOrEqual(0.78);
        const turn = Math.min(Math.abs(h - base), 360 - Math.abs(h - base));
        expect(turn).toBeLessThan(70);
      }
      // The three sheets are not the same colour, or there is no depth.
      expect(new Set(palette).size).toBe(3);
    });

    it('clamps a hand-edited VFX payload', () => {
      const repaired = repairVfxData({ kind: 'nope', intensity: 99, density: -4, color: 'red', seed: -1 });
      expect(repaired.kind).toBe('stardust');
      expect(repaired.intensity).toBe(2);
      expect(repaired.density).toBe(0);
      expect(repaired.color).toBe('#ffe9c4');
      expect(repaired.seed).toBeGreaterThanOrEqual(0);
    });
  });

  it('writes rgba with a clamped alpha', () => {
    expect(withAlpha('#ff0000', 0.5)).toBe('rgba(255,0,0,0.500)');
    expect(withAlpha('#fff', 2)).toBe('rgba(255,255,255,1.000)');
  });

  describe('scene rendering', () => {
    const comp = compOf('16:9');
    const audio = { time: 0, rms: 0.3, energy: 0.4, bass: 0.6, mid: 0.3, treble: 0.2, bassPulse: 0.5, beat: 0, bands: [], progress: 0.1 };

    function sceneWith(layer: VfxLayer) {
      const { calls, ctx } = styleCtx();
      renderScene(ctx, {
        layers: [layer],
        comp,
        time: 2,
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

    it('paints a visible VFX layer and nothing when it is hidden', () => {
      const layer = createVfxLayer('stardust', comp);
      // `renderScene` always paints the solid base, so the baseline is one fill.
      expect(painted(sceneWith(layer))).toBeGreaterThan(10);
      expect(painted(sceneWith({ ...layer, visible: false }))).toBe(1);
    });

    it('honours the layer timeline range', () => {
      const layer = { ...createVfxLayer('aurora-mist', comp), start: 5, end: 10 };
      expect(painted(sceneWith(layer))).toBe(1);
    });

    it('draws in z order, so a foreground effect sits over the visualizer', () => {
      const background = createDefaultLayers('16:9').find((layer) => layer.type === 'background-image')! as Layer;
      const visualizer = createDefaultLayers('16:9').find((layer) => layer.type === 'visualizer')! as Layer;
      const vfx = createVfxLayer('lens-flare', comp);
      const order = sortLayers([vfx, visualizer, background]).map((layer) => layer.type);
      expect(order.indexOf('vfx') > order.indexOf('visualizer')).toBe(true);
    });
  });
});

// ── projects ───────────────────────────────────────────────────────────────

describe('v3 — project persistence', () => {
  it('round-trips a project with VFX layers and colour settings', () => {
    const project = createProject('Gate 1');
    const layers: Layer[] = [
      ...project.layers,
      createVfxLayer('stardust', compOf('16:9'), project.layers, { id: 'vfx-a' }),
      createVfxLayer('aurora-mist', compOf('16:9'), project.layers, { id: 'vfx-b' }),
    ];
    const withVfx = {
      ...project,
      layers: layers.map((layer) =>
        layer.type === 'visualizer'
          ? { ...layer, data: { ...layer.data, colorRender: 'iridescent' as const, colorSaturation: 0.5 } }
          : layer,
      ),
    };
    const parsed = parseProject(serializeProject(withVfx));
    expect(parsed.project).not.toBeNull();
    const round = parsed.project!;
    const vfxLayers = round.layers.filter((layer) => layer.type === 'vfx');
    expect(vfxLayers).toHaveLength(2);
    const visualizer = round.layers.find((layer) => layer.type === 'visualizer')!;
    if (visualizer.type === 'visualizer') {
      expect(visualizer.data.colorRender).toBe('iridescent');
      expect(visualizer.data.colorSaturation).toBe(0.5);
    }
  });

  it('upgrades a v3 file without changing what it draws', () => {
    const project = createProject('v3 file');
    const legacy = JSON.parse(serializeProject(project)) as Record<string, unknown>;
    legacy.schemaVersion = 3;
    const { project: migrated, report } = migrateProject(legacy);
    expect(report.steps.some((step) => step.includes('v3 → v4'))).toBe(true);
    expect(migrated!.schemaVersion).toBe(4);
    // No VFX layer is invented and no colour mode is switched on.
    for (const layer of migrated!.layers as Layer[]) {
      if (layer.type === 'visualizer') expect(layer.data.colorRender).toBeUndefined();
    }
    expect((migrated!.layers as Layer[]).some((layer) => layer.type === 'vfx')).toBe(false);
  });

  it('repairs a VFX layer written by hand', () => {
    const repaired = repairLayer({
      id: 'x',
      name: 'Dust',
      type: 'vfx',
      visible: true,
      locked: false,
      z: 20,
      start: 0,
      end: 0,
      blend: 'lighter',
      transform: { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 1 },
      data: { kind: 'lens-flare', intensity: 'high' },
    })!;
    expect(repaired.type).toBe('vfx');
    if (repaired.type === 'vfx') {
      expect(repaired.data.kind).toBe('lens-flare');
      expect(repaired.data.intensity).toBeCloseTo(0.9);
      expect(repaired.data.color).toBe('#fff1d6');
    }
  });
});
