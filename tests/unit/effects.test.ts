import { describe, expect, it } from 'vitest';
import {
  cameraAt,
  grainTile,
  mulberry32,
  particleCount,
  particles,
  rainDropCount,
  rainDrops,
  seedFromName,
  snowFlakeCount,
  snowFlakes,
} from '../../src/core/render/effects';
import { defaultEffects } from '../../src/core/scene/defaults';
import type { CompSize } from '../../src/core/scene/defaults';

const comp: CompSize = { width: 1920, height: 1080 };

const rainOn = () => ({ ...defaultEffects().rain, enabled: true, density: 200 });
const snowOn = () => ({ ...defaultEffects().snow, enabled: true, density: 150 });
const particlesOn = () => ({ ...defaultEffects().particles, enabled: true, count: 80 });

describe('deterministic PRNG', () => {
  it('mulberry32 repeats its sequence for one seed and differs across seeds', () => {
    const a = mulberry32(1234);
    const b = mulberry32(1234);
    const c = mulberry32(4321);
    const seqA = [a(), a(), a(), a()];
    const seqB = [b(), b(), b(), b()];
    const seqC = [c(), c(), c(), c()];
    expect(seqB).toEqual(seqA);
    expect(seqC).not.toEqual(seqA);
    expect(seqA.every((value) => value >= 0 && value < 1)).toBe(true);
  });

  it('hashes template names stably', () => {
    expect(seedFromName('NÓTT')).toBe(seedFromName('NÓTT'));
    expect(seedFromName('NÓTT')).not.toBe(seedFromName('NEON'));
  });
});

describe('rain', () => {
  it('counts drops from density and composition width', () => {
    expect(rainDropCount(rainOn(), comp)).toBe(Math.round((200 * 1920) / 1000));
    expect(rainDropCount({ ...rainOn(), enabled: false }, comp)).toBe(0);
  });

  it('draws the same frame for the same seed and time, and moves with time', () => {
    const config = rainOn();
    const first = rainDrops(3.2, comp, config, 99);
    const again = rainDrops(3.2, comp, config, 99);
    const later = rainDrops(3.5, comp, config, 99);
    const otherSeed = rainDrops(3.2, comp, config, 100);
    expect(again).toEqual(first);
    expect(later[0].y).not.toBeCloseTo(first[0].y, 3);
    expect(otherSeed[0].x).not.toBeCloseTo(first[0].x, 3);
    for (const drop of first) {
      expect(Number.isFinite(drop.x)).toBe(true);
      expect(drop.alpha).toBeGreaterThanOrEqual(0);
      expect(drop.alpha).toBeLessThanOrEqual(1);
    }
  });

  it('wraps drops so a late time is still on screen', () => {
    const drops = rainDrops(3600, comp, rainOn(), 7);
    expect(drops.every((drop) => drop.y >= -comp.height * 0.06 && drop.y <= comp.height * 1.06)).toBe(true);
  });
});

describe('snow and particles', () => {
  it('keeps counts bounded and positions inside the frame', () => {
    expect(snowFlakeCount(snowOn(), comp)).toBeGreaterThan(0);
    const flakes = snowFlakes(5, comp, snowOn(), 11);
    expect(flakes).toHaveLength(snowFlakeCount(snowOn(), comp));
    expect(flakes.every((flake) => flake.y >= -12 && flake.y <= comp.height + 12)).toBe(true);
    expect(particleCount(particlesOn())).toBe(80);
  });

  it('is deterministic and reacts to bass only when reactive > 0', () => {
    const config = particlesOn();
    expect(particles(2, comp, config, 5, 0)).toEqual(particles(2, comp, config, 5, 0));
    const quiet = particles(2, comp, config, 5, 0);
    const loud = particles(2, comp, config, 5, 1);
    expect(loud[0].size).toBeGreaterThan(quiet[0].size);
    const inert = particles(2, comp, { ...config, reactive: 0 }, 5, 1);
    expect(inert[0].size).toBeCloseTo(quiet[0].size, 6);
  });
});

describe('grain', () => {
  it('produces a seed-dependent tile that repeats exactly', () => {
    const a = grainTile(42, 32);
    const b = grainTile(42, 32);
    const c = grainTile(43, 32);
    expect(a.length).toBe(32 * 32 * 4);
    expect([...b]).toEqual([...a]);
    expect([...c]).not.toEqual([...a]);
    expect(a[3]).toBe(255);
  });
});

describe('camera', () => {
  const base = defaultEffects();

  it('zooms from zoomFrom to zoomTo across the video', () => {
    const effects = { ...base, kenBurns: { ...base.kenBurns, enabled: true, zoomFrom: 1.0, zoomTo: 1.2, panX: 0, panY: 0 } };
    expect(cameraAt(effects, comp, 100, 0).scale).toBeCloseTo(1, 5);
    expect(cameraAt(effects, comp, 100, 50).scale).toBeCloseTo(1.1, 5);
    expect(cameraAt(effects, comp, 100, 100).scale).toBeCloseTo(1.2, 5);
  });

  it('pans symmetrically and adds bass-reactive zoom', () => {
    const effects = { ...base, kenBurns: { ...base.kenBurns, enabled: true, zoomFrom: 1, zoomTo: 1, panX: 0.2, panY: 0 } };
    expect(cameraAt(effects, comp, 10, 0).x).toBeCloseTo(-0.1 * comp.width, 4);
    expect(cameraAt(effects, comp, 10, 10).x).toBeCloseTo(0.1 * comp.width, 4);
    const reactive = { ...effects, reactiveZoom: { enabled: true, amount: 1 } };
    expect(cameraAt(reactive, comp, 10, 5, 0).scale).toBeCloseTo(1, 6);
    expect(cameraAt(reactive, comp, 10, 5, 1).scale).toBeCloseTo(1.12, 6);
  });
});
