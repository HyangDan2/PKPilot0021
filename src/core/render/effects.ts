/**
 * Visual effects engine (B-05).
 *
 * Everything here is a pure function of `(time, seed, config)` — no accumulated
 * particle state, no `Math.random()`. The preview and the Phase C offline
 * renderer therefore produce the same frame for the same time and seed.
 *
 * Positions are analytic: a drop/flake wraps with `fract(y0 + t·speed/H)`, so
 * jumping the playhead forward or rendering frames out of order is safe.
 */

import type { CompSize } from '../scene/defaults';
import type { EffectsConfig, ParticleEffect, RainEffect, SnowEffect } from '../scene/types';

export interface EffectPoint {
  x: number;
  y: number;
  size: number;
  alpha: number;
}

export interface RainDrop {
  x: number;
  y: number;
  length: number;
  alpha: number;
  width: number;
}

/** Deterministic 32-bit hash → 0…1, independent of call order. */
export function unit(seed: number, index: number, salt: number): number {
  let x = (seed ^ Math.imul(index + 1, 0x9e3779b1) ^ Math.imul(salt + 1, 0x85ebca77)) >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b) >>> 0;
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

/** mulberry32 — the reference PRNG for effect seeds (tests pin its output). */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Hashes a template/seed name to a stable seed number. */
export function seedFromName(name: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < name.length; i += 1) {
    hash ^= name.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

const fract = (value: number) => value - Math.floor(value);

export function rainDropCount(config: RainEffect, comp: CompSize): number {
  if (!config.enabled) return 0;
  return Math.min(700, Math.max(0, Math.round((config.density * comp.width) / 1000)));
}

export function rainDrops(time: number, comp: CompSize, config: RainEffect, seed: number): RainDrop[] {
  const count = rainDropCount(config, comp);
  if (!count) return [];
  const drops: RainDrop[] = [];
  const speedScale = Math.max(0.05, config.speed) / 1080;
  for (let i = 0; i < count; i += 1) {
    const x0 = unit(seed, i, 1);
    const y0 = unit(seed, i, 2);
    const lengthRatio = 0.014 + unit(seed, i, 3) * 0.05;
    const speed = config.speed * (0.55 + unit(seed, i, 4) * 0.9) * speedScale;
    const length = comp.height * lengthRatio;
    const span = comp.height + length;
    const travel = fract(y0 + (time * speed) / Math.max(1, comp.height)) * span - length;
    drops.push({
      x: x0 * comp.width,
      y: travel,
      length,
      width: 1.5 + unit(seed, i, 5) * 1.9,
      alpha: config.opacity * (0.4 + unit(seed, i, 6) * 0.6),
    });
  }
  return drops;
}

export function snowFlakeCount(config: SnowEffect, comp: CompSize): number {
  if (!config.enabled) return 0;
  return Math.min(900, Math.max(0, Math.round((config.density * comp.width) / 1000)));
}

export function snowFlakes(time: number, comp: CompSize, config: SnowEffect, seed: number): EffectPoint[] {
  const count = snowFlakeCount(config, comp);
  if (!count) return [];
  const flakes: EffectPoint[] = [];
  for (let i = 0; i < count; i += 1) {
    const speed = (28 + unit(seed, i, 2) * 96) * Math.max(0.1, config.speed);
    const y = fract(unit(seed, i, 1) + (time * speed) / Math.max(1, comp.height)) * (comp.height + 20) - 10;
    const phase = unit(seed, i, 3) * Math.PI * 2;
    const sway = Math.sin(time * (0.35 + unit(seed, i, 4) * 0.9) + phase) * config.drift;
    const x = unit(seed, i, 5) * comp.width + sway;
    flakes.push({
      x,
      y,
      size: config.size * (0.45 + unit(seed, i, 6) * 1.1),
      alpha: config.opacity * (0.35 + unit(seed, i, 7) * 0.65),
    });
  }
  return flakes;
}

export function particleCount(config: ParticleEffect): number {
  if (!config.enabled) return 0;
  return Math.min(700, Math.max(0, Math.round(config.count)));
}

/** Slow floating dust/stars; `bass` (0…1) scales size and alpha when reactive. */
export function particles(
  time: number,
  comp: CompSize,
  config: ParticleEffect,
  seed: number,
  bass = 0,
): EffectPoint[] {
  const count = particleCount(config);
  if (!count) return [];
  const points: EffectPoint[] = [];
  const react = Math.max(0, Math.min(1, config.reactive)) * Math.max(0, Math.min(1, bass));
  for (let i = 0; i < count; i += 1) {
    const speed = (4 + unit(seed, i, 2) * 22) * Math.max(0.05, config.speed);
    const y = fract(unit(seed, i, 1) + (time * speed) / Math.max(1, comp.height)) * comp.height;
    const phase = unit(seed, i, 3) * Math.PI * 2;
    const orbit = (0.02 + unit(seed, i, 4) * 0.12) * comp.width;
    const x = unit(seed, i, 5) * comp.width + Math.sin(time * (0.12 + unit(seed, i, 6) * 0.4) + phase) * orbit;
    const twinkle = 0.45 + 0.55 * Math.abs(Math.sin(time * (0.5 + unit(seed, i, 7) * 1.5) + phase));
    const boost = 1 + react * 1.8;
    points.push({
      x,
      y,
      size: config.size * (0.5 + unit(seed, i, 8) * 1.2) * boost,
      alpha: Math.min(1, 0.55 * twinkle * (1 + react * 0.9)),
    });
  }
  return points;
}

/**
 * Camera for Ken Burns and audio-reactive zoom.
 * `progress` is the position in the whole video; zoomFrom ≥ 1 avoids edge gaps.
 */
export function cameraAt(
  effects: Pick<EffectsConfig, 'kenBurns' | 'reactiveZoom'>,
  comp: CompSize,
  duration: number,
  time: number,
  bass = 0,
): { scale: number; x: number; y: number } {
  const progress = duration > 0 ? Math.min(1, Math.max(0, time / duration)) : 0;
  let scale = 1;
  let x = 0;
  let y = 0;
  if (effects.kenBurns.enabled) {
    const { zoomFrom, zoomTo, panX, panY } = effects.kenBurns;
    scale *= Math.max(0.5, zoomFrom + (zoomTo - zoomFrom) * progress);
    x += panX * comp.width * (progress - 0.5);
    y += panY * comp.height * (progress - 0.5);
  }
  if (effects.reactiveZoom.enabled) {
    scale *= 1 + Math.max(0, Math.min(1, bass)) * Math.max(0, effects.reactiveZoom.amount) * 0.12;
  }
  return { scale, x, y };
}

/**
 * Deterministic grain tile (RGBA). The renderer caches it as a canvas pattern;
 * tests read it directly to prove the seed is the only source of variation.
 */
export function grainTile(seed: number, size = 96): Uint8ClampedArray {
  const data = new Uint8ClampedArray(size * size * 4);
  const random = mulberry32(seed);
  for (let i = 0; i < size * size; i += 1) {
    const value = Math.round(random() * 255);
    const offset = i * 4;
    data[offset] = value;
    data[offset + 1] = value;
    data[offset + 2] = value;
    data[offset + 3] = 255;
  }
  return data;
}

/**
 * Grain tile surface.
 *
 * The tile is an image the pattern repeats, so it needs a canvas — and a canvas
 * is the one DOM thing the render path used to require. `OffscreenCanvas` (in a
 * worker, in the offline renderer) or an injected factory (the Node companion's
 * Skia surface) keeps grain identical in the preview and in the render, which is
 * what B-P2-08 asked for.
 */
export interface TileCanvasLike {
  width: number;
  height: number;
  getContext(type: '2d'): CanvasRenderingContext2D | null;
}

let tileCanvasFactory: ((width: number, height: number) => TileCanvasLike | null) | null = null;

/** Replaces the tile surface factory (headless renderers). */
export function setTileCanvasFactory(factory: ((width: number, height: number) => TileCanvasLike | null) | null): void {
  tileCanvasFactory = factory;
  grainCache.clear();
}

/**
 * An offscreen 2D surface, or null where the environment has no canvas at all.
 * The grain tile and the Aurora Mist sprite both need one; the factory the
 * companion installs gives them a Skia surface, the browser gets an
 * OffscreenCanvas (or a detached DOM canvas).
 */
export function createOffscreenSurface(width: number, height: number): TileCanvasLike | null {
  if (tileCanvasFactory) {
    try {
      return tileCanvasFactory(width, height);
    } catch {
      return null;
    }
  }
  if (typeof OffscreenCanvas !== 'undefined') {
    try {
      return new OffscreenCanvas(width, height) as unknown as TileCanvasLike;
    } catch {
      /* fall through to the DOM path */
    }
  }
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas as unknown as TileCanvasLike;
  }
  return null;
}

function createTileCanvas(size: number): TileCanvasLike | null {
  return createOffscreenSurface(size, size);
}

const grainCache = new Map<string, TileCanvasLike | null>();

function grainPattern(ctx: CanvasRenderingContext2D, seed: number): CanvasPattern | null {
  if (typeof ctx.createPattern !== 'function') return null;
  const key = String(seed);
  let tile = grainCache.get(key);
  if (tile === undefined) {
    const canvas = createTileCanvas(96);
    try {
      const tileCtx = canvas?.getContext('2d');
      if (!canvas || !tileCtx) {
        grainCache.set(key, null);
        return null;
      }
      const image = tileCtx.createImageData(96, 96);
      image.data.set(grainTile(seed, 96));
      tileCtx.putImageData(image, 0, 0);
      tile = canvas;
    } catch {
      tile = null;
    }
    grainCache.set(key, tile);
  }
  if (!tile) return null;
  return ctx.createPattern(tile as unknown as CanvasImageSource, 'repeat');
}

export interface EffectDrawInput {
  comp: CompSize;
  effects: EffectsConfig;
  time: number;
  duration: number;
  bass: number;
}

/** Draws the foreground effect stack over an already-rendered scene. */
export function drawEffects(ctx: CanvasRenderingContext2D, input: EffectDrawInput): void {
  const { comp, effects, time } = input;
  if (!effects) return;
  const seed = effects.seed >>> 0;

  if (effects.rain.enabled) {
    ctx.save();
    ctx.strokeStyle = effects.rain.color;
    ctx.lineCap = 'round';
    const angle = (effects.rain.angle * Math.PI) / 180;
    const dx = -Math.sin(angle);
    const dy = Math.cos(angle);
    const widthScale = Math.max(0.55, comp.width / 1920);
    for (const drop of rainDrops(time, comp, effects.rain, seed)) {
      ctx.globalAlpha = drop.alpha;
      ctx.lineWidth = drop.width * widthScale;
      ctx.beginPath();
      ctx.moveTo(drop.x, drop.y);
      ctx.lineTo(drop.x + dx * drop.length, drop.y + dy * drop.length);
      ctx.stroke();
    }
    ctx.restore();
  }

  if (effects.snow.enabled) {
    ctx.save();
    ctx.fillStyle = effects.snow.color;
    for (const flake of snowFlakes(time, comp, effects.snow, seed)) {
      ctx.globalAlpha = flake.alpha;
      ctx.beginPath();
      ctx.arc(flake.x, flake.y, Math.max(0.5, flake.size), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  if (effects.particles.enabled) {
    ctx.save();
    ctx.fillStyle = effects.particles.color;
    for (const point of particles(time, comp, effects.particles, seed, input.bass)) {
      ctx.globalAlpha = point.alpha;
      ctx.beginPath();
      ctx.arc(point.x, point.y, Math.max(0.4, point.size), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  if (effects.grain.enabled && effects.grain.amount > 0) {
    const pattern = grainPattern(ctx, seed);
    if (pattern) {
      ctx.save();
      // Jump the tile a whole tile at a time so the 24/30/60 fps cuts differ but
      // any single (seed, frame) pair repeats exactly.
      const step = Math.floor(time * 30);
      ctx.globalAlpha = Math.min(0.5, Math.max(0, effects.grain.amount));
      ctx.globalCompositeOperation = 'overlay';
      ctx.translate((step * 37) % 96, (step * 61) % 96);
      ctx.fillStyle = pattern;
      ctx.fillRect(-96, -96, comp.width + 192, comp.height + 192);
      ctx.restore();
    }
  }

  if (effects.vignette.enabled && effects.vignette.amount > 0) {
    const amount = Math.max(0, Math.min(1, effects.vignette.amount));
    const radius = Math.hypot(comp.width, comp.height) / 2;
    const gradient = ctx.createRadialGradient(
      comp.width / 2,
      comp.height / 2,
      radius * 0.42,
      comp.width / 2,
      comp.height / 2,
      radius * 1.02,
    );
    gradient.addColorStop(0, 'rgba(0,0,0,0)');
    gradient.addColorStop(1, effects.vignette.color);
    ctx.save();
    ctx.globalAlpha = amount;
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, comp.width, comp.height);
    ctx.restore();
  }

  if (effects.glow.enabled && effects.glow.amount > 0) {
    const amount = Math.max(0, Math.min(1, effects.glow.amount));
    const radius = Math.hypot(comp.width, comp.height) / 2;
    const gradient = ctx.createRadialGradient(
      comp.width / 2,
      comp.height / 2,
      radius * 0.05,
      comp.width / 2,
      comp.height / 2,
      radius * 0.95,
    );
    gradient.addColorStop(0, effects.glow.color);
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.save();
    ctx.globalAlpha = amount * 0.6;
    ctx.globalCompositeOperation = 'screen';
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, comp.width, comp.height);
    ctx.restore();
  }
}

/** Applies a partial patch to one effect group without mutating the config. */
export function patchEffect<K extends keyof EffectsConfig>(
  effects: EffectsConfig,
  key: K,
  patch: Partial<EffectsConfig[K]>,
): EffectsConfig {
  const current = effects[key];
  if (typeof current !== 'object' || current === null) return effects;
  return { ...effects, [key]: { ...current, ...patch } };
}

/** Enables the listed effect groups (templates start from a clean stack). */
export function enableEffects(effects: EffectsConfig, keys: Array<Exclude<keyof EffectsConfig, 'seed'>>): EffectsConfig {
  const draft = { ...effects } as unknown as Record<string, unknown>;
  for (const key of keys) {
    const group = draft[key];
    if (group && typeof group === 'object') draft[key] = { ...(group as Record<string, unknown>), enabled: true };
  }
  return draft as unknown as EffectsConfig;
}
