/**
 * VFX renderer (Gate 1 / TRACK 2, Phase 1).
 *
 * Three deterministic effects drawn inside a layer box. Every position is an
 * analytic function of `(seed, index, time)` — the same hash the Phase B effects
 * stack uses — so the preview canvas and the offline renderer produce identical
 * frames at the same moment, and jumping the playhead never leaves stale state.
 *
 * The functions that produce the particles/ghosts/bands are exported on their
 * own so the Unit tests can prove determinism without a canvas.
 */

import type { AudioAnalysis } from '../audio/analysis';
import type { VfxData, VfxKind } from '../scene/types';
import { mixHex } from '../visualizer/v2/color';
import { unit } from '../render/effects';

const TAU = Math.PI * 2;
const clamp = (value: number, min: number, max: number) => (value < min ? min : value > max ? max : value);
const clamp01 = (value: number) => clamp(value, 0, 1);
const fract = (value: number) => value - Math.floor(value);

export interface VfxBox {
  /** Local coordinates of the layer box: -w/2 … w/2. */
  w: number;
  h: number;
}

export interface VfxAudio {
  bass: number;
  mid: number;
  treble: number;
  level: number;
}

export const SILENT_AUDIO: VfxAudio = { bass: 0, mid: 0, treble: 0, level: 0 };

/** The audio the effects may react to, read from the shared analysis. */
export function vfxAudio(analysis: AudioAnalysis | null | undefined): VfxAudio {
  if (!analysis) return SILENT_AUDIO;
  return {
    bass: clamp01(analysis.bass ?? 0),
    mid: clamp01(analysis.mid ?? 0),
    treble: clamp01(analysis.treble ?? 0),
    level: clamp01(analysis.energy ?? 0),
  };
}

/** One 0…1 driver value per effect: what "the music is loud" means to it. */
function driverFor(kind: VfxKind, audio: VfxAudio): number {
  if (kind === 'stardust') return clamp01(audio.bass * 0.7 + audio.level * 0.3);
  if (kind === 'lens-flare') return clamp01(audio.treble * 0.6 + audio.bass * 0.4);
  return clamp01(audio.bass * 0.45 + audio.mid * 0.35 + audio.level * 0.2);
}

/** Deterministic 0…1 hash local to one effect field. */
function hash(data: VfxData, index: number, salt: number): number {
  return unit(data.seed >>> 0, index, salt);
}

// ── Stardust ───────────────────────────────────────────────────────────────

export interface DustParticle {
  x: number;
  y: number;
  size: number;
  alpha: number;
  color: string;
  /** 0…1 — the brightest grains get a four-point sparkle. */
  sparkle: number;
}

export function dustCount(data: VfxData, box: VfxBox): number {
  const widthFactor = clamp(box.w / 1920, 0.35, 1.6);
  return Math.round(clamp(data.density * 340 * widthFactor, 0, 460));
}

/**
 * Opacity of a grain by where it is in the box (FIX-05).
 *
 * A wrapped particle used to pop into existence on the opposite edge; fading it
 * out over the last 8% of the box and back in after the wrap makes the re-entry
 * read as drifting in rather than appearing.
 */
export function stardustEdgeFade(value: number): number {
  return clamp01(Math.min(value, 1 - value) / 0.08);
}

/**
 * Floating luminous grains. `direction` is the drift heading in degrees
 * (0 = right, 90 = down), `speed` their travel, `scale` their size.
 *
 * FIX-05 — the drift is measured in *box fractions per second*, so the same
 * Speed moves a grain the same fraction of the frame at 720p and at 4K (a real
 * motion instead of a sub-pixel crawl: at Speed 1 the field crosses the box in
 * about 17 seconds). A grain that leaves one edge fades out and fades back in on
 * the other, so the wrap never reads as a particle appearing out of nowhere.
 */
export function stardustParticles(data: VfxData, box: VfxBox, time: number, audio: VfxAudio = SILENT_AUDIO): DustParticle[] {
  const count = dustCount(data, box);
  if (!count) return [];
  const react = data.audioReactive ? clamp01(data.sensitivity * driverFor('stardust', audio)) : 0;
  const rad = (data.direction * Math.PI) / 180;
  const dx = Math.cos(rad);
  const dy = Math.sin(rad);
  // Box widths per second at Speed 1; `speed: 0` freezes the field exactly —
  // the slow sway is part of the drift, so it stops with it.
  const travel = data.speed * 0.06;
  const swayGain = clamp01(data.speed);
  const particles: DustParticle[] = [];
  // A grain is at full strength over the middle of the box and fades over the
  // last few percent before an edge, where it is about to wrap.
  const edgeFade = stardustEdgeFade;
  for (let i = 0; i < count; i += 1) {
    const baseX = hash(data, i, 1);
    const baseY = hash(data, i, 2);
    const phase = hash(data, i, 3) * TAU;
    const sway = Math.sin(TAU * (time * (0.06 + hash(data, i, 4) * 0.18) + phase)) * box.w * 0.02 * swayGain;
    // Wrap in the box so a grain that leaves one edge re-enters the other, and
    // so the field is a pure function of time (no accumulated state). The drift
    // is added in normalised coordinates and only then scaled by the box, which
    // is what makes the speed independent of the render resolution.
    const nx = fract(baseX + dx * travel * time);
    const ny = fract(baseY + dy * travel * time);
    const x = nx * box.w - box.w / 2 + sway;
    const y = ny * box.h - box.h / 2;
    const life = 0.5 + 0.5 * Math.sin(TAU * (time * (0.12 + hash(data, i, 5) * 0.3) + phase));
    const blend = hash(data, i, 6);
    const size = clamp(1.4 + hash(data, i, 7) * 2.4 + react * 1.8, 0.6, 8) * data.scale;
    const fade = edgeFade(nx) * edgeFade(ny);
    const alpha = clamp01(data.intensity * (0.16 + 0.5 * life) * (0.55 + 0.45 * hash(data, i, 8)) * (1 + react * 0.7) * fade);
    particles.push({
      x,
      y,
      size: size * (0.9 + react * 0.35),
      alpha,
      color: mixHex(data.color, data.color2, blend * 0.75),
      sparkle: hash(data, i, 9) > 0.86 ? clamp01(0.4 + react * 0.6) : 0,
    });
  }
  return particles;
}

// ── Lens Flare ─────────────────────────────────────────────────────────────

export interface FlareGhost {
  x: number;
  y: number;
  radius: number;
  alpha: number;
  color: string;
  ring: boolean;
}

export function flareGhostCount(data: VfxData): number {
  return Math.round(clamp(3 + data.density * 6, 0, 10));
}

/**
 * The optical ghost chain: discs and rings strung along the flare axis. The
 * axis turns with `direction` and drifts with `speed`; the core itself is drawn
 * separately by the renderer.
 */
export function lensFlareGhosts(data: VfxData, box: VfxBox, time: number, audio: VfxAudio = SILENT_AUDIO): FlareGhost[] {
  const count = flareGhostCount(data);
  if (!count) return [];
  const react = data.audioReactive ? clamp01(data.sensitivity * driverFor('lens-flare', audio)) : 0;
  const angle = ((data.direction + time * data.speed * 6) * Math.PI) / 180;
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const extent = Math.max(box.w, box.h) * 0.5 * data.scale;
  const ghosts: FlareGhost[] = [];
  for (let i = 0; i < count; i += 1) {
    const t = (i / Math.max(1, count - 1)) * 2.1 - 0.65; // -0.65 … 1.45 of the axis
    const jitter = (hash(data, i, 1) - 0.5) * 0.16;
    const radius = extent * (0.045 + hash(data, i, 2) * 0.13) * (1 + react * 0.3);
    const shimmer = 0.6 + 0.4 * Math.sin(TAU * (time * (0.15 + hash(data, i, 3) * 0.4) + hash(data, i, 4)));
    const alpha = clamp01(data.intensity * (0.12 + hash(data, i, 5) * 0.22) * shimmer * (1 + react * 0.6));
    ghosts.push({
      x: dx * extent * (t + jitter),
      y: dy * extent * (t + jitter),
      radius: Math.max(2, radius),
      alpha,
      color: i % 2 === 0 ? data.color : data.color2,
      ring: hash(data, i, 6) > 0.55,
    });
  }
  return ghosts;
}

// ── Aurora Mist ────────────────────────────────────────────────────────────

export interface MistBand {
  /** Vertical centre of the band, in local coordinates. */
  y: number;
  thickness: number;
  amplitude: number;
  phase: number;
  alpha: number;
  color: string;
  color2: string;
  flow: number;
}

export function mistBandCount(data: VfxData): number {
  return Math.round(clamp(3 + data.density * 7, 0, 10));
}

export function auroraBands(data: VfxData, box: VfxBox, _time: number, audio: VfxAudio = SILENT_AUDIO): MistBand[] {
  const count = mistBandCount(data);
  if (!count) return [];
  const react = data.audioReactive ? clamp01(data.sensitivity * driverFor('aurora-mist', audio)) : 0;
  const bands: MistBand[] = [];
  for (let i = 0; i < count; i += 1) {
    const t = count === 1 ? 0.5 : i / (count - 1);
    const y = -box.h * 0.42 + box.h * 0.84 * ((t + hash(data, i, 1) * 0.22) % 1);
    const thickness = box.h * (0.1 + hash(data, i, 2) * 0.16) * data.scale * (1 + react * 0.25);
    const alpha = clamp01(data.intensity * (0.1 + hash(data, i, 3) * 0.2) * (1 + react * 0.8));
    bands.push({
      y,
      thickness,
      amplitude: box.h * (0.02 + hash(data, i, 4) * 0.05) * data.scale,
      phase: hash(data, i, 5) * TAU,
      alpha,
      color: mixHex(data.color, data.color2, hash(data, i, 6) * 0.85),
      color2: mixHex(data.color2, data.color, hash(data, i, 7) * 0.5),
      flow: (data.direction / 360) * 2 + (hash(data, i, 8) - 0.5) * 0.4,
    });
  }
  return bands;
}

// ── drawing ────────────────────────────────────────────────────────────────

type Ctx = CanvasRenderingContext2D;

function hasGradient(ctx: Ctx): boolean {
  return typeof ctx.createLinearGradient === 'function' && typeof ctx.createRadialGradient === 'function';
}

function drawStardust(ctx: Ctx, data: VfxData, box: VfxBox, time: number, audio: VfxAudio): void {
  const particles = stardustParticles(data, box, time, audio);
  if (!particles.length) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const particle of particles) {
    if (hasGradient(ctx) && particle.size > 1.4) {
      const halo = ctx.createRadialGradient(particle.x, particle.y, 0, particle.x, particle.y, particle.size * 2.6);
      halo.addColorStop(0, withAlpha(particle.color, particle.alpha * 0.55));
      halo.addColorStop(1, withAlpha(particle.color, 0));
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(particle.x, particle.y, particle.size * 2.6, 0, TAU);
      ctx.fill();
    }
    ctx.fillStyle = withAlpha(particle.color, particle.alpha);
    ctx.beginPath();
    ctx.arc(particle.x, particle.y, particle.size, 0, TAU);
    ctx.fill();
    if (particle.sparkle > 0) {
      const arm = particle.size * 3.2 * particle.sparkle;
      ctx.strokeStyle = withAlpha(particle.color, particle.alpha * 0.8);
      ctx.lineWidth = Math.max(0.6, particle.size * 0.22);
      ctx.beginPath();
      ctx.moveTo(particle.x - arm, particle.y);
      ctx.lineTo(particle.x + arm, particle.y);
      ctx.moveTo(particle.x, particle.y - arm);
      ctx.lineTo(particle.x, particle.y + arm);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawLensFlare(ctx: Ctx, data: VfxData, box: VfxBox, time: number, audio: VfxAudio): void {
  const react = data.audioReactive ? clamp01(data.sensitivity * driverFor('lens-flare', audio)) : 0;
  const scale = Math.max(box.w, box.h) * 0.5 * data.scale;
  const pulse = 0.86 + 0.14 * Math.sin(TAU * time * (0.18 + data.speed * 0.14));
  const intensity = clamp01(data.intensity * pulse);
  const ang = (data.direction * Math.PI) / 180;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';

  // 1. Atmospheric bloom around the source.
  const core = Math.max(2.2, scale * 0.062 * (1 + react * 0.3));
  if (hasGradient(ctx)) {
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, core * 6);
    glow.addColorStop(0, withAlpha(data.color, intensity * 0.85));
    glow.addColorStop(0.18, withAlpha(data.color, intensity * 0.34));
    glow.addColorStop(0.5, withAlpha(data.color2, intensity * 0.1));
    glow.addColorStop(1, withAlpha(data.color2, 0));
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, core * 6, 0, TAU);
    ctx.fill();
  }

  // 2. The blown-out source itself: a white-hot centre with a coloured rim.
  ctx.fillStyle = withAlpha(mixHex(data.color, '#FFFFFF', 0.62), Math.min(1, intensity * 0.95));
  ctx.beginPath();
  ctx.arc(0, 0, core, 0, TAU);
  ctx.fill();

  // 3. Iris ring — the thin coloured diffraction ring a real lens shows.
  ctx.strokeStyle = withAlpha(data.color2, intensity * 0.22);
  ctx.lineWidth = Math.max(0.6, core * 0.1);
  ctx.beginPath();
  ctx.arc(0, 0, core * 1.9, 0, TAU);
  ctx.stroke();

  // 4. Anamorphic streak: a very flat radial gradient, so it fades at both ends
  //    and never reads as a painted bar.
  if (hasGradient(ctx)) {
    ctx.save();
    ctx.rotate(ang);
    ctx.scale(1, 0.028 + 0.012 * react);
    const streak = ctx.createRadialGradient(0, 0, 0, 0, 0, scale * (0.9 + react * 0.3));
    streak.addColorStop(0, withAlpha(data.color, intensity * 0.5));
    streak.addColorStop(0.35, withAlpha(data.color2, intensity * 0.16));
    streak.addColorStop(1, withAlpha(data.color2, 0));
    ctx.fillStyle = streak;
    ctx.beginPath();
    ctx.arc(0, 0, scale * (0.9 + react * 0.3), 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  // 5. Diffraction spikes: four long hairlines and eight short ones, each fading
  //    from the source to its tip (a gradient, not a solid stroke).
  const longSpikes = 4;
  const shortSpikes = 8;
  const total = longSpikes + shortSpikes;
  for (let i = 0; i < total; i += 1) {
    const isLong = i < longSpikes;
    const angle = ang + (i / total) * TAU + time * data.speed * 0.05;
    const length = scale * (isLong ? 0.46 : 0.2) * (0.5 + hash(data, i, 1) * 0.6) * (1 + react * 0.25);
    const width = Math.max(0.6, core * (isLong ? 0.055 : 0.04));
    const tipX = Math.cos(angle) * length;
    const tipY = Math.sin(angle) * length;
    const startX = Math.cos(angle) * core * 0.6;
    const startY = Math.sin(angle) * core * 0.6;
    if (hasGradient(ctx)) {
      const ray = ctx.createLinearGradient(startX, startY, tipX, tipY);
      ray.addColorStop(0, withAlpha(data.color, intensity * (isLong ? 0.34 : 0.2)));
      ray.addColorStop(0.35, withAlpha(data.color, intensity * (isLong ? 0.12 : 0.06)));
      ray.addColorStop(1, withAlpha(data.color, 0));
      ctx.strokeStyle = ray;
    } else {
      ctx.strokeStyle = withAlpha(data.color, intensity * 0.3);
    }
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(tipX, tipY);
    ctx.stroke();
  }

  // 6. The ghost chain along the flare axis.
  for (const ghost of lensFlareGhosts(data, box, time, audio)) {
    if (ghost.ring) {
      ctx.strokeStyle = withAlpha(ghost.color, ghost.alpha * 0.8);
      ctx.lineWidth = Math.max(0.7, ghost.radius * 0.08);
      ctx.beginPath();
      ctx.arc(ghost.x, ghost.y, ghost.radius, 0, TAU);
      ctx.stroke();
    } else if (hasGradient(ctx)) {
      const halo = ctx.createRadialGradient(ghost.x, ghost.y, 0, ghost.x, ghost.y, ghost.radius);
      halo.addColorStop(0, withAlpha(ghost.color, ghost.alpha * 0.5));
      halo.addColorStop(0.65, withAlpha(ghost.color, ghost.alpha * 0.16));
      halo.addColorStop(1, withAlpha(ghost.color, 0));
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(ghost.x, ghost.y, ghost.radius, 0, TAU);
      ctx.fill();
    } else {
      ctx.fillStyle = withAlpha(ghost.color, ghost.alpha * 0.5);
      ctx.beginPath();
      ctx.arc(ghost.x, ghost.y, ghost.radius * 0.5, 0, TAU);
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawAuroraMist(ctx: Ctx, data: VfxData, box: VfxBox, time: number, audio: VfxAudio): void {
  const bands = auroraBands(data, box, time, audio);
  if (!bands.length) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const steps = 34;
  for (const band of bands) {
    const top: Array<[number, number]> = [];
    const bottom: Array<[number, number]> = [];
    for (let i = 0; i <= steps; i += 1) {
      const u = i / steps;
      const x = -box.w / 2 + box.w * u;
      const wave =
        Math.sin(TAU * (u * 1.1 + band.flow * 0.5 - time * data.speed * 0.05) + band.phase) * band.amplitude +
        Math.sin(TAU * (u * 0.47 - time * data.speed * 0.03) + band.phase * 0.6) * band.amplitude * 0.45;
      // The band tapers to nothing at both ends of the box, so the mist never
      // shows the rectangle of its own layer as a hard edge.
      const taper = Math.pow(Math.sin(Math.PI * u), 0.55);
      const half = (band.thickness / 2) * taper;
      top.push([x, band.y + wave - half]);
      bottom.push([x, band.y + wave + half]);
    }
    ctx.beginPath();
    ctx.moveTo(top[0][0], top[0][1]);
    for (const [x, y] of top.slice(1)) ctx.lineTo(x, y);
    for (const [x, y] of bottom.slice().reverse()) ctx.lineTo(x, y);
    ctx.closePath();
    if (hasGradient(ctx)) {
      const gradient = ctx.createLinearGradient(0, band.y - band.thickness, 0, band.y + band.thickness);
      gradient.addColorStop(0, withAlpha(band.color, 0));
      gradient.addColorStop(0.5, withAlpha(band.color, band.alpha));
      gradient.addColorStop(0.72, withAlpha(band.color2, band.alpha * 0.75));
      gradient.addColorStop(1, withAlpha(band.color2, 0));
      ctx.fillStyle = gradient;
    } else {
      ctx.fillStyle = withAlpha(band.color, band.alpha * 0.5);
    }
    ctx.fill();
  }
  ctx.restore();
}

/** `#rrggbb` + alpha → `rgba(...)`. Kept local so the module has no DOM need. */
export function withAlpha(hex: string, alpha: number): string {
  const value = hex.trim().replace('#', '');
  const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value.slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16) || 0;
  const g = parseInt(full.slice(2, 4), 16) || 0;
  const b = parseInt(full.slice(4, 6), 16) || 0;
  return `rgba(${r},${g},${b},${clamp01(alpha).toFixed(3)})`;
}

/**
 * Draws one VFX layer into its box, in the layer's local coordinates (the scene
 * renderer has already translated to the layer centre). `time` is the master
 * clock, so an effect inside a timeline range animates from the same clock as
 * the music.
 */
export function drawVfxLayer(
  ctx: Ctx,
  data: VfxData,
  box: VfxBox,
  time: number,
  analysis: AudioAnalysis | null | undefined,
): void {
  const audio = vfxAudio(analysis);
  if (data.kind === 'stardust') drawStardust(ctx, data, box, time, audio);
  else if (data.kind === 'lens-flare') drawLensFlare(ctx, data, box, time, audio);
  else if (data.kind === 'aurora-mist') drawAuroraMist(ctx, data, box, time, audio);
}
