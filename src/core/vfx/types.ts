/**
 * VFX layer vocabulary (Gate 1 / TRACK 2, Phase 1).
 *
 * Three Phase 1 effects — Stardust, Lens Flare, Aurora Mist — share one layer
 * type and one set of controls. The table below says which controls each effect
 * *really* reads, and the Inspector renders only those, so a control that does
 * nothing is never shown to the user.
 */

import type { VfxData, VfxKind } from '../scene/types';

export const VFX_KIND_IDS: VfxKind[] = ['stardust', 'lens-flare', 'aurora-mist'];

export const VFX_KIND_LABELS: Record<VfxKind, string> = {
  stardust: 'Stardust',
  'lens-flare': 'Lens Flare',
  'aurora-mist': 'Aurora Mist',
};

export const VFX_KIND_NOTES: Record<VfxKind, string> = {
  stardust: '부유하는 발광 입자 — 음악의 저역에 반응해 반짝임이 커집니다',
  'lens-flare': '광학 플레어와 빛의 반짝임 — 렌즈 고스트·방사광·가로 스트리크',
  'aurora-mist': '몽환적인 빛과 안개 — 느리게 흐르는 다중 컬러 띠',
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
 */
export const VFX_CONTROLS: Record<VfxKind, VfxControlId[]> = {
  stardust: ['intensity', 'density', 'speed', 'scale', 'direction', 'color', 'opacity', 'blend', 'audioReactive', 'sensitivity'],
  'lens-flare': ['intensity', 'density', 'speed', 'scale', 'direction', 'color', 'color2', 'opacity', 'blend', 'audioReactive', 'sensitivity'],
  'aurora-mist': ['intensity', 'density', 'speed', 'scale', 'direction', 'color', 'color2', 'opacity', 'blend', 'audioReactive', 'sensitivity'],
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
    intensity: 0.85,
    density: 0.6,
    speed: 0.35,
    scale: 1,
    direction: 0,
    color: '#7b5cff',
    color2: '#3fe6d0',
    audioReactive: true,
    sensitivity: 0.7,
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
