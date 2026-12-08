import { describe, expect, it, vi } from 'vitest';
import { silentFrame, type VisualizerFrame } from '../../src/core/visualizer/frame';
import { drawVisualizer } from '../../src/core/visualizer/draw';
import { DEFAULT_VISUALIZER, createDefaultLayers } from '../../src/core/scene/defaults';
import { TEMPLATES, applyTemplate } from '../../src/core/scene/templates';
import { createProject } from '../../src/core/project/types';
import { repairVisualizer } from '../../src/core/project/migrations';
import type { VisualizerConfig } from '../../src/core/scene/types';
import {
  BAR_DIRECTION_IDS,
  COLOR_MODE_IDS,
  GEOMETRY_IDS,
  MOTION_STYLE_IDS,
  PALETTES,
  PALETTE_IDS,
  RENDER_MATRIX,
  RENDER_STYLE_IDS,
  V2_PRESETS,
  clampRenderStyle,
  clampPalette,
  classicPresets,
  isVisualizerV2,
  premiumPresets,
  stylesFor,
} from '../../src/core/visualizer/v2/types';
import { modulateBars, motionProfile, shapeShift } from '../../src/core/visualizer/v2/motion';
import { mixHex, rampOffset, rampStops, sampleRamp } from '../../src/core/visualizer/v2/color';
import { drawVisualizerV2, v2Settings } from '../../src/core/visualizer/v2/draw';

// ── helpers ────────────────────────────────────────────────────────────────

/** Deterministic stand-in for an FFT frame: a bass-heavy decay plus ripples. */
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
    geometry: 'circular',
    renderStyle: 'bar',
    motionStyle: 'serene',
    palette: 'aurora',
    colorMode: 'gradient',
    ...patch,
  };
}

/**
 * Minimal 2D context that records what was drawn — operation names *and* their
 * coordinates, rounded to a tenth of a pixel, so two motion styles that draw the
 * same number of units at different sizes are still told apart.
 */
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

/** Pixel-paint calls only, so "nothing was drawn" is easy to assert. */
function painted(calls: string[]): number {
  return calls.filter((call) => call.startsWith('fill(') || call.startsWith('stroke(') || call.startsWith('fillRect(')).length;
}

const RECT = { x: -500, y: -180, w: 1000, h: 360 };

// ── WO-01 / WO-02: the matrix ──────────────────────────────────────────────

describe('visualizer v2 — geometry and render style matrix', () => {
  it('ships the seven V2 geometries plus the two V2.2 cutting-edge ones', () => {
    expect(GEOMETRY_IDS).toEqual(['circular', 'elliptical', 'linear', 'mirror', 'ribbon', 'liquid', 'tunnel', 'arc', 'perspective']);
  });

  it('ships the six original render styles, three V2.1 premium ones, and V2.2 glass-blade', () => {
    expect(RENDER_STYLE_IDS).toEqual([
      'bar',
      'rounded-bar',
      'block',
      'dot',
      'line',
      'filled-wave',
      'fine-bar',
      'spike',
      'thin-wave',
      'glass-blade',
    ]);
  });

  it('gives the four row/ring geometries every style', () => {
    for (const geometry of ['circular', 'elliptical'] as const) {
      expect(stylesFor(geometry)).toEqual(RENDER_STYLE_IDS);
    }
    // A row has no strands to braid, so thin-wave stays off it.
    for (const geometry of ['linear', 'mirror'] as const) {
      expect(stylesFor(geometry)).toEqual(RENDER_STYLE_IDS.filter((style) => style !== 'thin-wave'));
    }
  });

  it('limits ribbon and liquid to line, filled-wave and thin-wave', () => {
    expect(RENDER_MATRIX.ribbon).toEqual(['line', 'filled-wave', 'thin-wave']);
    expect(RENDER_MATRIX.liquid).toEqual(['line', 'filled-wave', 'thin-wave']);
  });

  it('limits tunnel to dot, line and filled-wave', () => {
    expect(RENDER_MATRIX.tunnel).toEqual(['dot', 'line', 'filled-wave']);
  });

  it('clamps an off-matrix style to the geometry’s first allowed one', () => {
    expect(clampRenderStyle('ribbon', 'bar')).toBe('line');
    expect(clampRenderStyle('tunnel', 'block')).toBe('dot');
    expect(clampRenderStyle('circular', 'dot')).toBe('dot');
  });

  it('draws every allowed combination without throwing', () => {
    const frame = frameAt(1.5);
    for (const geometry of GEOMETRY_IDS) {
      for (const style of stylesFor(geometry)) {
        const { ctx, calls } = recordingCtx();
        drawVisualizerV2(ctx, frame, v2Config({ geometry, renderStyle: style }), RECT);
        expect(calls.length, `${geometry} · ${style}`).toBeGreaterThan(0);
      }
    }
  });

  it('actually paints units (not just save/restore) for every combination', () => {
    const frame = frameAt(2.2);
    for (const geometry of GEOMETRY_IDS) {
      for (const style of stylesFor(geometry)) {
        const { ctx, calls } = recordingCtx();
        drawVisualizerV2(ctx, frame, v2Config({ geometry, renderStyle: style }), RECT);
        expect(painted(calls), `${geometry} · ${style}`).toBeGreaterThan(0);
      }
    }
  });

  it('keeps Circular and Elliptical free in width, height and rotation', () => {
    const settings = v2Settings(v2Config({ geometry: 'elliptical', radius: 0.4 }));
    expect(settings.geometry).toBe('elliptical');
    // The ring is the layer box itself: a wide box makes a wide ellipse.
    const wide = recordingCtx();
    drawVisualizerV2(wide.ctx, frameAt(1), v2Config({ geometry: 'elliptical' }), { x: -600, y: -100, w: 1200, h: 200 });
    const tall = recordingCtx();
    drawVisualizerV2(tall.ctx, frameAt(1), v2Config({ geometry: 'elliptical' }), { x: -100, y: -600, w: 200, h: 1200 });
    expect(wide.calls).not.toEqual(tall.calls);
  });

  it('honours the three bar directions', () => {
    for (const direction of BAR_DIRECTION_IDS) {
      const { ctx, calls } = recordingCtx();
      drawVisualizerV2(ctx, frameAt(1), v2Config({ direction }), RECT);
      expect(calls.length).toBeGreaterThan(0);
    }
  });
});

// ── WO-03: motion styles ──────────────────────────────────────────────────

describe('visualizer v2 — motion styles', () => {
  it('ships the six requested styles', () => {
    expect(MOTION_STYLE_IDS).toEqual(['serene', 'dreamy', 'bouncy', 'groovy', 'powerful', 'dramatic']);
  });

  it('is deterministic per time — same input, same field', () => {
    const frame = frameAt(3.25);
    for (const motionStyle of MOTION_STYLE_IDS) {
      const config = v2Config({ motionStyle });
      const profile = motionProfile(config);
      const a = modulateBars(frame.bars, frame, profile, { speed: 1, intensity: 1 });
      const b = modulateBars(frame.bars, frame, profile, { speed: 1, intensity: 1 });
      expect(Array.from(a)).toEqual(Array.from(b));
      const shiftA = shapeShift(profile, frame, 1);
      const shiftB = shapeShift(profile, frame, 1);
      expect(shiftA).toEqual(shiftB);
    }
  });

  it('gives every style a different shape at the same moment', () => {
    const frame = frameAt(2.4);
    const fields = MOTION_STYLE_IDS.map((motionStyle) => {
      const profile = motionProfile(v2Config({ motionStyle }));
      return Array.from(modulateBars(frame.bars, frame, profile, { speed: 1, intensity: 1 }));
    });
    for (let a = 0; a < fields.length; a += 1) {
      for (let b = a + 1; b < fields.length; b += 1) {
        const same = fields[a].every((value, index) => Math.abs(value - fields[b][index]) < 1e-9);
        expect(same, `${MOTION_STYLE_IDS[a]} vs ${MOTION_STYLE_IDS[b]}`).toBe(false);
      }
    }
  });

  it('makes Bar, Block and Dot drawings differ between motion styles', () => {
    const frame = frameAt(1.8);
    for (const style of ['bar', 'block', 'dot'] as const) {
      const drawn = MOTION_STYLE_IDS.map((motionStyle) => {
        const { ctx, calls } = recordingCtx();
        drawVisualizerV2(ctx, frame, v2Config({ geometry: 'linear', renderStyle: style, motionStyle }), RECT);
        return calls.join(',');
      });
      for (let a = 0; a < drawn.length; a += 1) {
        for (let b = a + 1; b < drawn.length; b += 1) {
          expect(drawn[a], `${style}: ${MOTION_STYLE_IDS[a]} vs ${MOTION_STYLE_IDS[b]}`).not.toBe(drawn[b]);
        }
      }
    }
  });

  it('does not differentiate only by amplitude (contrast and smoothing move too)', () => {
    const profiles = MOTION_STYLE_IDS.map((motionStyle) => motionProfile(v2Config({ motionStyle })));
    expect(new Set(profiles.map((profile) => profile.contrast)).size).toBeGreaterThan(3);
    expect(new Set(profiles.map((profile) => profile.smoothness)).size).toBeGreaterThan(3);
    expect(new Set(profiles.map((profile) => profile.trail)).size).toBeGreaterThan(3);
    expect(new Set(profiles.map((profile) => profile.layers)).size).toBeGreaterThan(1);
  });

  it('responds to speed and intensity deterministically', () => {
    const frame = frameAt(4.1);
    const profile = motionProfile(v2Config({ motionStyle: 'groovy' }));
    const slow = modulateBars(frame.bars, frame, profile, { speed: 0.5, intensity: 1 });
    const fast = modulateBars(frame.bars, frame, profile, { speed: 1.5, intensity: 1 });
    const loud = modulateBars(frame.bars, frame, profile, { speed: 0.5, intensity: 1.6 });
    expect(Array.from(slow)).not.toEqual(Array.from(fast));
    expect(Math.max(...Array.from(loud))).toBeGreaterThan(Math.max(...Array.from(slow)));
  });

  it('keeps a quiet bar short and lets a hit fill the slot and step past it (Reactive Polish 02)', () => {
    const profile = motionProfile(v2Config({ motionStyle: 'serene' }));
    const body = new Float32Array(72).fill(0.32);
    const hit = new Float32Array(72).fill(0.82);
    const quietFrame = { ...frameAt(2), bars: body, bass: 0.2, level: 0.1, peak: 0.32 };
    const loudFrame = { ...frameAt(2), bars: hit, bass: 0.95, level: 1, peak: 0.82 };
    const quiet = modulateBars(body, quietFrame, profile, { speed: 1, intensity: 1 });
    const loud = modulateBars(hit, loudFrame, profile, { speed: 1, intensity: 1 });
    const quietMax = Math.max(...Array.from(quiet));
    const loudMax = Math.max(...Array.from(loud));
    // A hit leaves the slot (unitReach turns that into a peak that protrudes)…
    expect(loudMax).toBeGreaterThan(1);
    // …while the same fill value in a quiet moment stays inside the lower half.
    expect(quietMax).toBeLessThan(0.55);
    expect(loudMax / quietMax).toBeGreaterThan(2);
    // The kick, not the sustained body, is what moves the shape.
    const noKick = modulateBars(body, { ...loudFrame, bass: 0 }, profile, { speed: 1, intensity: 1 });
    expect(Math.max(...Array.from(noKick))).toBeLessThan(quietMax * 1.6);
  });

  it('shapes the whole layer on a kick without ever leaving the renderer ceiling', () => {
    for (const motionStyle of MOTION_STYLE_IDS) {
      const profile = motionProfile(v2Config({ motionStyle }));
      for (const bass of [0, 0.4, 1]) {
        const frame = { ...frameAt(3.1), bass, level: bass, peak: bass };
        const shift = shapeShift(profile, frame, 1);
        expect(shift.scale).toBeGreaterThanOrEqual(1);
        expect(shift.scale).toBeLessThanOrEqual(1.15);
        const field = modulateBars(frame.bars, frame, profile, { speed: 1, intensity: 1 });
        for (const value of Array.from(field)) expect(value).toBeLessThanOrEqual(1.3 + 1e-6);
      }
    }
  });

  it('never produces NaN or a negative unit', () => {
    for (const motionStyle of MOTION_STYLE_IDS) {
      const profile = motionProfile(v2Config({ motionStyle }));
      const field = modulateBars(frameAt(2.2).bars, frameAt(2.2), profile, { speed: 1, intensity: 1.4 });
      for (const value of Array.from(field)) {
        expect(Number.isFinite(value)).toBe(true);
        expect(value).toBeGreaterThanOrEqual(0);
      }
    }
  });
});

// ── WO-04: colour ─────────────────────────────────────────────────────────

describe('visualizer v2 — dynamic colour', () => {
  it('ships the six classic palettes and the seven premium/iridescent ones, premium first', () => {
    expect(PALETTE_IDS).toEqual([
      'frost',
      'silk',
      'prism',
      'nova',
      'opal',
      'kinetix',
      'champagne',
      'aurora',
      'sunset',
      'ocean',
      'sakura',
      'inferno',
      'cosmic',
    ]);
    expect(COLOR_MODE_IDS).toEqual(['solid', 'gradient', 'cycle']);
  });

  it('keeps every premium palette white and low-chroma', () => {
    const chrome = (hex: string) => {
      const value = hex.replace('#', '');
      const [r, g, b] = [0, 2, 4].map((index) => parseInt(value.slice(index, index + 2), 16));
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      return { max, min, saturation: max === 0 ? 0 : (max - min) / max };
    };
    for (const id of ['frost', 'silk', 'prism', 'nova'] as const) {
      expect(PALETTES[id].premium).toBe(true);
      const stops = PALETTES[id].stops;
      // The ramp starts on white (or within a shade of it) and every stop stays
      // bright and nearly grey — the V2.1 ramps never get saturated.
      const first = chrome(stops[0]);
      expect(first.min).toBeGreaterThanOrEqual(0xf6);
      expect(first.saturation).toBeLessThanOrEqual(0.1);
      for (const stop of stops) {
        // Bright and nearly grey: the V2.1 ramps never get saturated.
        expect(chrome(stop).max).toBeGreaterThanOrEqual(0x9f);
        // A tinted stop is still pale: at most a third of the way to full chroma.
        expect(chrome(stop).saturation).toBeLessThanOrEqual(0.4);
      }
    }
  });

  it('interpolates between stops instead of jumping', () => {
    const stops = ['#000000', '#ffffff'];
    expect(mixHex('#000000', '#ffffff', 0.5).toLowerCase()).toBe('#808080');
    const near = sampleRamp(stops, 0.5);
    const next = sampleRamp(stops, 0.503);
    const parse = (hex: string) => [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16));
    const [r1, g1, b1] = parse(near);
    const [r2, g2, b2] = parse(next);
    expect(Math.abs(r1 - r2) + Math.abs(g1 - g2) + Math.abs(b1 - b2)).toBeLessThan(12);
  });

  it('wraps the ramp smoothly at the seam', () => {
    const stops = ['#ff0000', '#00ff00', '#0000ff'];
    const end = sampleRamp(stops, 0.999);
    const start = sampleRamp(stops, 0.001);
    const parse = (hex: string) => [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16));
    const a = parse(end);
    const b = parse(start);
    expect(Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])).toBeLessThan(20);
  });

  it('uses custom gradient stops when they are valid', () => {
    expect(rampStops(v2Config({ gradientStops: ['#111111', '#222222', '#333333'] }))).toEqual(['#111111', '#222222', '#333333']);
    expect(rampStops(v2Config({ gradientStops: ['nope', '#222222'] }))).toHaveLength(3);
  });

  it('cycles the palette over time smoothly and only in cycle mode', () => {
    const config = { colorMode: 'cycle' as const, cycleSpeed: 0.1 };
    expect(rampOffset(config, 0)).toBe(0);
    expect(rampOffset(config, 3)).toBeCloseTo(0.3, 6);
    expect(rampOffset({ colorMode: 'gradient', cycleSpeed: 0.4 }, 5)).toBe(0);
    const stops = ['#ff0000', '#00ff00', '#0000ff'];
    // A tenth of a second later the ramp has moved a little, not jumped.
    const parse = (hex: string) => [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16));
    const before = parse(sampleRamp(stops, rampOffset(config, 1) + 0.2));
    const after = parse(sampleRamp(stops, rampOffset(config, 1.1) + 0.2));
    const delta = Math.abs(before[0] - after[0]) + Math.abs(before[1] - after[1]) + Math.abs(before[2] - after[2]);
    expect(delta).toBeGreaterThan(0);
    expect(delta).toBeLessThan(30);
  });
});

// ── WO-06: presets and templates ──────────────────────────────────────────

describe('visualizer v2 — presets', () => {
  it('ships the six AE Audio Spectrum designs, four V2.1 premium designs, and eight classic looks', () => {
    expect(V2_PRESETS.map((preset) => preset.name)).toEqual([
      'CHROMA',
      'SPECTRA',
      'PULSE',
      'IRIS',
      'AE HORIZON',
      'AE CENTER',
      'AE RING',
      'AE ECLIPSE',
      'AE WAVE',
      'AE NEEDLE',
      'PURE',
      'SILK',
      'PRISM',
      'NOVA',
      'Soft Breathing',
      'Aurora Silk',
      'Idol Bounce',
      'City Groove',
      'Bass Impact',
      'Digital Beat',
      'Stardust',
      'Cinematic Rise',
    ]);
  });

  it('matches the four reference designs the work order asks for', () => {
    const byName = Object.fromEntries(V2_PRESETS.map((preset) => [preset.name, preset.config]));
    // PURE — Circular / Fine Bar · SILK — Multi-layer Thin Wave
    // PRISM — Elliptical / Rounded Bar · NOVA — Sharp Radial Spectrum
    expect([byName.PURE.geometry, byName.PURE.renderStyle, byName.PURE.motionStyle, byName.PURE.palette]).toEqual(['circular', 'fine-bar', 'serene', 'frost']);
    expect([byName.SILK.geometry, byName.SILK.renderStyle, byName.SILK.motionStyle, byName.SILK.palette]).toEqual(['ribbon', 'thin-wave', 'dreamy', 'silk']);
    expect([byName.PRISM.geometry, byName.PRISM.renderStyle, byName.PRISM.motionStyle, byName.PRISM.palette]).toEqual(['elliptical', 'rounded-bar', 'bouncy', 'prism']);
    expect([byName.NOVA.geometry, byName.NOVA.renderStyle, byName.NOVA.motionStyle, byName.NOVA.palette]).toEqual(['circular', 'spike', 'dramatic', 'nova']);
    expect(premiumPresets().map((preset) => preset.id)).toEqual(['pure', 'silk', 'prism', 'nova']);
    expect(classicPresets()).toHaveLength(8);
  });

  it('draws every preset end to end without throwing', () => {
    const frame = frameAt(1.4);
    for (const preset of V2_PRESETS) {
      const { ctx, calls } = recordingCtx();
      drawVisualizerV2(ctx, frame, v2Config({ ...preset.config, smoothing: 0 }) as VisualizerConfig, RECT);
      expect(painted(calls), preset.name).toBeGreaterThan(0);
    }
  });

  it('draws the premium styles with hairline strokes, not fat ones', () => {
    const frame = frameAt(2.6, 160);
    const widths: number[] = [];
    const { ctx } = recordingCtx();
    // The recording context keeps `lineWidth` as a plain property.
    const probe = ctx as unknown as { lineWidth: number };
    for (const style of ['fine-bar', 'spike', 'thin-wave'] as const) {
      drawVisualizerV2(ctx, frame, v2Config({ geometry: style === 'thin-wave' ? 'ribbon' : 'circular', renderStyle: style, lineThickness: 0.5 }), RECT);
      widths.push(probe.lineWidth);
    }
    // Every premium style leaves a stroke in the 0.6–3.4 px band of a 1080p frame.
    for (const width of widths) {
      expect(width).toBeGreaterThanOrEqual(0.5);
      expect(width).toBeLessThanOrEqual(3.4);
    }
  });

  it('gives every preset a valid geometry, style, motion and palette', () => {
    for (const preset of V2_PRESETS) {
      const config = preset.config;
      expect(GEOMETRY_IDS).toContain(config.geometry);
      expect(RENDER_STYLE_IDS).toContain(config.renderStyle);
      expect(MOTION_STYLE_IDS).toContain(config.motionStyle);
      expect(PALETTE_IDS).toContain(config.palette);
      expect(stylesFor(config.geometry as never)).toContain(config.renderStyle);
    }
  });

  it('matches the four-word specification of each preset', () => {
    const byName = Object.fromEntries(V2_PRESETS.map((preset) => [preset.name, preset.config]));
    // V2.1 (WO-06): the eight Classic presets keep their shape and motion
    // character; the render unit and the palette are the corrected parts.
    expect([byName['Soft Breathing'].geometry, byName['Soft Breathing'].renderStyle, byName['Soft Breathing'].motionStyle, byName['Soft Breathing'].palette]).toEqual(['elliptical', 'fine-bar', 'serene', 'silk']);
    expect([byName['Aurora Silk'].geometry, byName['Aurora Silk'].renderStyle, byName['Aurora Silk'].motionStyle, byName['Aurora Silk'].palette]).toEqual(['ribbon', 'thin-wave', 'dreamy', 'prism']);
    expect([byName['Idol Bounce'].geometry, byName['Idol Bounce'].renderStyle, byName['Idol Bounce'].motionStyle, byName['Idol Bounce'].palette]).toEqual(['elliptical', 'rounded-bar', 'bouncy', 'sakura']);
    expect([byName['City Groove'].geometry, byName['City Groove'].renderStyle, byName['City Groove'].motionStyle, byName['City Groove'].palette]).toEqual(['mirror', 'fine-bar', 'groovy', 'sunset']);
    expect([byName['Bass Impact'].geometry, byName['Bass Impact'].renderStyle, byName['Bass Impact'].motionStyle, byName['Bass Impact'].palette]).toEqual(['elliptical', 'spike', 'powerful', 'inferno']);
    expect([byName['Digital Beat'].geometry, byName['Digital Beat'].renderStyle, byName['Digital Beat'].motionStyle, byName['Digital Beat'].palette]).toEqual(['linear', 'dot', 'bouncy', 'cosmic']);
    expect([byName['Stardust'].geometry, byName['Stardust'].renderStyle, byName['Stardust'].motionStyle, byName['Stardust'].palette]).toEqual(['elliptical', 'dot', 'dreamy', 'nova']);
    expect([byName['Cinematic Rise'].geometry, byName['Cinematic Rise'].renderStyle, byName['Cinematic Rise'].motionStyle, byName['Cinematic Rise'].palette]).toEqual(['tunnel', 'line', 'dramatic', 'prism']);
  });

  it('draws every Classic preset with a V2.1 unit, a low-chroma ramp and almost no echo', () => {
    const chrome = (hex: string) => {
      const value = hex.replace('#', '');
      const [r, g, b] = [0, 2, 4].map((index) => parseInt(value.slice(index, index + 2), 16));
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      return { max, min, saturation: max === 0 ? 0 : (max - min) / max };
    };
    const v21Units = ['fine-bar', 'spike', 'thin-wave', 'rounded-bar', 'dot', 'line'];
    for (const preset of classicPresets()) {
      // No fat bars, blocks or filled ribbons: the catalog is hairline or refined.
      expect(v21Units, preset.name).toContain(preset.config.renderStyle);
      expect(preset.config.trail ?? 0, preset.name).toBeLessThanOrEqual(0.1);
      // Its ramp is the palette when it names one, or its own pale stops.
      const stops = preset.config.gradientStops ?? PALETTES[clampPalette(preset.config.palette)].stops;
      for (const stop of stops) {
        expect(chrome(stop).max, `${preset.name} ${stop}`).toBeGreaterThanOrEqual(0xaf);
        expect(chrome(stop).saturation, `${preset.name} ${stop}`).toBeLessThanOrEqual(0.4);
      }
    }
  });

  it('keeps a legacy preset value on every V2 preset', () => {
    for (const preset of V2_PRESETS) expect(preset.config.preset).toBeTruthy();
  });
});

describe('visualizer v2 — templates keep working', () => {
  it('still ships eight templates with their names and legacy presets', () => {
    expect(TEMPLATES).toHaveLength(8);
    for (const template of TEMPLATES) {
      const result = applyTemplate(createProject('T', '16:9'), template);
      const layer = result.layers.find((item) => item.type === 'visualizer');
      expect(layer?.type).toBe('visualizer');
      if (layer?.type === 'visualizer') {
        expect(layer.data.preset).toBeTruthy();
        expect(layer.data.color1).toBe(template.visualizer.color1);
        // Every template now carries a V2 look …
        expect(isVisualizerV2(layer.data)).toBe(true);
        // … that the matrix allows.
        expect(stylesFor(layer.data.geometry as never)).toContain(layer.data.renderStyle);
      }
    }
  });

  it('starts new default projects on AE HORIZON while leaving legacy configs on the legacy renderer', () => {
    const layers = createDefaultLayers('16:9');
    const visualizer = layers.find((layer) => layer.type === 'visualizer');
    expect(visualizer?.type).toBe('visualizer');
    if (visualizer?.type === 'visualizer') {
      expect(isVisualizerV2(visualizer.data)).toBe(true);
      expect(visualizer.data.shader).toBe('ae-horizon');
      expect(visualizer.data.geometry).toBe('mirror');
    }
    expect(isVisualizerV2({ ...DEFAULT_VISUALIZER })).toBe(false);
  });

  it('draws every AE Audio Spectrum overlay mode deterministically without painting background fills', () => {
    const frame = frameAt(2.1);
    for (const shader of ['ae-horizon', 'ae-center', 'ae-ring', 'ae-eclipse', 'ae-wave', 'ae-needle'] as const) {
      const a = recordingCtx();
      const b = recordingCtx();
      drawVisualizerV2(a.ctx, frame, v2Config({ shader, geometry: 'mirror' }), RECT);
      drawVisualizerV2(b.ctx, frame, v2Config({ shader, geometry: 'mirror' }), RECT);
      expect(painted(a.calls), shader).toBeGreaterThan(0);
      expect(a.calls.some((call) => call.startsWith('fillRect(')), shader).toBe(false);
      expect(a.calls, shader).toEqual(b.calls);
    }
  });
});

// ── WO-05/WO-07: routing and compatibility ────────────────────────────────

describe('visualizer v2 — routing', () => {
  it('sends a V2 layer to the V2 renderer and a legacy layer to the old one', () => {
    const v2 = recordingCtx();
    drawVisualizer(v2.ctx, frameAt(1), v2Config(), RECT);
    const legacy = recordingCtx();
    drawVisualizer(legacy.ctx, frameAt(1), { ...DEFAULT_VISUALIZER }, RECT);
    // The legacy linear preset fills columns; V2 builds its own unit paths.
    expect(v2.calls).not.toEqual(legacy.calls);
    expect(legacy.calls.some((call) => call.startsWith('fillRect('))).toBe(true);
    expect(v2.calls.some((call) => call.startsWith('fill('))).toBe(true);
  });

  it('never draws a V2 layer whose preset is off', () => {
    const { ctx, calls } = recordingCtx();
    drawVisualizer(ctx, frameAt(1), v2Config({ preset: 'off' }), RECT);
    expect(calls).toEqual([]);
  });

  it('survives an empty frame and a zero-sized box', () => {
    const { ctx } = recordingCtx();
    drawVisualizerV2(ctx, silentFrame(0, 0), v2Config(), { x: 0, y: 0, w: 0, h: 0 });
    drawVisualizerV2(ctx, silentFrame(0, 0), v2Config(), RECT);
  });
});

describe('visualizer v2 — stored data repair', () => {
  it('keeps a legacy config byte-for-byte compatible', () => {
    const stored = { ...DEFAULT_VISUALIZER, glow: 0.2 };
    const repaired = repairVisualizer(stored);
    expect(repaired.geometry).toBeUndefined();
    expect(repaired.renderStyle).toBeUndefined();
    expect(repaired.glow).toBe(0.2);
  });

  it('clamps a hand-edited V2 config into range', () => {
    const repaired = repairVisualizer({
      ...DEFAULT_VISUALIZER,
      geometry: 'ribbon',
      renderStyle: 'bar',
      motionStyle: 'nope',
      palette: 'nope',
      intensity: 99,
      speed: -3,
      layerCount: 12,
      trail: 4,
      gradientStops: ['#fff', 'not-a-colour', '#123456'],
    });
    expect(repaired.geometry).toBe('ribbon');
    expect(repaired.renderStyle).toBe('line');
    expect(repaired.motionStyle).toBe('serene');
    expect(repaired.palette).toBe('aurora');
    expect(repaired.intensity).toBe(3);
    expect(repaired.speed).toBe(0.05);
    expect(repaired.layerCount).toBe(4);
    expect(repaired.trail).toBe(1);
    expect(repaired.gradientStops).toEqual(['#fff', '#123456']);
  });

  it('drops an unknown geometry so the layer stays on the legacy engine', () => {
    const repaired = repairVisualizer({ ...DEFAULT_VISUALIZER, geometry: 'spiral', renderStyle: 'bar' });
    expect(repaired.geometry).toBeUndefined();
    expect(repaired.renderStyle).toBeUndefined();
    expect(isVisualizerV2(repaired)).toBe(false);
  });
});
