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
import { createOffscreenSurface, unit, type TileCanvasLike } from '../render/effects';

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
  /** Low-end pulse (bass + transient peak), 0…1 — the kick, not the body. */
  pulse?: number;
  /** 0…1 transient above the running loudness — a hit, not a level. */
  beat?: number;
}

export const SILENT_AUDIO: VfxAudio = { bass: 0, mid: 0, treble: 0, level: 0, pulse: 0, beat: 0 };

/** The audio the effects may react to, read from the shared analysis. */
export function vfxAudio(analysis: AudioAnalysis | null | undefined): VfxAudio {
  if (!analysis) return SILENT_AUDIO;
  return {
    bass: clamp01(analysis.bass ?? 0),
    mid: clamp01(analysis.mid ?? 0),
    treble: clamp01(analysis.treble ?? 0),
    level: clamp01(analysis.energy ?? 0),
    pulse: clamp01(analysis.bassPulse ?? analysis.bass ?? 0),
    beat: clamp01(analysis.beat ?? 0),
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
  // Aurora Mist (Reactive Polish 02): the veil follows the whole gesture of the
  // moment — the loudness of the window, the transient above the running peak,
  // and the bass body underneath — so a kick makes the curtains flare and a
  // quiet bar lets them fall back to a faint drift.
  return clamp01(level * 0.6 + meter(audio.beat ?? 0) * 0.25 + meter(audio.pulse ?? 0) * 0.15);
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
 * Floating luminous grains. `direction` is the drift heading in degrees
 * (0 = right, 90 = down), `speed` their travel, `scale` their size.
 */
export function stardustParticles(data: VfxData, box: VfxBox, time: number, audio: VfxAudio = SILENT_AUDIO): DustParticle[] {
  const count = dustCount(data, box);
  if (!count) return [];
  const react = data.audioReactive ? clamp01(data.sensitivity * driverFor('stardust', audio)) : 0;
  const rad = (data.direction * Math.PI) / 180;
  const dx = Math.cos(rad);
  const dy = Math.sin(rad);
  const travel = data.speed * 0.045;
  const particles: DustParticle[] = [];
  for (let i = 0; i < count; i += 1) {
    const baseX = hash(data, i, 1);
    const baseY = hash(data, i, 2);
    const phase = hash(data, i, 3) * TAU;
    const sway = Math.sin(TAU * (time * (0.06 + hash(data, i, 4) * 0.18) + phase)) * box.w * 0.02;
    // Wrap in the box so a grain that leaves one edge re-enters the other, and
    // so the field is a pure function of time (no accumulated state).
    const x = (fract(baseX + (dx * travel * time) / Math.max(1, box.w)) * box.w) - box.w / 2 + sway;
    const y = (fract(baseY + (dy * travel * time) / Math.max(1, box.h)) * box.h) - box.h / 2;
    const life = 0.5 + 0.5 * Math.sin(TAU * (time * (0.12 + hash(data, i, 5) * 0.3) + phase));
    const blend = hash(data, i, 6);
    const size = clamp(1.4 + hash(data, i, 7) * 2.4 + react * 1.8, 0.6, 8) * data.scale;
    const alpha = clamp01(data.intensity * (0.16 + 0.5 * life) * (0.55 + 0.45 * hash(data, i, 8)) * (1 + react * 0.7));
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

/**
 * Aurora Mist — Polish 01.
 *
 * Gate 2 removed the polygon edge but kept the band layout: rows of evenly
 * spaced discs along sine lines. A row of discs is still a ribbon, and a frame
 * of horizontal bands does not look like the sky.
 *
 * This revision paints the sky the way it hangs: as *curtains*. A curtain is a
 * column of tall, soft ellipses — vertically stretched radial gradients whose
 * alpha reaches zero at their own edge — so its sides and its foot dissolve into
 * nothing and no silhouette is ever drawn. Three depths of curtains hang from
 * beyond the top edge of the layer: the far sheet is the longest, dimmest and
 * coolest, the near sheet the shortest, brightest and warmest, and each drifts
 * at its own speed so the sheets slide over one another. Every curtain gets its
 * own width, length, hue and sway from the seed; a diffuse wash of a few very
 * large, very faint ellipses sits behind them, so their feet never end on one
 * line and the top of the frame is fog rather than a row of tips.
 *
 * Vertically the veil is full just under the top edge and gone by the middle of
 * the frame, which is the work order's "thin from the top, faint in the middle":
 * the visualizer and the title keep their ground. Horizontally it spans the
 * frame and dies at both sides.
 *
 * Everything is a pure function of `(seed, index, time)` — the clock the preview
 * and the offline renderer share — plus, for the reactive pass, the analysis of
 * that same moment. The veil reads only the controls the Inspector offers:
 * Intensity, Speed, Opacity, Scale, Color, Blend Mode, Audio Reactive and
 * Sensitivity. `density`, `direction` and `color2` are deliberately ignored: a
 * stored value with no control must not change the picture.
 */
export interface MistPuff {
  x: number;
  y: number;
  /** Half-width of the soft ellipse. */
  rx: number;
  /** Half-height of the soft ellipse; the gradient's own radius. */
  ry: number;
  alpha: number;
  /** Body tone of the puff. */
  color: string;
  /** Cooler fringe the body fades into. */
  color2: string;
}

interface MistDepth {
  /** Curtains in this sheet. */
  curtains: number;
  /** How far down the box this sheet reaches, as a share of its height. */
  reach: number;
  /** Curtain half-width at Scale 1, as a share of the box width. */
  rx: number;
  /** Curtain half-height at Scale 1, as a share of the box height. */
  ry: number;
  /** Alpha of one curtain segment at Intensity 1. */
  alpha: number;
  /** Hue turn from the chosen colour, in degrees. */
  hue: number;
  /** Lightness of the sheet's tone. */
  light: number;
  /** How fast the sheet sways, relative to Speed 1. */
  drift: number;
}

const MIST_DEPTHS: MistDepth[] = [
  { curtains: 16, reach: 0.7, rx: 0.018, ry: 0.26, alpha: 0.8, hue: -40, light: 0.7, drift: 0.5 },
  { curtains: 12, reach: 0.54, rx: 0.015, ry: 0.2, alpha: 0.85, hue: 2, light: 0.78, drift: 0.9 },
  { curtains: 8, reach: 0.4, rx: 0.012, ry: 0.15, alpha: 0.9, hue: 48, light: 0.86, drift: 1.4 },
];

/** Saturation ceiling for the veil: a cool aurora, never a saturated rainbow. */
const MIST_SATURATION = 0.85;

/** The tones the veil is built from, far sheet first. */
export function auroraMistPalette(data: VfxData): string[] {
  const base = hexToHsl(data.color);
  const saturation = clamp(base.s, 0.22, MIST_SATURATION);
  return MIST_DEPTHS.map((depth) => hslToHex(base.h + depth.hue, saturation, depth.light));
}

/**
 * Every soft ellipse of the veil, far sheet first. Deterministic for the same
 * seed and time; `time` sways each curtain and carries the wash sideways.
 *
 * Reactive Polish 02 — the veil listens. `audio` (the analysis of the same
 * timeline moment the frame is drawn at) swells the curtain length, brightens
 * the alpha and widens the sway on every low-end pulse, so the aurora rises and
 * dims with the song instead of drifting at one fixed brightness. The driver is
 * read from `data.audioReactive` / `data.sensitivity`; with the switch off, or
 * with a silent `audio`, every puff is exactly the Polish 01 picture.
 */
export function auroraMistPuffs(data: VfxData, box: VfxBox, time: number, audio: VfxAudio = SILENT_AUDIO): MistPuff[] {
  const intensity = clamp(data.intensity, 0, 2);
  if (intensity <= 0.001) return [];
  const speed = clamp(data.speed, 0, 3);
  const scale = clamp(data.scale, 0.2, 3);
  // A curve, not a gain: the driver sits around 0.35 in a quiet bar and near
  // 0.95 on a hit, and the exponent turns that into ~0.1 / ~0.65 of reaction —
  // the difference between a drifting wash and a curtain that flares.
  const react = data.audioReactive ? clamp01(data.sensitivity * Math.pow(driverFor('aurora-mist', audio), 1.6)) : 0;
  const base = hexToHsl(data.color);
  const saturation = clamp(base.s, 0.22, MIST_SATURATION);
  const puffs: MistPuff[] = [];
  const size = Math.sqrt(scale);

  // The wash behind the curtains: a few very large, very faint ellipses just
  // under the top edge. They give the frame its soft top and stop the curtain
  // feet from ending on one line.
  for (let i = 0; i < 5; i += 1) {
    const salt = 900 + i;
    const ry = box.h * (0.1 + hash(data, salt, 1) * 0.1) * size;
    const rx = box.w * (0.12 + hash(data, salt, 2) * 0.16) * size;
    const x =
      -box.w / 2 +
      box.w * (-0.08 + hash(data, salt, 3) * 1.16) +
      Math.sin(TAU * (time * (0.004 + speed * 0.006) + hash(data, salt, 4))) * box.w * 0.015;
    const y = -box.h * (0.5 + 0.06 + hash(data, salt, 5) * 0.06);
    const hue = base.h + MIST_DEPTHS[0].hue + (hash(data, salt, 6) - 0.5) * 50;
    puffs.push({
      x,
      y,
      rx,
      ry,
      alpha: intensity * (1 + 2.2 * react) * 0.12 * (0.6 + hash(data, salt, 7) * 0.7),
      color: hslToHex(hue, saturation * 0.8, 0.6 + hash(data, salt, 8) * 0.08),
      color2: hslToHex(hue + 22, saturation * 0.7, 0.5),
    });
  }

  for (let depthIndex = 0; depthIndex < MIST_DEPTHS.length; depthIndex += 1) {
    const sheet = MIST_DEPTHS[depthIndex];
    // The near sheets answer the beat most: they are the ones close enough to
    // read as light instead of as background weather.
    const sheetReact = Math.min(1, react * (0.45 + depthIndex * 0.3));
    const reactLength = 1 + 0.9 * sheetReact;
    const reactAlpha = 1 + 1.8 * sheetReact;
    const reactSway = 1 + 1.1 * sheetReact;
    for (let curtain = 0; curtain < sheet.curtains; curtain += 1) {
      const salt = depthIndex * 100 + curtain * 7;
      const length = box.h * sheet.reach * (0.3 + hash(data, salt, 1) * 1.15) * (0.8 + 0.2 * size) * reactLength;
      const top = -box.h * 0.5 - box.h * (0.04 + hash(data, salt, 2) * 0.06);
      const x0 =
        -box.w / 2 + box.w * (-0.04 + ((curtain + 0.5) / sheet.curtains) * 1.08 + (hash(data, salt, 3) - 0.5) * 0.16);
      const rx = Math.max(6, box.w * sheet.rx * (0.55 + hash(data, salt, 4) * 1.05) * size * (1 + 0.35 * sheetReact));
      const ry = Math.max(12, box.h * sheet.ry * (0.7 + hash(data, salt, 5) * 0.7) * size * reactLength);
      const sway = box.w * (0.06 + hash(data, salt, 6) * 0.09) * (0.6 + speed * 0.7) * reactSway;
      const breath = 0.9 + 0.1 * Math.sin(TAU * (time * (0.03 + speed * 0.02) + hash(data, salt, 10)));
      const phase = hash(data, salt, 7) * TAU;
      const hue = base.h + sheet.hue + (hash(data, salt, 8) - 0.5) * 18;
      const tone = hslToHex(hue, saturation, sheet.light);
      const fringe = hslToHex(hue + 26, saturation * 0.85, Math.max(0.3, sheet.light - 0.1));
      const weight = 0.18 + Math.pow(hash(data, salt, 9), 1.2) * 0.82;
      const segments = Math.round(clamp(length / Math.max(12, ry * 0.72), 4, 12));
      for (let segment = 0; segment < segments; segment += 1) {
        const salt2 = salt * 31 + segment;
        const v = (segment + 0.5) / segments;
        // Full just under the top, gone by the foot.
        const profile = Math.pow(clamp01(1 - v), 1.7) * Math.min(1, (v + 0.14) / 0.14);
        const alpha = intensity * sheet.alpha * weight * breath * profile * reactAlpha * (0.55 + hash(data, salt2, 1) * 0.75);
        if (alpha <= 0.003) continue;
        const x =
          x0 +
          sway * (0.3 + 0.7 * v) * Math.sin(TAU * (0.45 * v - time * sheet.drift * speed * 0.03) + phase) +
          sway * 0.42 * Math.sin(TAU * (1.15 * v + phase * 1.3 + time * sheet.drift * speed * 0.007));
        puffs.push({
          x,
          y: top + v * length,
          rx: Math.max(6, rx * (0.8 + hash(data, salt2, 2) * 0.5)),
          ry: Math.max(12, ry * (0.8 + hash(data, salt2, 3) * 0.4)),
          alpha,
          color: tone,
          color2: fringe,
        });
      }
    }
  }
  return puffs;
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

function hasImage(ctx: Ctx): boolean {
  return typeof ctx.drawImage === 'function';
}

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
 * Draws the veil: the mist first, then the glowing strands inside it.
 *
 * One radial gradient is built per (body tone, fringe tone, radius) and reused
 * by translating the context: a canvas gradient is painted in the transform
 * current at fill time, so ~120 puffs cost ~20 shaders instead of 120. The
 * layer's own Opacity arrives as `ctx.globalAlpha` (set by the scene renderer
 * before this call), so every puff and strand multiplies into it instead of
 * overwriting it.
 *
 * A filament is stroked three times — a wide dim halo, a medium pass and a thin
 * bright core — which is how a thin glowing strand gets a soft edge without a
 * blur pass. Its gradient runs from nothing at the top of the curtain, through
 * the bright foot inside the frame, to nothing at the tip.
 */
/**
 * One soft ellipse sprite per (body tone, fringe tone). The sprite is built once
 * and then stretched to each curtain segment with `drawImage`: a gradient that
 * has to be rasterised under a 1:8 scale every frame is what made the veil
 * expensive in Chromium, while a stretched image is a plain bilinear sample.
 * The sprite is 96×384 with the gradient reaching alpha 0 at its own edge, so the
 * stretch never exposes an edge.
 */
const MIST_SPRITES = new Map<string, TileCanvasLike | null>();
const MIST_SPRITE_W = 96;
const MIST_SPRITE_H = 384;

function mistSprite(color: string, color2: string): TileCanvasLike | null {
  const key = `${color}|${color2}`;
  if (MIST_SPRITES.has(key)) return MIST_SPRITES.get(key) ?? null;
  const canvas = createOffscreenSurface(MIST_SPRITE_W, MIST_SPRITE_H);
  const sprite = canvas?.getContext('2d');
  if (!canvas || !sprite) {
    MIST_SPRITES.set(key, null);
    return null;
  }
  sprite.clearRect(0, 0, MIST_SPRITE_W, MIST_SPRITE_H);
  sprite.save();
  sprite.translate(MIST_SPRITE_W / 2, MIST_SPRITE_H / 2);
  sprite.scale((MIST_SPRITE_W / 2) / (MIST_SPRITE_H / 2), 1);
  const radius = MIST_SPRITE_H / 2;
  const gradient = sprite.createRadialGradient(0, 0, 0, 0, 0, radius);
  gradient.addColorStop(0, withAlpha(color, 0.9));
  gradient.addColorStop(0.38, withAlpha(color, 0.58));
  gradient.addColorStop(0.72, withAlpha(color2, 0.2));
  gradient.addColorStop(1, withAlpha(color2, 0));
  sprite.fillStyle = gradient;
  sprite.beginPath();
  sprite.arc(0, 0, radius, 0, TAU);
  sprite.fill();
  sprite.restore();
  // Keep the cache small: a colour drag produces a new pair for every step, and
  // only the current handful are worth keeping.
  if (MIST_SPRITES.size > 48) MIST_SPRITES.clear();
  MIST_SPRITES.set(key, canvas);
  return canvas;
}

function drawAuroraMist(ctx: Ctx, data: VfxData, box: VfxBox, time: number, audio: VfxAudio): void {
  const puffs = auroraMistPuffs(data, box, time, audio);
  if (!puffs.length) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  // The layer's own Opacity arrives as ctx.globalAlpha; every puff multiplies
  // into it instead of overwriting it.
  const layerAlpha = clamp01(ctx.globalAlpha);
  const gradients = new Map<string, CanvasGradient>();
  for (const puff of puffs) {
    if (puff.alpha <= 0.002) continue;
    const rx = Math.max(0.5, puff.rx);
    const ry = Math.max(0.5, puff.ry);
    const sprite = hasImage(ctx) ? mistSprite(puff.color, puff.color2) : null;
    ctx.globalAlpha = clamp01(layerAlpha * puff.alpha);
    if (sprite) {
      ctx.drawImage(sprite as unknown as CanvasImageSource, puff.x - rx, puff.y - ry, rx * 2, ry * 2);
      continue;
    }
    // No sprite surface (a bare canvas in a test): a real-radius circular
    // gradient squashed by the transform, which looks the same.
    const key = `${puff.color}|${puff.color2}|${Math.round(ry)}`;
    let gradient = gradients.get(key);
    if (!gradient && hasGradient(ctx)) {
      gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, ry);
      gradient.addColorStop(0, withAlpha(puff.color, 0.9));
      gradient.addColorStop(0.38, withAlpha(puff.color, 0.58));
      gradient.addColorStop(0.72, withAlpha(puff.color2, 0.2));
      gradient.addColorStop(1, withAlpha(puff.color2, 0));
      gradients.set(key, gradient);
    }
    ctx.save();
    ctx.translate(puff.x, puff.y);
    ctx.scale(rx / ry, 1);
    ctx.beginPath();
    ctx.arc(0, 0, ry, 0, TAU);
    if (gradient) ctx.fillStyle = gradient;
    else ctx.fillStyle = withAlpha(puff.color, 0.5);
    ctx.fill();
    ctx.restore();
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
