/**
 * VFX renderer (Gate 1 Phase 1 · Gate 2 Phase 2).
 *
 * Six deterministic effects drawn inside a layer box. Every position is an
 * analytic function of `(seed, index, time)` — the same hash the Phase B effects
 * stack uses — so the preview canvas and the offline renderer produce identical
 * frames at the same moment, and jumping the playhead never leaves stale state.
 *
 * The functions that produce the particles/ghosts/bands/rings/streaks/rays are
 * exported on their own so the Unit tests can prove determinism without a
 * canvas.
 */

import type { AudioAnalysis } from '../audio/analysis';
import type { VfxData, VfxKind } from '../scene/types';
import { mixHex } from '../visualizer/v2/color';
import { hslToHex, hexToHsl } from '../visualizer/v3/colorRender';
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
  // A meter that is missing or not finite reads as silence, never as NaN — an
  // rgba() with NaN in it is silently dropped by the canvas.
  const meter = (value: number) => (Number.isFinite(value) ? clamp01(value) : 0);
  const bass = meter(audio.bass);
  const mid = meter(audio.mid);
  const treble = meter(audio.treble);
  const level = meter(audio.level);
  if (kind === 'stardust') return clamp01(bass * 0.7 + level * 0.3);
  if (kind === 'lens-flare') return clamp01(treble * 0.6 + bass * 0.4);
  if (kind === 'shockwave') return clamp01(bass * 0.72 + level * 0.28);
  if (kind === 'light-streak') return clamp01(mid * 0.4 + treble * 0.34 + level * 0.26);
  if (kind === 'prism-light') return clamp01(treble * 0.58 + mid * 0.42);
  return clamp01(bass * 0.45 + mid * 0.35 + level * 0.2);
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
  // Five bands at the default density: a soft fog reads as broad washes, and
  // every extra band is another full-width field to rasterise.
  return Math.round(clamp(2 + data.density * 5, 0, 7));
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

/** Centre line of one mist band at horizontal position `u` (0…1 of the box). */
export function mistWaveY(band: MistBand, u: number, time: number, speed: number): number {
  const wave =
    Math.sin(TAU * (u * 1.1 + band.flow * 0.5 - time * speed * 0.05) + band.phase) * band.amplitude +
    Math.sin(TAU * (u * 0.47 - time * speed * 0.03) + band.phase * 0.6) * band.amplitude * 0.45;
  return band.y + wave;
}

// ── Shockwave (Phase 2) ────────────────────────────────────────────────────

export interface ShockRing {
  /** Front radius in local pixels. */
  radius: number;
  /** Half-thickness of the shock front. */
  thickness: number;
  alpha: number;
  color: string;
  /** 0 = just emitted (sharp, hot), 1 = spent (wide, faint). */
  age: number;
}

export function shockwaveRingCount(data: VfxData): number {
  return Math.round(clamp(1 + data.density * 6, 1, 8));
}

/**
 * Concentric shock fronts. Each ring is a parameter of `time` alone: it is
 * emitted, expands to the box corner and fades, then the next one leaves, so the
 * field never stores state and the same second always draws the same wave.
 * The bass — the kick of the track — pushes the whole front outward and
 * brightens it, which is what makes it read as a beat.
 */
export function shockwaveRings(data: VfxData, box: VfxBox, time: number, audio: VfxAudio = SILENT_AUDIO): ShockRing[] {
  const count = shockwaveRingCount(data);
  if (!count || data.intensity <= 0) return [];
  const react = data.audioReactive ? clamp01(data.sensitivity * driverFor('shockwave', audio)) : 0;
  const maxRadius = Math.hypot(box.w, box.h) * 0.5 * data.scale;
  const rate = 0.1 + data.speed * 0.16;
  const rings: ShockRing[] = [];
  for (let i = 0; i < count; i += 1) {
    const offset = i / count + hash(data, i, 1) * 0.06;
    const age = fract(time * rate + offset);
    const radius = maxRadius * (0.05 + 0.95 * Math.pow(age, 1.15)) * (1 + react * 0.2);
    const thickness = Math.max(1.1, maxRadius * (0.006 + hash(data, i, 2) * 0.016) * (0.55 + 0.45 * (1 - age)));
    const alpha = clamp01(data.intensity * Math.pow(1 - age, 1.7) * (0.3 + hash(data, i, 3) * 0.34) * (1 + react * 1.2));
    rings.push({
      radius,
      thickness,
      alpha,
      color: mixHex(data.color, data.color2, hash(data, i, 4) * 0.8),
      age,
    });
  }
  return rings;
}

// ── Light Streak (Phase 2) ─────────────────────────────────────────────────

export interface LightStreak {
  /** Tail … head. */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** Control point of the quadratic curve the trail follows. */
  cx: number;
  cy: number;
  /** Half-width of the bright core. */
  width: number;
  alpha: number;
  color: string;
  headSize: number;
}

export function streakCount(data: VfxData): number {
  return Math.round(clamp(1 + data.density * 11, 1, 12));
}

/**
 * Light trails crossing the box. A trail is a quadratic curve whose head travels
 * along the layer's heading and whose tail follows it; `direction` steers the
 * family, `speed` the travel, `scale` the length. Each one fades in as it enters
 * and out as it leaves, so nothing ever snaps.
 */
export function lightStreaks(data: VfxData, box: VfxBox, time: number, audio: VfxAudio = SILENT_AUDIO): LightStreak[] {
  const count = streakCount(data);
  if (!count || data.intensity <= 0) return [];
  const react = data.audioReactive ? clamp01(data.sensitivity * driverFor('light-streak', audio)) : 0;
  const span = Math.hypot(box.w, box.h);
  const streaks: LightStreak[] = [];
  for (let i = 0; i < count; i += 1) {
    const heading = ((data.direction + (hash(data, i, 1) - 0.5) * 46) * Math.PI) / 180;
    const dx = Math.cos(heading);
    const dy = Math.sin(heading);
    const length = span * (0.42 + hash(data, i, 2) * 0.5) * data.scale;
    // Evenly spaced phases with only a small speed jitter: the family stays
    // spread over the frame instead of clumping as the faster trails overtake.
    const rate = (0.04 + data.speed * 0.055) * (0.92 + hash(data, i, 3) * 0.16);
    const progress = fract(time * rate + i / count + hash(data, i, 4) * 0.06);
    // Travel from before the entry edge to past the exit edge *along this
    // heading*: on a wide 16:9 box a vertical trail that used the diagonal as
    // its travel range spent most of the cycle outside the frame.
    const extentAlong = (Math.abs(dx) * box.w + Math.abs(dy) * box.h) / 2;
    const travel = extentAlong + length;
    const head = -travel + progress * 2 * travel;
    const hx = dx * head;
    const hy = dy * head;
    const tx = hx - dx * length;
    const ty = hy - dy * length;
    // Bow the trail sideways: a light streak curves, it is not a rod.
    const bow = (hash(data, i, 5) - 0.5) * length * 0.55;
    const cx = (hx + tx) / 2 - dy * bow;
    const cy = (hy + ty) / 2 + dx * bow;
    // Fade in/out over the travel so a streak never pops at the box edge.
    const edge = clamp01(Math.sin(Math.PI * clamp01(progress)) * 2.6);
    // The width follows the box, not a fixed pixel count: a 1.5 px hairline is
    // invisible at 1080p, so a trail is a few pixels wide at its core.
    const width = Math.max(2, span * 0.0042 * (0.6 + hash(data, i, 6) * 1.5) * data.scale * (1 + react * 0.45));
    const alpha = clamp01(data.intensity * (0.3 + hash(data, i, 7) * 0.36) * edge * (1 + react * 0.9));
    streaks.push({
      x1: tx,
      y1: ty,
      x2: hx,
      y2: hy,
      cx,
      cy,
      width,
      alpha,
      color: mixHex(data.color, data.color2, hash(data, i, 8) * 0.85),
      headSize: width * (2.1 + react * 1.8),
    });
  }
  return streaks;
}

// ── Prism Light (Phase 2) ──────────────────────────────────────────────────

export interface PrismRay {
  /** Apex (at the glass) … tip. */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** Half-width at the tip. */
  width: number;
  alpha: number;
  color: string;
}

export interface PrismGlint {
  x: number;
  y: number;
  radius: number;
  alpha: number;
  color: string;
}

export interface PrismLight {
  /** Where the beam enters the glass. */
  apexX: number;
  apexY: number;
  /** The incoming beam, from its source to the apex. */
  beamX: number;
  beamY: number;
  beamWidth: number;
  beamAlpha: number;
  beamColor: string;
  rays: PrismRay[];
  glints: PrismGlint[];
}

export function prismRayCount(data: VfxData): number {
  return Math.round(clamp(5 + data.density * 8, 5, 13));
}

/**
 * Prism optics: a beam enters the glass and leaves as a dispersed fan of
 * spectral rays whose hue is seeded from the accent colour — the same order a
 * real prism puts a spectrum in — plus a few caustic glints in the glass.
 * `direction` is where the beam travels, `speed` swings the whole optic slowly,
 * `scale` the reach of the fan.
 */
export function prismLight(data: VfxData, box: VfxBox, time: number, audio: VfxAudio = SILENT_AUDIO): PrismLight {
  const react = data.audioReactive ? clamp01(data.sensitivity * driverFor('prism-light', audio)) : 0;
  const spread = Math.max(box.w, box.h);
  const angle = ((data.direction + Math.sin(time * (0.05 + data.speed * 0.08)) * 7 * data.speed) * Math.PI) / 180;
  // The glass drifts a little, so the fan breathes instead of sitting still.
  const apexX = Math.sin(time * (0.04 + data.speed * 0.03)) * spread * 0.05;
  const apexY = Math.cos(time * (0.03 + data.speed * 0.02)) * spread * 0.04;
  const count = prismRayCount(data);
  const baseHue = hexToHsl(data.color2).h;
  const saturation = clamp01(0.62 + data.density * 0.26);
  const rays: PrismRay[] = [];
  for (let i = 0; i < count; i += 1) {
    const u = count === 1 ? 0.5 : i / (count - 1);
    // ±34° of dispersion — a narrow fan reads as glass, a wide one as a rainbow.
    const rayAngle = angle + (u - 0.5) * 1.19 * (0.7 + data.density * 0.5);
    const reach = spread * (0.42 + hash(data, i, 1) * 0.26) * data.scale * (1 + react * 0.16);
    const length = reach * (0.72 + 0.28 * Math.sin(TAU * (time * (0.06 + data.speed * 0.05) + hash(data, i, 2))));
    const hue = baseHue + (u - 0.5) * 170 + (hash(data, i, 3) - 0.5) * 14;
    // Colour is the light itself here: only a trace of the beam's white, so the
    // fan keeps the hues a prism puts on the wall.
    const color = mixHex(hslToHex(hue, saturation, 0.62), data.color, i % 4 === 0 ? 0.16 : 0.04);
    const alpha = clamp01(
      data.intensity * (0.36 + hash(data, i, 4) * 0.34) * (0.55 + 0.45 * Math.pow(1 - Math.abs(u - 0.5) * 2, 0.7)) * (1 + react * 0.8),
    );
    rays.push({
      x1: apexX,
      y1: apexY,
      x2: apexX + Math.cos(rayAngle) * length,
      y2: apexY + Math.sin(rayAngle) * length,
      width: Math.max(1, spread * 0.008 * data.scale * (0.5 + u * 1.5)),
      alpha,
      color,
    });
  }
  const glintCount = Math.round(clamp(2 + data.density * 10, 2, 12));
  const glints: PrismGlint[] = [];
  for (let i = 0; i < glintCount; i += 1) {
    const gx = apexX + (hash(data, i, 11) - 0.5) * spread * 0.34;
    const gy = apexY + (hash(data, i, 12) - 0.5) * spread * 0.2;
    const twinkle = 0.45 + 0.55 * Math.sin(TAU * (time * (0.2 + hash(data, i, 13) * 0.5) + hash(data, i, 14)));
    glints.push({
      x: gx,
      y: gy,
      radius: Math.max(1, spread * (0.0022 + hash(data, i, 15) * 0.0038) * data.scale),
      alpha: clamp01(data.intensity * twinkle * (0.16 + hash(data, i, 16) * 0.24)),
      color: mixHex(hslToHex(baseHue + (hash(data, i, 17) - 0.5) * 150, saturation, 0.76), data.color, 0.25),
    });
  }
  return {
    apexX,
    apexY,
    beamX: apexX - Math.cos(angle) * spread * 0.85,
    beamY: apexY - Math.sin(angle) * spread * 0.85,
    beamWidth: Math.max(1.2, spread * 0.0034 * data.scale),
    beamAlpha: clamp01(data.intensity * 0.42 * (1 + react * 0.5)),
    beamColor: mixHex(data.color, '#ffffff', 0.5),
    rays,
    glints,
  };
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
  //    Gate 2: the hot centre is smaller than in Gate 1 (0.042 vs 0.062 of the
  //    box' half-diagonal) so it sits inside the visualizer's ring instead of
  //    flooding it, and the bloom carries the size instead of the white disc.
  const core = Math.max(1.8, scale * 0.042 * (1 + react * 0.28));
  if (hasGradient(ctx)) {
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, core * 7);
    glow.addColorStop(0, withAlpha(data.color, intensity * 0.72));
    glow.addColorStop(0.12, withAlpha(data.color, intensity * 0.34));
    glow.addColorStop(0.42, withAlpha(data.color2, intensity * 0.1));
    glow.addColorStop(1, withAlpha(data.color2, 0));
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, core * 7, 0, TAU);
    ctx.fill();
  }

  // 2. The source itself: a soft white-hot dot with a coloured rim, not a flat
  //    painted disc — a hard white circle was what read as a sticker in Gate 1.
  if (hasGradient(ctx)) {
    const hot = ctx.createRadialGradient(0, 0, 0, 0, 0, core);
    hot.addColorStop(0, withAlpha('#ffffff', Math.min(1, intensity * 0.95)));
    hot.addColorStop(0.45, withAlpha(mixHex(data.color, '#ffffff', 0.8), intensity * 0.8));
    hot.addColorStop(0.78, withAlpha(data.color, intensity * 0.34));
    hot.addColorStop(1, withAlpha(data.color2, 0));
    ctx.fillStyle = hot;
    ctx.beginPath();
    ctx.arc(0, 0, core, 0, TAU);
    ctx.fill();
  } else {
    ctx.fillStyle = withAlpha(mixHex(data.color, '#FFFFFF', 0.62), Math.min(1, intensity * 0.95));
    ctx.beginPath();
    ctx.arc(0, 0, core, 0, TAU);
    ctx.fill();
  }

  // 3. Iris ring — the thin coloured diffraction ring a real lens shows.
  ctx.strokeStyle = withAlpha(data.color2, intensity * 0.2);
  ctx.lineWidth = Math.max(0.6, core * 0.09);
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

/**
 * Aurora Mist, Gate 2 revision.
 *
 * Gate 1 filled a tapered polygon per band with a vertical linear gradient: the
 * silhouette of that polygon was a visible edge, so the mist read as a
 * translucent ribbon. It is now a field of overlapping soft discs whose alpha
 * falls to zero at their own edge — the sum of them is a fog with no edge
 * anywhere, and the band's colour gradually turns from `color` to `color2`.
 *
 * Each puff is a *circular* gradient created at its real radius: brushing a
 * 1-unit gradient through a scale made Chromium build a tiny shader and stretch
 * it, which cost more than the pixels it painted (Aurora Mist alone ran the
 * preview at 8 fps). Still no `ctx.filter`/blur pass, so Chromium (preview) and
 * Skia (export) produce the same field.
 */
function drawAuroraMist(ctx: Ctx, data: VfxData, box: VfxBox, time: number, audio: VfxAudio): void {
  const bands = auroraBands(data, box, time, audio);
  if (!bands.length) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const steps = 8;
  for (let bandIndex = 0; bandIndex < bands.length; bandIndex += 1) {
    const band = bands[bandIndex];
    const radius = Math.max(12, box.w * (0.085 + hash(data, bandIndex, 21) * 0.035) * Math.sqrt(data.scale));
    const spread = Math.max(10, band.thickness * (1.1 + hash(data, bandIndex, 22) * 0.5));
    for (let i = 0; i <= steps; i += 1) {
      const u = i / steps;
      const x = -box.w / 2 + box.w * u;
      const taper = Math.pow(Math.sin(Math.PI * u), 0.85);
      if (taper <= 0.02) continue;
      const y = mistWaveY(band, u, time, data.speed);
      // Three puffs across the band's height, so it is a volume of fog rather
      // than a row of discs.
      for (let row = 0; row < 2; row += 1) {
        const jitter = (row - 0.5) * spread * 0.85 + (hash(data, bandIndex * 31 + i, 40 + row) - 0.5) * spread * 0.45;
        const puffAlpha = band.alpha * taper * (0.36 + 0.08 * row);
        if (puffAlpha <= 0.002) continue;
        const puffRadius = radius * (row === 0 ? 1 : 0.86);
        ctx.save();
        ctx.translate(x, y + jitter);
        if (hasGradient(ctx)) {
          const puff = ctx.createRadialGradient(0, 0, 0, 0, 0, puffRadius);
          puff.addColorStop(0, withAlpha(band.color, puffAlpha));
          puff.addColorStop(0.42, withAlpha(mixHex(band.color, band.color2, 0.5), puffAlpha * 0.6));
          puff.addColorStop(0.78, withAlpha(band.color2, puffAlpha * 0.16));
          puff.addColorStop(1, withAlpha(band.color2, 0));
          ctx.fillStyle = puff;
        } else {
          ctx.fillStyle = withAlpha(band.color, puffAlpha * 0.6);
        }
        ctx.beginPath();
        ctx.arc(0, 0, puffRadius, 0, TAU);
        ctx.fill();
        ctx.restore();
      }
    }
  }
  ctx.restore();
}

function drawShockwave(ctx: Ctx, data: VfxData, box: VfxBox, time: number, audio: VfxAudio): void {
  const rings = shockwaveRings(data, box, time, audio);
  if (!rings.length) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const ring of rings) {
    if (ring.radius < 2 || ring.alpha <= 0.002) continue;
    const inner = Math.max(0.5, ring.radius - ring.thickness * 2.4);
    const outer = ring.radius + ring.thickness * 2.4;
    if (hasGradient(ctx)) {
      // One annulus, painted as a hole: the path is the ring, not the disc the
      // ring sits on, so a front that expands to the frame corner costs its own
      // width instead of a full 1300 px disc every frame.
      const band = ctx.createRadialGradient(0, 0, inner, 0, 0, outer);
      band.addColorStop(0, withAlpha(ring.color, 0));
      band.addColorStop(0.34, withAlpha(ring.color, ring.alpha * 0.72));
      band.addColorStop(0.52, withAlpha(mixHex(ring.color, '#ffffff', 0.42), ring.alpha));
      band.addColorStop(0.74, withAlpha(ring.color, ring.alpha * 0.42));
      band.addColorStop(1, withAlpha(ring.color, 0));
      ctx.fillStyle = band;
      ctx.beginPath();
      ctx.arc(0, 0, outer, 0, TAU, false);
      ctx.arc(0, 0, inner, 0, TAU, true);
      ctx.fill();
      // The energy the front left behind, only while it is young and small.
      if (ring.age < 0.4) {
        const glowRadius = Math.max(2, ring.radius * 0.7);
        const back = ctx.createRadialGradient(0, 0, 0, 0, 0, glowRadius);
        const behind = ring.alpha * 0.14 * (1 - ring.age);
        back.addColorStop(0, withAlpha(ring.color, behind));
        back.addColorStop(0.7, withAlpha(ring.color, behind * 0.4));
        back.addColorStop(1, withAlpha(ring.color, 0));
        ctx.fillStyle = back;
        ctx.beginPath();
        ctx.arc(0, 0, glowRadius, 0, TAU);
        ctx.fill();
      }
    } else {
      ctx.strokeStyle = withAlpha(ring.color, ring.alpha);
      ctx.lineWidth = Math.max(1, ring.thickness * 2);
      ctx.beginPath();
      ctx.arc(0, 0, ring.radius, 0, TAU);
      ctx.stroke();
    }
  }
  ctx.restore();
}

/**
 * A trail is painted as a ribbon, not a stroke: the width grows from the tail
 * to the head and the fill fades in from the tail, which is what makes it read
 * as a flowing streak instead of a line with round caps.
 */
function streakRibbon(streak: LightStreak, scale: number, steps = 14): Array<[number, number]> {
  const points: Array<[number, number, number]> = [];
  for (let i = 0; i <= steps; i += 1) {
    const u = i / steps;
    const inv = 1 - u;
    const x = inv * inv * streak.x1 + 2 * inv * u * streak.cx + u * u * streak.x2;
    const y = inv * inv * streak.y1 + 2 * inv * u * streak.cy + u * u * streak.y2;
    // Tangent of the quadratic, so the ribbon stays perpendicular to the curve.
    const tx = 2 * inv * (streak.cx - streak.x1) + 2 * u * (streak.x2 - streak.cx);
    const ty = 2 * inv * (streak.cy - streak.y1) + 2 * u * (streak.y2 - streak.cy);
    const len = Math.hypot(tx, ty) || 1;
    const half = streak.width * scale * (0.12 + 0.88 * Math.pow(u, 1.5));
    points.push([x - (ty / len) * half, y + (tx / len) * half, 0]);
    points.push([x + (ty / len) * half, y - (tx / len) * half, 0]);
  }
  // Left edge tail→head, then the right edge head→tail.
  const left = points.filter((_, index) => index % 2 === 0).map(([x, y]) => [x, y] as [number, number]);
  const right = points.filter((_, index) => index % 2 === 1).map(([x, y]) => [x, y] as [number, number]);
  return [...left, ...right.reverse()];
}

function drawLightStreaks(ctx: Ctx, data: VfxData, box: VfxBox, time: number, audio: VfxAudio): void {
  const streaks = lightStreaks(data, box, time, audio);
  if (!streaks.length) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const streak of streaks) {
    if (streak.alpha <= 0.003) continue;
    if (!hasGradient(ctx)) {
      ctx.strokeStyle = withAlpha(streak.color, streak.alpha);
      ctx.lineWidth = Math.max(1, streak.width);
      ctx.beginPath();
      ctx.moveTo(streak.x1, streak.y1);
      ctx.quadraticCurveTo(streak.cx, streak.cy, streak.x2, streak.y2);
      ctx.stroke();
      continue;
    }
    // Soft halo under the bright ribbon: the same path, wider and dimmer.
    const halo = ctx.createLinearGradient(streak.x1, streak.y1, streak.x2, streak.y2);
    halo.addColorStop(0, withAlpha(streak.color, 0));
    halo.addColorStop(0.6, withAlpha(streak.color, streak.alpha * 0.3));
    halo.addColorStop(1, withAlpha(streak.color, streak.alpha * 0.6));
    ctx.fillStyle = halo;
    ctx.beginPath();
    const wide = streakRibbon(streak, 2.6);
    ctx.moveTo(wide[0][0], wide[0][1]);
    for (const [x, y] of wide.slice(1)) ctx.lineTo(x, y);
    ctx.closePath();
    ctx.fill();

    const core = ctx.createLinearGradient(streak.x1, streak.y1, streak.x2, streak.y2);
    core.addColorStop(0, withAlpha(streak.color, 0));
    core.addColorStop(0.5, withAlpha(streak.color, streak.alpha * 0.5));
    core.addColorStop(1, withAlpha(mixHex(streak.color, '#ffffff', 0.6), streak.alpha));
    ctx.fillStyle = core;
    ctx.beginPath();
    const ribbon = streakRibbon(streak, 1);
    ctx.moveTo(ribbon[0][0], ribbon[0][1]);
    for (const [x, y] of ribbon.slice(1)) ctx.lineTo(x, y);
    ctx.closePath();
    ctx.fill();

    const head = ctx.createRadialGradient(streak.x2, streak.y2, 0, streak.x2, streak.y2, streak.headSize);
    head.addColorStop(0, withAlpha('#ffffff', Math.min(1, streak.alpha * 1.3)));
    head.addColorStop(0.35, withAlpha(streak.color, streak.alpha * 0.7));
    head.addColorStop(1, withAlpha(streak.color, 0));
    ctx.fillStyle = head;
    ctx.beginPath();
    ctx.arc(streak.x2, streak.y2, streak.headSize, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

function drawPrismLight(ctx: Ctx, data: VfxData, box: VfxBox, time: number, audio: VfxAudio): void {
  const prism = prismLight(data, box, time, audio);
  if (prism.beamAlpha <= 0.002 && !prism.rays.length) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';

  // 1. The incoming beam: a soft-edged shaft, brightest where it meets the glass.
  if (hasGradient(ctx)) {
    const beam = ctx.createLinearGradient(prism.beamX, prism.beamY, prism.apexX, prism.apexY);
    beam.addColorStop(0, withAlpha(prism.beamColor, 0));
    beam.addColorStop(0.65, withAlpha(prism.beamColor, prism.beamAlpha * 0.45));
    beam.addColorStop(1, withAlpha(prism.beamColor, prism.beamAlpha));
    ctx.strokeStyle = beam;
    ctx.lineWidth = prism.beamWidth * 1.7;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(prism.beamX, prism.beamY);
    ctx.lineTo(prism.apexX, prism.apexY);
    ctx.stroke();
    ctx.lineWidth = prism.beamWidth * 0.5;
    ctx.strokeStyle = withAlpha('#ffffff', Math.min(1, prism.beamAlpha * 1.5));
    ctx.beginPath();
    ctx.moveTo(prism.beamX, prism.beamY);
    ctx.lineTo(prism.apexX, prism.apexY);
    ctx.stroke();
  }

  // 2. The dispersed fan: each ray is a wedge that widens with distance, fading
  //    out at its tip.
  for (const ray of prism.rays) {
    if (ray.alpha <= 0.002) continue;
    const angle = Math.atan2(ray.y2 - ray.y1, ray.x2 - ray.x1);
    const nx = -Math.sin(angle);
    const ny = Math.cos(angle);
    const nearWidth = Math.max(0.5, ray.width * 0.18);
    // Two passes per ray: a wide soft glow, then the band itself. Without the
    // glow the fan stayed hairline-thin next to the beam.
    for (let pass = 0; pass < 2; pass += 1) {
      const spread = pass === 0 ? 1.7 : 1;
      const strength = pass === 0 ? 0.34 : 1;
      if (hasGradient(ctx)) {
        const gradient = ctx.createLinearGradient(ray.x1, ray.y1, ray.x2, ray.y2);
        gradient.addColorStop(0, withAlpha(ray.color, 0));
        gradient.addColorStop(0.24, withAlpha(ray.color, ray.alpha * 0.85 * strength));
        gradient.addColorStop(0.78, withAlpha(ray.color, ray.alpha * 0.4 * strength));
        gradient.addColorStop(1, withAlpha(ray.color, 0));
        ctx.fillStyle = gradient;
      } else {
        ctx.fillStyle = withAlpha(ray.color, ray.alpha * 0.5);
      }
      ctx.beginPath();
      ctx.moveTo(ray.x1 + nx * nearWidth * spread, ray.y1 + ny * nearWidth * spread);
      ctx.lineTo(ray.x2 + nx * ray.width * spread, ray.y2 + ny * ray.width * spread);
      ctx.lineTo(ray.x2 - nx * ray.width * spread, ray.y2 - ny * ray.width * spread);
      ctx.lineTo(ray.x1 - nx * nearWidth * spread, ray.y1 - ny * nearWidth * spread);
      ctx.closePath();
      ctx.fill();
    }
  }

  // 3. Caustics in the glass and a bright knot where the beam enters.
  for (const glint of prism.glints) {
    if (!hasGradient(ctx)) continue;
    const dot = ctx.createRadialGradient(glint.x, glint.y, 0, glint.x, glint.y, glint.radius * 3);
    dot.addColorStop(0, withAlpha('#ffffff', glint.alpha));
    dot.addColorStop(0.3, withAlpha(glint.color, glint.alpha * 0.6));
    dot.addColorStop(1, withAlpha(glint.color, 0));
    ctx.fillStyle = dot;
    ctx.beginPath();
    ctx.arc(glint.x, glint.y, glint.radius * 3, 0, TAU);
    ctx.fill();
  }
  if (hasGradient(ctx)) {
    const knot = ctx.createRadialGradient(prism.apexX, prism.apexY, 0, prism.apexX, prism.apexY, prism.beamWidth * 4);
    knot.addColorStop(0, withAlpha('#ffffff', Math.min(1, prism.beamAlpha * 1.35)));
    knot.addColorStop(0.4, withAlpha(prism.beamColor, prism.beamAlpha * 0.5));
    knot.addColorStop(1, withAlpha(prism.beamColor, 0));
    ctx.fillStyle = knot;
    ctx.beginPath();
    ctx.arc(prism.apexX, prism.apexY, prism.beamWidth * 4, 0, TAU);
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
  else if (data.kind === 'shockwave') drawShockwave(ctx, data, box, time, audio);
  else if (data.kind === 'light-streak') drawLightStreaks(ctx, data, box, time, audio);
  else if (data.kind === 'prism-light') drawPrismLight(ctx, data, box, time, audio);
}
