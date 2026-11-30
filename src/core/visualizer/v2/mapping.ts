/**
 * Visualizer engine V2.1 — spectrum → shape mapping (WO-06).
 *
 * The FFT engine is untouched: it still produces the same log-spaced, tilted and
 * smoothed bar field it always did, one `Float32Array` of 0…1. What changes is
 * how that field is laid out on a shape.
 *
 * A field laid out 1:1 (`raw`) is faithful, but a mix is bass-heavy: the first
 * fifth of the bars carries most of the energy, so on a ring the lowest band
 * lights one contiguous sector while the rest of the circle sits still — the
 * "only one direction moves" artifact. V2.1 adds three more layouts:
 *
 *   raw        the field in analysis order (what every earlier version drew)
 *   balanced   the same order, with a rising gain and a soft compression so the
 *              quiet end of the mix moves too — the ring reacts all the way round
 *   symmetric  the field mirrored about the top axis: the shape is symmetric
 *   repeated   the field tiled two to four times around the shape
 *
 * Every layout is a permutation/interpolation of the same field: nothing here
 * invents energy, so musical reactivity is preserved in all four, and every
 * value is a pure function of the input array — the preview and the export read
 * the same table at the same moment.
 */

import type { VisualizerGeometryId } from './types';

export type VisualizerSpectrumMapId = 'raw' | 'balanced' | 'symmetric' | 'repeated';

/** UI order: the balanced layout first because it is the ring default. */
export const SPECTRUM_MAP_IDS: VisualizerSpectrumMapId[] = ['balanced', 'raw', 'symmetric', 'repeated'];

export const SPECTRUM_MAP_LABELS: Record<VisualizerSpectrumMapId, string> = {
  raw: 'Raw',
  balanced: 'Balanced',
  symmetric: 'Symmetric',
  repeated: 'Repeated',
};

export const SPECTRUM_MAP_NOTES: Record<VisualizerSpectrumMapId, string> = {
  raw: '분석 순서 그대로 — 저역이 한쪽에 몰려 보일 수 있습니다',
  balanced: '저역을 살짝 눌러 고역까지 고르게 반응시킵니다 (원형 기본)',
  symmetric: '위쪽 축을 기준으로 좌우 대칭으로 배치',
  repeated: '스펙트럼을 2~4번 반복해 촘촘하게 채웁니다',
};

/** True for the shapes whose units wrap around a ring. */
export function isRingGeometry(geometry: VisualizerGeometryId | null | undefined): boolean {
  return geometry === 'circular' || geometry === 'elliptical';
}

/**
 * The layout a layer uses when it names none.
 *
 * A ring gets `balanced` (WO-06: the bass should not own one sector), every
 * other shape keeps `raw` so an existing row or ribbon layer draws exactly the
 * picture it drew before this field existed.
 */
export function defaultSpectrumMap(geometry: VisualizerGeometryId | null | undefined): VisualizerSpectrumMapId {
  return isRingGeometry(geometry) ? 'balanced' : 'raw';
}

export function isSpectrumMap(value: unknown): value is VisualizerSpectrumMapId {
  return typeof value === 'string' && (SPECTRUM_MAP_IDS as string[]).includes(value);
}

/** The stored layout when it is valid, else the geometry's default. */
export function resolveSpectrumMap(
  geometry: VisualizerGeometryId | null | undefined,
  value: unknown,
): VisualizerSpectrumMapId {
  return isSpectrumMap(value) ? value : defaultSpectrumMap(geometry);
}

/** The read order of the symmetric layout: low→high, then high→low. */
export function symmetricOrder(count: number): number[] {
  const order: number[] = [];
  for (let index = 0; index < count; index += 1) {
    order.push(index < count / 2 ? index : count - 1 - index);
  }
  return order;
}

/**
 * How many times the repeated layout tiles the field. Denser rings get more
 * copies so the tiling stays visible at the thickness the renderer uses.
 */
export function repeatCount(count: number): number {
  if (count >= 96) return 4;
  if (count >= 48) return 3;
  return 2;
}

/** Per-unit gain of the balanced layout (low end trimmed, top end lifted). */
export function balanceGain(t: number): number {
  return 0.72 + 1.0 * Math.pow(Math.min(1, Math.max(0, t)), 0.8);
}

/** Soft compression of the balanced layout: quiet units still move. */
export const BALANCE_GAMMA = 0.78;

/** Wrapped linear sample of a field at a fractional position (0…1). */
function sampleWrapped(values: Float32Array, position: number): number {
  const count = values.length;
  if (!count) return 0;
  const wrapped = ((position % 1) + 1) % 1;
  const scaled = wrapped * count;
  const index = Math.floor(scaled) % count;
  const next = (index + 1) % count;
  const frac = scaled - Math.floor(scaled);
  return values[index] * (1 - frac) + values[next] * frac;
}

/**
 * Lays a bar field out for a shape. The returned array always has the same
 * length as the input, and holds only values the input already held.
 */
export function mapSpectrum(values: Float32Array, mode: VisualizerSpectrumMapId): Float32Array {
  const count = values.length;
  if (!count || mode === 'raw') return Float32Array.from(values);

  if (mode === 'balanced') {
    // One pass in analysis order — the shape keeps its musical direction — with
    // a rising gain that offsets the roll-off of a mix and a soft compression
    // that lets a quiet passage still move. Nothing is reordered, so neighbouring
    // units stay neighbours and the picture reads as music rather than as a comb.
    const out = new Float32Array(count);
    for (let i = 0; i < count; i += 1) {
      const t = count === 1 ? 0 : i / (count - 1);
      const gained = Math.max(0, (values[i] ?? 0) * balanceGain(t));
      out[i] = gained <= 0 ? 0 : Math.pow(Math.min(1.35, gained), BALANCE_GAMMA);
    }
    return out;
  }

  if (mode === 'symmetric') {
    const order = symmetricOrder(count);
    const out = new Float32Array(count);
    for (let i = 0; i < count; i += 1) out[i] = values[order[i]] ?? 0;
    return out;
  }

  const repeats = repeatCount(count);
  const out = new Float32Array(count);
  for (let i = 0; i < count; i += 1) out[i] = sampleWrapped(values, (i / count) * repeats);
  return out;
}
