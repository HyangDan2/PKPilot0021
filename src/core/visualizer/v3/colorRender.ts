/**
 * Visualizer V3 — Colour Rendering Modes (Gate 1 / TRACK 1, corrected).
 *
 * The four modes are one layer of paint on top of the existing V2 engine: the
 * FFT analysis, the geometries, the render styles, the motion styles and the
 * palette ramp are untouched, and a project without a `colorRender` value draws
 * exactly the picture it drew before this file existed.
 *
 * What changes is *where a unit takes its colour from*:
 *
 *   chromatic-spectrum  each bar/dot has its own hue, and the hue is a
 *                       continuous function of the unit's position along the
 *                       shape — so neighbours differ only slightly.
 *   gradient-sweep      a multi-colour band travels along the shape. On a ring
 *                       it runs around the circumference, on a row it runs
 *                       left→right (or the reverse), at `colorSpeed`.
 *   energy-chromatic    colour and brightness read the FFT amplitude, scaled by
 *                       Audio Reactivity. At Reactivity 0 the music changes no
 *                       colour at all and only the (static) position field is
 *                       left.
 *   iridescent          position *and* time blend through a slow holographic
 *                       pastel field. Temporal frequency is deliberately low
 *                       (≤ 0.2 Hz at the default speed) so the outline stays
 *                       crisp and nothing flickers.
 *
 * ── What "closed shape" means here (FIX-02) ─────────────────────────────────
 *
 * A ring is a circle of colour: the unit after the last one is the first one.
 * A continuous hue map on a circle *must* have an integer winding number —
 * wherever you put a fractional turn, the last unit and the first one land on
 * different hues and the join shows as a seam. Every mode therefore takes
 * `circular: true` on rings/ellipses/liquid/tunnel and turns its spatial term
 * into a periodic function of `u`: an integer number of turns plus a smooth
 * wobble that carries the fraction. Rows and ribbons keep the plain ramp,
 * because their two ends are genuinely different places.
 *
 * Everything here is a pure function of `(config, u, energy, time)` — no state,
 * no `Math.random()` — so the preview and the offline renderer agree frame for
 * frame, the same instant always draws the same colour after a seek, and the
 * unit tests can pin the exact colours.
 */

import type { VisualizerConfig } from '../../scene/types';
import { isHexColor } from '../v2/color';

export type VisualizerColorRenderMode =
  | 'chromatic-spectrum'
  | 'gradient-sweep'
  | 'energy-chromatic'
  | 'iridescent';

export const COLOR_RENDER_IDS: VisualizerColorRenderMode[] = [
  'chromatic-spectrum',
  'gradient-sweep',
  'energy-chromatic',
  'iridescent',
];

export const COLOR_RENDER_LABELS: Record<VisualizerColorRenderMode, string> = {
  'chromatic-spectrum': 'Chromatic Spectrum',
  'gradient-sweep': 'Gradient Sweep',
  'energy-chromatic': 'Energy Chromatic',
  iridescent: 'Iridescent',
};

/** Short form for the Inspector's pill badge. */
export const COLOR_RENDER_BADGES: Record<VisualizerColorRenderMode, string> = {
  'chromatic-spectrum': 'SPECTRUM',
  'gradient-sweep': 'SWEEP',
  'energy-chromatic': 'ENERGY',
  iridescent: 'IRIDESCENT',
};

export const COLOR_RENDER_NOTES: Record<VisualizerColorRenderMode, string> = {
  'chromatic-spectrum': '개별 Bar/Dot마다 다른 색 · 인접 유닛은 부드럽게 연결 · 링 연결부 이음새 없음',
  'gradient-sweep': '여러 색의 띠가 도형을 따라 이동 · 원형은 원주 순환, 직선은 좌우 이동',
  'energy-chromatic': 'FFT 진폭 비례로 색·밝기 변화 · Reactivity 0이면 음악이 색을 바꾸지 않음',
  iridescent: '위치·시간 기반 홀로그램/오로라 색 보간 · 선명한 윤곽 유지 · 점멸 없음',
};

/** Direction of the travelling band (Gradient Sweep) — and of the aurora drift. */
export type ColorRenderDirection = 'forward' | 'reverse' | 'pingpong';

export const COLOR_DIRECTION_IDS: ColorRenderDirection[] = ['forward', 'reverse', 'pingpong'];

export const COLOR_DIRECTION_LABELS: Record<ColorRenderDirection, string> = {
  forward: '순방향',
  reverse: '역방향',
  pingpong: '왕복',
};

export interface ColorRenderSettings {
  mode: VisualizerColorRenderMode;
  /** 0…1 — chroma of the produced colour. */
  saturation: number;
  /** 0…2 — how much of the colour field the shape spans / how many bands. */
  spread: number;
  /** 0…2 — cycles per second of the travelling field. */
  speed: number;
  /** 0…1 — how much the FFT amplitude lifts brightness/chroma (0 = none). */
  reactivity: number;
  /** Recovery of the band direction. */
  direction: ColorRenderDirection;
  /** User's own core colour; absent = the existing `coreColorMode`. */
  coreColor: string | null;
  /** 0…2 — bloom multiplier, independent of the geometry's own glow. */
  glowIntensity: number;
}

const clamp = (value: number, min: number, max: number) => (value < min ? min : value > max ? max : value);
const clamp01 = (value: number) => clamp(value, 0, 1);
const TAU = Math.PI * 2;

/** True when the config asks for one of the four V3 colour rendering modes. */
export function isColorRenderMode(value: unknown): value is VisualizerColorRenderMode {
  return typeof value === 'string' && (COLOR_RENDER_IDS as string[]).includes(value);
}

/** The stored mode, or `null` for every project that predates V3. */
export function colorRenderMode(config: Pick<VisualizerConfig, 'colorRender'>): VisualizerColorRenderMode | null {
  return isColorRenderMode(config.colorRender) ? config.colorRender : null;
}

function clampDirection(value: unknown): ColorRenderDirection {
  return value === 'reverse' || value === 'pingpong' ? value : 'forward';
}

/** Every V3 colour control, clamped, with the defaults the modes are tuned to. */
export function colorRenderSettings(config: VisualizerConfig): ColorRenderSettings | null {
  const mode = colorRenderMode(config);
  if (!mode) return null;
  return {
    mode,
    saturation: clamp(config.colorSaturation ?? 0.82, 0, 1),
    spread: clamp(config.colorSpread ?? 0.9, 0, 2),
    speed: clamp(config.colorSpeed ?? 0.4, 0, 2),
    reactivity: clamp(config.colorAudioReactivity ?? 0.55, 0, 1),
    direction: clampDirection(config.colorDirection),
    coreColor: isHexColor(config.coreColor) ? config.coreColor : null,
    glowIntensity: clamp(config.glowIntensity ?? 1, 0, 2),
  };
}

// ── colour maths ───────────────────────────────────────────────────────────

export interface Hsl {
  /** 0…360 */
  h: number;
  /** 0…1 */
  s: number;
  /** 0…1 */
  l: number;
}

function toRgb(hex: string): [number, number, number] {
  const value = hex.trim().replace('#', '');
  const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value;
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
}

export function hexToHsl(hex: string): Hsl {
  const [r255, g255, b255] = toRgb(hex);
  const r = r255 / 255;
  const g = g255 / 255;
  const b = b255 / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
  else if (max === g) h = ((b - r) / d + 2) * 60;
  else h = ((r - g) / d + 4) * 60;
  return { h, s, l };
}

function toHexChannel(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value * 255)))
    .toString(16)
    .padStart(2, '0');
}

export function hslToHex(h: number, s: number, l: number): string {
  const sat = clamp01(s);
  const light = clamp01(l);
  const hue = ((h % 360) + 360) % 360;
  if (sat === 0) {
    const grey = toHexChannel(light);
    return `#${grey}${grey}${grey}`;
  }
  const c = (1 - Math.abs(2 * light - 1)) * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = light - c / 2;
  let rgb: [number, number, number];
  if (hue < 60) rgb = [c, x, 0];
  else if (hue < 120) rgb = [x, c, 0];
  else if (hue < 180) rgb = [0, c, x];
  else if (hue < 240) rgb = [0, x, c];
  else if (hue < 300) rgb = [x, 0, c];
  else rgb = [c, 0, x];
  return `#${toHexChannel(rgb[0] + m)}${toHexChannel(rgb[1] + m)}${toHexChannel(rgb[2] + m)}`;
}

/**
 * The hues the mode starts from: the user's own gradient stops when they set
 * some, else the two colours every visualizer already carries. Hues are laid on
 * the wheel in the order they are given, so a user colour pair defines the two
 * ends of the band instead of being folded into one average.
 */
export function anchorHues(config: Pick<VisualizerConfig, 'gradientStops' | 'color1' | 'color2'>): number[] {
  const stops = Array.isArray(config.gradientStops) ? config.gradientStops.filter(isHexColor).slice(0, 4) : [];
  const source = stops.length >= 2 ? stops : [config.color1, config.color2].filter(isHexColor);
  const hues = (source.length ? source : ['#8f7bff', '#3fe6d0']).map((hex) => hexToHsl(hex).h);
  return hues.length >= 2 ? hues : [...hues, (hues[0] + 140) % 360];
}

/** A hue along the anchor list, wrapping: 0 → first anchor, 1 → first again. */
function hueAlong(anchors: number[], t: number): number {
  if (anchors.length === 0) return 0;
  if (anchors.length === 1) return anchors[0];
  const wrapped = ((t % 1) + 1) % 1;
  const scaled = wrapped * anchors.length;
  const index = Math.floor(scaled) % anchors.length;
  const next = (index + 1) % anchors.length;
  const frac = scaled - Math.floor(scaled);
  // Shortest way round the wheel keeps a two-colour band pastel instead of
  // dragging it through the muddy middle of the spectrum.
  const from = anchors[index];
  const to = anchors[next];
  let delta = to - from;
  if (delta > 180) delta -= 360;
  if (delta < -180) delta += 360;
  return from + delta * frac;
}

/**
 * A spatial colour coordinate that a closed shape can wrap (FIX-02).
 *
 * A hue that travels around a ring must return to where it started, so the
 * spatial term on a ring is `turns · u` with a whole number of `turns`; the
 * fraction of `spread` is not thrown away but rides as a smooth periodic wobble
 * (`sin(2πu)`), which is itself back at its start after one revolution. Both
 * parts are pure functions of `u`, so neighbouring units stay adjacent in
 * colour and the last real unit meets the first one exactly as every other pair
 * of neighbours does.
 *
 * On a row the ends are different places, so the coordinate is the plain ramp.
 */
function spatialCoordinate(spread: number, position: number, circular: boolean, wobbleDegrees = 90): number {
  if (!circular) return spread * position;
  if (spread < 1e-4) return 0;
  const turns = Math.round(spread);
  const residue = spread - turns;
  if (turns === 0) return (wobbleDegrees / 360) * residue * Math.sin(TAU * position);
  return turns * position + (wobbleDegrees / 360) * residue * Math.sin(TAU * position);
}

/**
 * Position of a ping-pong band at a moment (FIX-03).
 *
 * The old form flipped the sign of the travel at every zero crossing, which
 * teleported the band through half a cycle of hue in one frame. A triangle wave
 * is the integral of that same flipping velocity: it has exactly the same
 * back-and-forth rhythm but its value is continuous, so the band slows, turns
 * around and comes back without a jump. `speed · 0` freezes it.
 */
function pingpongTravel(time: number, speed: number): number {
  const phase = time * speed * 0.25;
  const triangle = (2 / Math.PI) * Math.asin(Math.sin(TAU * phase)); // -1 … 1, continuous
  return triangle * 0.25;
}

/**
 * Colour of one unit.
 *
 * `u` is the unit's position along the shape (0…1), `energy` is the FFT
 * amplitude of that unit (0…1.3 in the analysed field) and `time` is the frame
 * clock in seconds — the same three values the preview and the renderer hand
 * the drawing code. `circular` says the shape joins its last unit to its first
 * (FIX-02).
 */
export function colorRenderAt(
  config: VisualizerConfig,
  u: number,
  energy: number,
  time: number,
  circular = false,
): string | null {
  const settings = colorRenderSettings(config);
  if (!settings) return null;
  const anchors = anchorHues(config);
  const baseHue = anchors[0];
  // A silent or not-yet-analysed frame can hand over a non-finite amplitude;
  // it is read as silence so the colour is still a real colour.
  const raw = Number.isFinite(energy) ? energy : 0;
  const e = clamp01(raw > 1 ? raw / 1.3 : raw);
  const position = ((u % 1) + 1) % 1;
  // FIX-06 — Audio Reactivity is the *only* gate between the music and the
  // colour: every amplitude term below is multiplied by it, so 0 changes no
  // colour at all and 1 takes the full swing. Spatial and temporal terms are
  // never scaled by it (they are not the music).
  const react = settings.reactivity;
  const lift = react * e;

  switch (settings.mode) {
    case 'chromatic-spectrum': {
      // 0 spread = one colour, 1 = the whole wheel once around the shape.
      const hue = baseHue + 360 * spatialCoordinate(settings.spread, position, circular);
      const sat = settings.saturation * (1 - 0.18 * react + 0.18 * react * e);
      const light = clamp(0.52 + 0.24 * lift, 0.3, 0.84);
      return hslToHex(hue, sat, light);
    }
    case 'gradient-sweep': {
      // The band rides at `speed` cycles per second. One cycle is the anchor
      // list; `spread` decides how many bands fit around the shape (a whole
      // number of them on a ring, so the seam closes).
      const travel =
        settings.direction === 'pingpong'
          ? pingpongTravel(time, settings.speed)
          : time * settings.speed * 0.18 * (settings.direction === 'reverse' ? -1 : 1);
      const spatial = spatialCoordinate(settings.spread, position, circular, 60);
      const hue = hueAlong(anchors, spatial - travel);
      const sat = settings.saturation * (0.9 + 0.1 * lift);
      const light = clamp(0.56 + 0.18 * lift, 0.32, 0.86);
      return hslToHex(hue, sat, light);
    }
    case 'energy-chromatic': {
      // Quiet → the base hue, dim and soft; loud → further round the wheel and
      // brighter. The amplitude term is scaled by Reactivity, so at 0 the whole
      // shape keeps one calm field that the music cannot move; the small
      // position term is spatial, not musical, and stays either way.
      const reach = react * (0.18 + 0.72 * Math.pow(e, 0.85));
      const hue = hueAlong(anchors, spatialCoordinate(0.16 * Math.max(0.25, settings.spread), position, circular, 40) + reach * Math.max(0.25, settings.spread));
      const sat = settings.saturation * (1 - 0.5 * react + 0.5 * react * Math.pow(e, 0.7));
      const light = clamp(0.56 + 0.38 * Math.pow(e, 0.75) * react, 0.24, 0.9);
      return hslToHex(hue, sat, light);
    }
    case 'iridescent': {
      // Two slow waves over position, plus a very slow drift in time: a
      // continuous holographic field with no frame-to-frame jump. Every spatial
      // harmonic turns a whole number of times, so the field is periodic around
      // a ring (FIX-02); the fraction of `spread` rides as the same periodic
      // wobble as everywhere else.
      const turns = Math.max(1, Math.round(1 + settings.spread));
      const residue = 1 + settings.spread - turns;
      const phase = turns * position + residue * 0.5 * Math.sin(TAU * position) - time * settings.speed * 0.06;
      const hue =
        baseHue +
        96 * Math.sin(TAU * phase) +
        46 * Math.sin(TAU * 2 * phase + 0.31) +
        18 * Math.cos(TAU * (3 * position + time * settings.speed * 0.02));
      const sat = settings.saturation * (1 - 0.16 * react + 0.16 * react * e);
      const light = clamp(
        0.66 + 0.09 * Math.sin(TAU * (2 * phase + 0.1)) - 0.04 * Math.cos(TAU * phase) + 0.08 * lift,
        0.52,
        0.88,
      );
      return hslToHex(hue, sat, light);
    }
    default:
      return null;
  }
}

export type UnitColorFn = (u: number, energy: number) => string;

/**
 * The per-unit painter the V2 drawing code uses, or `null` when the layer has
 * no V3 colour mode (the existing paint is then used unchanged).
 *
 * `circular` must be true for a shape whose last unit neighbours its first
 * (circular / elliptical / liquid / tunnel); it makes the colour field wrap.
 */
export function unitColorizer(config: VisualizerConfig, time: number, circular = false): UnitColorFn | null {
  if (!colorRenderMode(config)) return null;
  return (u: number, energy: number) => colorRenderAt(config, u, energy, time, circular) ?? '#ffffff';
}

/** Bloom multiplier from the colour system, independent of the geometry's glow. */
export function glowIntensityOf(config: VisualizerConfig): number {
  return clamp(config.glowIntensity ?? 1, 0, 2);
}
