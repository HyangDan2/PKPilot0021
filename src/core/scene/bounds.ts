/**
 * Layer bounds (WO-07).
 *
 * A layer's `transform` is an authoring box; the graphic inside it is smaller
 * for most looks — a ring sits at `radius` of the box, a row grows up from the
 * bottom edge, a ribbon meanders through the middle of a tall box — and a peak
 * reaches a little past the box on purpose (see `reach.ts`). Drawing the
 * selection box on the transform therefore framed the graphic with a wide empty
 * margin, and the handles sat far away from the thing they resize.
 *
 * Everything here answers the two questions the editor asks:
 *
 *   how big is the graphic?          → `layerContentBox` / `contentCorners`
 *   where are its handles?           → `contentHandlePoints`, `contentHandleAt`
 *   what transform does this drag mean? → `resizeTransformFromContent`
 *
 * The content box is a linear map of the transform box (same centre, extents
 * proportional to w/h), which is what makes a drag on the graphic's own edge
 * scale the layer about the opposite edge of the graphic — the picture then
 * follows the finger even though the graphic is not the whole box.
 */

import { HANDLE_IDS, normalizeTransform, rotate, transformToPx, type HandleId, type Point } from './geometry';
import type { CompSize } from './defaults';
import type { Layer, LayerTransform, VisualizerConfig } from './types';
import { clampGeometry } from '../visualizer/v2/types';
import { visualizerContentRect } from '../visualizer/v2/extent';

/** A box relative to the layer centre, unrotated, in composition pixels. */
export interface ContentBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

const MIN_PX = 8;
const MAX_SCALE = 20;

function boxOf(w: number, h: number): ContentBox {
  return { x: -w / 2, y: -h / 2, w, h };
}

/**
 * The box a layer's graphic paints, in composition pixels, relative to the layer
 * centre and before rotation.
 *
 * The envelope is computed from the config alone (no frame, no time), so it
 * covers the loudest peak the music can draw without the selection jittering
 * with the beat.
 */
export function layerContentBox(layer: Layer, comp: CompSize, transform: LayerTransform = layer.transform): ContentBox {
  const rect = transformToPx(transform, comp);
  if (layer.type === 'visualizer') {
    const config = layer.data as VisualizerConfig;
    if (clampGeometry(config.geometry)) {
      return visualizerContentRect(config, { x: -rect.w / 2, y: -rect.h / 2, w: rect.w, h: rect.h });
    }
  }
  return boxOf(rect.w, rect.h);
}

/** Empty margin the graphic leaves inside the layer box, in px (0 = tight). */
export function contentPadding(layer: Layer, comp: CompSize, transform: LayerTransform = layer.transform): number {
  const rect = transformToPx(transform, comp);
  const box = layerContentBox(layer, comp, transform);
  return Math.max(0, (rect.w - box.w) / 2, (rect.h - box.h) / 2);
}

/** Rotated corners of the graphic, in composition pixels (nw, ne, se, sw). */
export function contentCorners(layer: Layer, comp: CompSize, transform: LayerTransform = layer.transform): Point[] {
  const rect = transformToPx(transform, comp);
  const box = layerContentBox(layer, comp, transform);
  const local: Point[] = [
    { x: box.x, y: box.y },
    { x: box.x + box.w, y: box.y },
    { x: box.x + box.w, y: box.y + box.h },
    { x: box.x, y: box.y + box.h },
  ];
  return local.map((corner) => {
    const r = rotate(corner, transform.rotation);
    return { x: rect.cx + r.x, y: rect.cy + r.y };
  });
}

/** A point of the content box (local px) in composition coordinates. */
export function contentPoint(local: Point, transform: LayerTransform, comp: CompSize): Point {
  const rect = transformToPx(transform, comp);
  const r = rotate(local, transform.rotation);
  return { x: rect.cx + r.x, y: rect.cy + r.y };
}

/** Handle positions on the graphic, in painting order (nw, n, ne, e, se, s, sw, w). */
export function contentHandlePoints(
  layer: Layer,
  comp: CompSize,
  transform: LayerTransform = layer.transform,
): Record<HandleId, Point> {
  const box = layerContentBox(layer, comp, transform);
  const x0 = box.x;
  const x1 = box.x + box.w;
  const y0 = box.y;
  const y1 = box.y + box.h;
  const mx = x0 + box.w / 2;
  const my = y0 + box.h / 2;
  const local: Record<HandleId, Point> = {
    nw: { x: x0, y: y0 },
    n: { x: mx, y: y0 },
    ne: { x: x1, y: y0 },
    e: { x: x1, y: my },
    se: { x: x1, y: y1 },
    s: { x: mx, y: y1 },
    sw: { x: x0, y: y1 },
    w: { x: x0, y: my },
  };
  const out = {} as Record<HandleId, Point>;
  for (const id of HANDLE_IDS) out[id] = contentPoint(local[id], transform, comp);
  return out;
}

/** Which handle of the graphic is under `point`, if any. */
export function contentHandleAt(
  layer: Layer,
  comp: CompSize,
  point: Point,
  tolerancePx = 10,
  transform: LayerTransform = layer.transform,
): HandleId | null {
  const handles = contentHandlePoints(layer, comp, transform);
  for (const id of HANDLE_IDS) {
    const handle = handles[id];
    if (Math.hypot(handle.x - point.x, handle.y - point.y) <= tolerancePx) return id;
  }
  return null;
}

/** Centre of the rotation grip, `offsetPx` above the graphic's top edge. */
export function contentRotationHandlePoint(
  layer: Layer,
  comp: CompSize,
  transform: LayerTransform = layer.transform,
  offsetPx = 34,
): Point {
  const box = layerContentBox(layer, comp, transform);
  const rect = transformToPx(transform, comp);
  const grip = rotate({ x: 0, y: box.y - offsetPx }, transform.rotation);
  return { x: rect.cx + grip.x, y: rect.cy + grip.y };
}

export function contentRotationHandleAt(
  layer: Layer,
  comp: CompSize,
  point: Point,
  tolerancePx = 12,
  transform: LayerTransform = layer.transform,
  offsetPx = 34,
): boolean {
  const grip = contentRotationHandlePoint(layer, comp, transform, offsetPx);
  return Math.hypot(grip.x - point.x, grip.y - point.y) <= tolerancePx;
}

/**
 * True when the graphic is limited by the box's short side, so it can only be
 * scaled uniformly: a true-circle ring, the liquid blob and the tunnel keep their
 * proportions whatever the box's other axis says.
 */
export function contentIsMinBound(layer: Layer, comp: CompSize, transform: LayerTransform = layer.transform): boolean {
  const base = layerContentBox(layer, comp, transform);
  const wider = layerContentBox(layer, comp, { ...transform, w: transform.w * 1.05 });
  const taller = layerContentBox(layer, comp, { ...transform, h: transform.h * 1.05 });
  const grewW = Math.abs(wider.w - base.w) > 0.5;
  const grewH = Math.abs(taller.h - base.h) > 0.5;
  return !grewW || !grewH;
}

/**
 * Resize from a handle on the graphic.
 *
 * The target is the graphic's own box: the edge under the pointer follows the
 * pointer and the opposite edge of the graphic stays where it is, so the picture
 * behaves like the thing that was grabbed even though the layer box around it is
 * bigger. A short-side-bound graphic (a true-circle ring) scales uniformly,
 * because widening its box alone cannot widen the circle.
 */
export function resizeTransformFromContent(
  layer: Layer,
  t: LayerTransform,
  handle: HandleId,
  dxPx: number,
  dyPx: number,
  comp: CompSize,
  options: { keepAspect?: boolean } = {},
): LayerTransform {
  const base = layerContentBox(layer, comp, t);
  const local = rotate({ x: dxPx, y: dyPx }, -t.rotation);
  const east = handle.includes('e');
  const west = handle.includes('w');
  const south = handle.includes('s');
  const north = handle.includes('n');

  let cw = east ? base.w + local.x : west ? base.w - local.x : base.w;
  let ch = south ? base.h + local.y : north ? base.h - local.y : base.h;
  cw = Math.max(MIN_PX, cw);
  ch = Math.max(MIN_PX, ch);


  /**
   * The transform scale that makes the graphic's own box the requested size.
   *
   * The content box is a function of the transform, not a multiple of it: an AE
   * ring follows its radius and the reach left to the layer edge, so a 1 % wider
   * layer is not 1 % wider graphic. Two multiplicative steps solve that
   * `wanted = f(scale)` for the scale, which is what makes the edge under the
   * pointer follow the pointer (V2.4 / FIX-03).
   */
  const scaleFor = (axis: 'w' | 'h', want: number): number => {
    const value = axis === 'w' ? t.w : t.h;
    const probe = 1.25;
    const at = (scale: number) => {
      const box = axis === 'w' ? layerContentBox(layer, comp, { ...t, w: value * scale }) : layerContentBox(layer, comp, { ...t, h: value * scale });
      return axis === 'w' ? box.w : box.h;
    };
    // The graphic may be bound by its short side (a true circle): the dragged
    // axis then cannot grow it, and the handle scales the whole shape instead.
    const start = at(1);
    const startSlope = (at(probe) - start) / ((probe - 1) * value);
    if (Math.abs(startSlope) * value < 1e-3) return want / Math.max(0.5, start);
    // Otherwise the envelope is the maximum over the shape's units, so it is
    // only piecewise linear in the transform; local Newton steps land on the
    // scale whose graphic is exactly the requested size.
    let scale = 1;
    for (let step = 0; step < 3; step += 1) {
      const got = at(scale);
      if (Math.abs(got - want) < 0.25) break;
      const next = scale * probe;
      const slope = (at(next) - got) / ((next - scale) * value);
      scale = Math.max(0.01, scale + (want - got) / (Math.abs(slope) < 1e-6 ? 1 : slope * value));
    }
    return scale;
  };

  let sx = 1;
  let sy = 1;
  if (options.keepAspect) {
    // One scale for both axes: the ratio the layer had is the ratio it keeps.
    const driven = handle.length === 2 ? Math.max(cw / base.w, ch / base.h) : east || west ? cw / base.w : ch / base.h;
    const wantW = base.w * Math.max(MIN_PX / base.w, driven);
    sx = scaleFor('w', wantW);
    sy = sx;
  } else {
    sx = east || west ? scaleFor('w', cw) : 1;
    sy = south || north ? scaleFor('h', ch) : 1;
  }
  if (contentIsMinBound(layer, comp, t)) {
    // One scale for both axes, or the graphic would deform in a way it cannot.
    const uniform = Math.max(sx, sy);
    sx = uniform;
    sy = uniform;
  }
  sx = Math.min(MAX_SCALE, sx);
  sy = Math.min(MAX_SCALE, sy);

  const sized: LayerTransform = { ...t, w: t.w * sx, h: t.h * sy };
  const after = layerContentBox(layer, comp, sized);
  const anchorX = east ? base.x : west ? base.x + base.w : base.x + base.w / 2;
  const anchorY = south ? base.y : north ? base.y + base.h : base.y + base.h / 2;
  const movedX = east ? after.x : west ? after.x + after.w : after.x + after.w / 2;
  const movedY = south ? after.y : north ? after.y + after.h : after.y + after.h / 2;
  const shift = rotate({ x: anchorX - movedX, y: anchorY - movedY }, t.rotation);

  return normalizeTransform({
    ...sized,
    x: t.x + shift.x / comp.width,
    y: t.y + shift.y / comp.height,
  });
}
