/**
 * VFX layer vocabulary (Gate 1 Phase 1 · Gate 2 Phase 2).
 *
 * Six effects — Phase 1 Stardust, Lens Flare, Aurora Mist and Phase 2
 * Shockwave, Light Streak, Prism Light — share one layer type and one set of
 * controls. The table below says which controls each effect *really* reads, and
 * the Inspector renders only those, so a control that does nothing is never
 * shown to the user.
 */

import type { VfxData, VfxKind } from '../scene/types';

export const VFX_KIND_IDS: VfxKind[] = [
  'stardust',
  'lens-flare',
  'aurora-mist',
  'shockwave',
  'light-streak',
  'prism-light',
];

/** Phase 1 effects shipped in Gate 1; the rest arrived in Gate 2. */
export const VFX_PHASE1_KINDS: VfxKind[] = ['stardust', 'lens-flare', 'aurora-mist'];
export const VFX_PHASE2_KINDS: VfxKind[] = ['shockwave', 'light-streak', 'prism-light'];

/**
 * The four cool tones the Aurora Mist palette is built from. The Inspector shows
 * them as quick swatches under the Color field; the veil itself turns each of
 * them no more than ~25° on the wheel, so no choice turns into a rainbow.
 */
export const AURORA_MIST_PALETTE: Array<{ id: string; label: string; hex: string }> = [
  { id: 'ice-blue', label: 'Ice Blue', hex: '#a5d8f2' },
  { id: 'cyan', label: 'Cyan', hex: '#7fe6e0' },
  { id: 'soft-violet', label: 'Soft Violet', hex: '#bfa9ff' },
  { id: 'pale-aurora-green', label: 'Pale Aurora Green', hex: '#a9e8c4' },
];

export const VFX_KIND_LABELS: Record<VfxKind, string> = {
  stardust: 'Stardust',
  'lens-flare': 'Lens Flare',
  'aurora-mist': 'Aurora Mist',
  shockwave: 'Shockwave',
  'light-streak': 'Light Streak',
  'prism-light': 'Prism Light',
};

export const VFX_KIND_SHORT: Record<VfxKind, string> = {
  stardust: 'DUST',
  'lens-flare': 'FLARE',
  'aurora-mist': 'MIST',
  shockwave: 'WAVE',
  'light-streak': 'STREAK',
  'prism-light': 'PRISM',
};

export const VFX_KIND_NOTES: Record<VfxKind, string> = {
  stardust: '부유하는 발광 입자 — 음악의 저역에 반응해 반짝임이 커집니다',
  'lens-flare': '광학 플레어와 빛의 반짝임 — 렌즈 고스트·방사광·가로 스트리크',
  'aurora-mist': '상단에서 흐르는 얇은 오로라 안개 — 저역 펄스에 맞춰 밝기와 커튼 높이가 살아 움직입니다',
  shockwave: '음악의 저역에 반응하는 동심원 충격파 — 비트마다 파면이 퍼집니다',
  'light-streak': '유려하게 흐르는 빛 궤적 — 휘어진 스트리크와 발광 헤드',
  'prism-light': '프리즘 광학 분산 — 빛줄기가 유리에서 갈라져 스펙트럼 팬으로 퍼집니다',
};

export type VfxControlId =
  | 'intensity'
  | 'density'
  | 'speed'
  | 'scale'
  | 'direction'
  | 'color'
  | 'color2'
  | 'opacity'
  | 'blend'
  | 'audioReactive'
  | 'sensitivity';

export const VFX_CONTROL_LABELS: Record<VfxControlId, string> = {
  intensity: 'Intensity',
  density: 'Density',
  speed: 'Speed',
  scale: 'Scale',
  direction: 'Direction',
  color: 'Color',
  color2: 'Accent Color',
  opacity: 'Opacity',
  blend: 'Blend Mode',
  audioReactive: 'Audio Reactive',
  sensitivity: 'Sensitivity',
};

/**
 * The controls each effect actually reads. Opacity and Blend Mode live on the
 * layer itself (transform opacity / layer blend), which is why they are listed
 * here but edited from the same place as every other layer's.
 *
 * Phase 2: Shockwave has no heading of its own (its rings are concentric), and
 * Prism Light reads both colours — the beam takes `color`, the dispersed fan is
 * seeded from `color2`.
 */
export const VFX_CONTROLS: Record<VfxKind, VfxControlId[]> = {
  stardust: ['intensity', 'density', 'speed', 'scale', 'direction', 'color', 'opacity', 'blend', 'audioReactive', 'sensitivity'],
  'lens-flare': ['intensity', 'density', 'speed', 'scale', 'direction', 'color', 'color2', 'opacity', 'blend', 'audioReactive', 'sensitivity'],
  // Aurora Mist Polish 01 trimmed the veil to the six controls it read. Reactive
  // Polish 02 wires the veil to the music, so it reads Audio Reactive and
  // Sensitivity again — the rest (Density, Direction, Accent Colour) stay out.
  'aurora-mist': ['intensity', 'speed', 'opacity', 'scale', 'color', 'blend', 'audioReactive', 'sensitivity'],
  shockwave: ['intensity', 'density', 'speed', 'scale', 'color', 'color2', 'opacity', 'blend', 'audioReactive', 'sensitivity'],
  'light-streak': ['intensity', 'density', 'speed', 'scale', 'direction', 'color', 'color2', 'opacity', 'blend', 'audioReactive', 'sensitivity'],
  'prism-light': ['intensity', 'density', 'speed', 'scale', 'direction', 'color', 'color2', 'opacity', 'blend', 'audioReactive', 'sensitivity'],
};

export function vfxSupports(kind: VfxKind, control: VfxControlId): boolean {
  return (VFX_CONTROLS[kind] ?? []).includes(control);
}

const clamp = (value: number, min: number, max: number) => (value < min ? min : value > max ? max : value);
/** A stored value that is not a finite number falls back to the effect default. */
const num = (value: unknown, fallback: number): number => {
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number : fallback;
};
const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

export const DEFAULT_VFX: Record<VfxKind, VfxData> = {
  stardust: {
    kind: 'stardust',
    intensity: 1,
    density: 0.55,
    speed: 0.6,
    scale: 1,
    direction: 260,
    color: '#ffe9c4',
    color2: '#9fcbff',
    audioReactive: true,
    sensitivity: 0.8,
    seed: 19881119,
  },
  'lens-flare': {
    kind: 'lens-flare',
    intensity: 0.9,
    density: 0.6,
    speed: 0.4,
    scale: 1,
    direction: 32,
    color: '#fff1d6',
    color2: '#7fb6ff',
    audioReactive: true,
    sensitivity: 0.9,
    seed: 19881119,
  },
  'aurora-mist': {
    kind: 'aurora-mist',
    intensity: 1,
    density: 0.6,
    speed: 0.35,
    scale: 1,
    direction: 0,
    // Ice blue: the mist's palette turns a few degrees either way from this one
    // colour (cyan fringe, soft violet shadow) and never leaves the cool range.
    color: '#a5d8f2',
    color2: '#8f9dff',
    audioReactive: true,
    sensitivity: 0.7,
    seed: 19881119,
  },
  shockwave: {
    kind: 'shockwave',
    intensity: 1,
    density: 0.5,
    speed: 0.7,
    scale: 1,
    direction: 0,
    color: '#8fb4ff',
    color2: '#ffffff',
    audioReactive: true,
    sensitivity: 1,
    seed: 19881119,
  },
  'light-streak': {
    kind: 'light-streak',
    intensity: 1,
    density: 0.7,
    speed: 0.8,
    scale: 1,
    direction: 288,
    color: '#cfe4ff',
    color2: '#ff9ad5',
    audioReactive: true,
    sensitivity: 0.8,
    seed: 19881119,
  },
  'prism-light': {
    kind: 'prism-light',
    intensity: 1.1,
    density: 0.6,
    speed: 0.35,
    scale: 1,
    direction: 18,
    color: '#ffffff',
    color2: '#7bd8ff',
    audioReactive: true,
    sensitivity: 0.8,
    seed: 19881119,
  },
};

/** Fresh VFX data for a kind: its defaults, with any stored values folded in. */
export function makeVfxData(kind: VfxKind, patch: Partial<VfxData> = {}): VfxData {
  const base = { ...DEFAULT_VFX[kind], ...patch, kind };
  return repairVfxData(base, kind);
}

/** Clamps every control of a stored VFX layer so a hand-edited file cannot throw. */
export function repairVfxData(raw: unknown, kind?: VfxKind): VfxData {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Partial<VfxData>;
  const resolvedKind: VfxKind =
    kind ?? ((VFX_KIND_IDS as string[]).includes(String(source.kind)) ? (source.kind as VfxKind) : 'stardust');
  const defaults = DEFAULT_VFX[resolvedKind] ?? DEFAULT_VFX.stardust;
  const hex = (value: unknown, fallback: string) => (typeof value === 'string' && HEX.test(value.trim()) ? value.trim() : fallback);
  return {
    kind: resolvedKind,
    intensity: clamp(num(source.intensity, defaults.intensity), 0, 2),
    density: clamp(num(source.density, defaults.density), 0, 1),
    speed: clamp(num(source.speed, defaults.speed), 0, 3),
    scale: clamp(num(source.scale, defaults.scale), 0.2, 3),
    direction: ((num(source.direction, defaults.direction) % 360) + 360) % 360,
    color: hex(source.color, defaults.color),
    color2: hex(source.color2, defaults.color2),
    audioReactive: source.audioReactive === undefined ? defaults.audioReactive : Boolean(source.audioReactive),
    sensitivity: clamp(num(source.sensitivity, defaults.sensitivity), 0, 2),
    seed: Math.round(clamp(num(source.seed, defaults.seed), 0, 0xffffffff)) >>> 0,
  };
}
