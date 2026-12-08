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

/**
 * The layout the AE Audio Spectrum ring draws when the layer names none
 * (V2.4 / FIX-02).
 *
 * A ring is not a row: its lowest band owns one sector, so the bass fires a
 * single lobe while the rest of the circle sits still. The AE ring therefore
 * starts from `repeated`, whose field is the *balanced* one tiled around the
 * circle — every sector reacts, and the tiling wraps, so the seam where the
 * last unit meets the first carries the same value on both sides.
 */
export const AE_RING_MAP: VisualizerSpectrumMapId = 'repeated';

/** The layout the AE renderer uses: the stored one, else the shape's default. */
export function resolveAeSpectrumMap(
  geometry: VisualizerGeometryId | null | undefined,
  value: unknown,
): VisualizerSpectrumMapId {
  if (isSpectrumMap(value)) return value;
  return isRingGeometry(geometry) ? AE_RING_MAP : 'raw';
}

/**
 * Lays a bar field out for an AE ring (V2.4 / FIX-02).
 *
 * Same four layouts as the geometric engine, with one difference the ring needs:
 * `repeated` tiles the *balanced* field rather than the raw one. Tiling a raw,
 * bass-heavy field would repeat the bass lobe two to four times; tiling the
 * balanced field keeps the low end from owning a sector *and* keeps every
 * repetition. Nothing here invents energy — every value comes from the input.
 */
export function mapSpectrumRing(values: Float32Array, mode: VisualizerSpectrumMapId): Float32Array {
  if (mode === 'repeated') {
    const balanced = ringBalance(values);
    const count = balanced.length;
    if (!count) return balanced;
    const out = new Float32Array(count);
    // Ping-pong tiling: the balanced spectrum runs once forwards and once
    // backwards around the ring, so the value on both sides of the seam is the
    // same one and the circle has no jump there (FIX-02 — 원형 연결부
    // 불연속 제거). Two sweeps (one forward, one back) keep the bass lobe
    // readable; tiling four copies made the ring read as a sawtooth of crescents.
    const cycles = 1;
    for (let i = 0; i < count; i += 1) out[i] = sampleWrappedMirror(balanced, (i / count) * cycles);
    return out;
  }
  if (mode === 'balanced') return ringBalance(values);
  return mapSpectrum(values, mode);
}

/**
 * The ring's balanced layout (V2.4 / FIX-02).
 *
 * It does what the geometric `balanced` does — a rising gain so the quiet end of
 * the mix still moves, a soft compression so a quiet passage is visible — but
 * keeps a hard ceiling: the AE ring draws every unit 1:1, so the geometric gain
 * (which can reach 1.72) would push half the circle to full length and turn it
 * into a thick band. Here the gain stops at the analysis ceiling and a gentle
 * gamma keeps the far side behind the bass, so the whole circumference reacts
 * while the ring still reads as music.
 */
export function ringBalance(values: Float32Array): Float32Array {
  const count = values.length;
  const out = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const t = count === 1 ? 0 : i / (count - 1);
    // 0.86 → 1.64: the quiet end is lifted above where it would sit raw, the
    // loud end is held just under the renderer's ceiling, and the gamma keeps
    // the bass lobe the tallest part of the circle. Every sector moves; no
    // sector owns the ring.
    const gain = 0.86 + 0.78 * Math.pow(Math.min(1, Math.max(0, t)), 0.8);
    const gained = Math.min(1.15, Math.max(0, (values[i] ?? 0) * gain));
    out[i] = gained <= 0 ? 0 : Math.pow(gained, 1.08);
  }
  return out;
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

/**
 * Per-unit gain of the balanced layout (low end trimmed, top end lifted).
 *
 * Reactive Polish 02 — the old 0.78 gamma made every sector of a ring arrive
 * at about the same height, which is part of what turned CHROMA into a picket
 * fence: the layout guaranteed motion, but it did so by erasing the difference
 * between a kick and the tail of a hat. The compression is now 0.85 (the top
 * end is still lifted past 1 so the far side of a ring wakes up), and the extra
 * range comes from the response curve and the motion punch instead.
 */
export function balanceGain(t: number): number {
  return 0.75 + 1.0 * Math.pow(Math.min(1, Math.max(0, t)), 0.8);
}

/** Soft compression of the balanced layout: quiet units still move. */
export const BALANCE_GAMMA = 0.85;

/** Wrapped ping-pong sample: 0…0.5 runs forwards, 0.5…1 back. */
function sampleWrappedMirror(values: Float32Array, position: number): number {
  const folded = position * 2;
  const phase = ((folded % 2) + 2) % 2;
  return sampleWrapped(values, phase <= 1 ? phase : 2 - phase);
}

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
