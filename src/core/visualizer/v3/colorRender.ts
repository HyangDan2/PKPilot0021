/**
 * Visualizer V3 — Colour Rendering Modes (Gate 1 / TRACK 1).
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
 *                       shape — so neighbours differ only slightly and the seam
 *                       of a ring closes on the same hue it started with.
 *   gradient-sweep      a multi-colour band travels along the shape. On a ring
 *                       it runs around the circumference, on a row it runs
 *                       left→right (or the reverse), at `colorSpeed`.
 *   energy-chromatic    colour and brightness read only the FFT amplitude:
 *                       quiet units sit near the base hue and dim, loud ones
 *                       swing to the accent hue and glow.
 *   iridescent          position *and* time blend through a slow holographic
 *                       pastel field. Temporal frequency is deliberately low
 *                       (≤ 0.2 Hz at the default speed) so the outline stays
 *                       crisp and nothing flickers.
 *
 * Everything here is a pure function of `(config, u, energy, time)` — no state,
 * no `Math.random()` — so the preview and the offline renderer agree frame for
 * frame, and the Unit tests can pin the exact colours.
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
  'energy-chromatic': 'FFT 진폭만으로 색·밝기 변화 · 음악이 센 영역을 강조',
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
  /** 0…1 — how much the FFT amplitude lifts brightness/chroma. */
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
  let from = anchors[index];
  let to = anchors[next];
  let delta = to - from;
  if (delta > 180) delta -= 360;
  if (delta < -180) delta += 360;
  return from + delta * frac;
}

/**
 * Colour of one unit.
 *
 * `u` is the unit's position along the shape (0…1, the ring wraps), `energy` is
 * the FFT amplitude of that unit (0…1.3 in the analysed field) and `time` is the
 * frame clock in seconds — the same three values the preview and the renderer
 * hand the drawing code.
 */
export function colorRenderAt(
  config: VisualizerConfig,
  u: number,
  energy: number,
  time: number,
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
  const lift = settings.reactivity * e;

  switch (settings.mode) {
    case 'chromatic-spectrum': {
      // 0 spread = one colour, 1 = the whole wheel once around the shape. The
      // hue is continuous in `u`, so adjacent units are a few degrees apart and
      // the ring's last unit meets its first with no seam.
      const hue = baseHue + settings.spread * 360 * position;
      const sat = settings.saturation * (0.82 + 0.18 * e);
      const light = clamp(0.52 + 0.22 * lift - 0.05 * (1 - e), 0.3, 0.82);
      return hslToHex(hue, sat, light);
    }
    case 'gradient-sweep': {
      // The band rides at `speed` cycles per second. One cycle is the anchor
      // list; `spread` decides how many bands fit around the shape.
      const bands = Math.max(1, settings.spread);
      const direction =
        settings.direction === 'reverse'
          ? -1
          : settings.direction === 'pingpong'
            ? Math.sign(Math.sin(TAU * time * settings.speed * 0.25)) || 1
            : 1;
      const travel = time * settings.speed * 0.18 * direction;
      const hue = hueAlong(anchors, position * bands - travel);
      const sat = settings.saturation * (0.9 + 0.1 * e);
      const light = clamp(0.56 + 0.18 * lift, 0.32, 0.86);
      return hslToHex(hue, sat, light);
    }
    case 'energy-chromatic': {
      // Quiet → the base hue, dim and soft; loud → further round the wheel and
      // brighter. Only the amplitude decides, so a silent shape reads as one
      // calm colour instead of a random field.
      const reach = 0.18 + 0.72 * Math.pow(e, 0.85);
      const hue = hueAlong(anchors, reach * Math.max(0.25, settings.spread));
      const sat = settings.saturation * (0.45 + 0.55 * Math.pow(e, 0.7));
      const light = clamp(0.3 + 0.5 * Math.pow(e, 0.75) + 0.06 * lift, 0.24, 0.9);
      return hslToHex(hue, sat, light);
    }
    case 'iridescent': {
      // Two slow, incommensurate waves over position, plus a very slow drift in
      // time: a continuous holographic field with no frame-to-frame jump.
      const phase = position * (1 + settings.spread * 1.0) - time * settings.speed * 0.06;
      const hue =
        baseHue +
        96 * Math.sin(TAU * phase) +
        46 * Math.sin(TAU * (phase * 0.5 + 0.31)) +
        18 * Math.cos(TAU * (position * 2.3 + time * settings.speed * 0.02));
      const sat = settings.saturation * (0.62 + 0.16 * e);
      const light = clamp(0.66 + 0.09 * Math.sin(TAU * (phase * 1.3 + 0.1)) - 0.04 * Math.cos(TAU * phase) + 0.08 * lift, 0.52, 0.88);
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
 */
export function unitColorizer(config: VisualizerConfig, time: number): UnitColorFn | null {
  if (!colorRenderMode(config)) return null;
  return (u: number, energy: number) => colorRenderAt(config, u, energy, time) ?? '#ffffff';
}

/** Bloom multiplier from the colour system, independent of the geometry's glow. */
export function glowIntensityOf(config: VisualizerConfig): number {
  return clamp(config.glowIntensity ?? 1, 0, 2);
}
