import type { CompSize } from './defaults';
import { frontToBack } from './order';
import type { Layer, LayerTransform } from './types';

export interface Point {
  x: number;
  y: number;
}

export type HandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

export const HANDLE_IDS: HandleId[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

/** Rotation of a vector by `deg` clockwise in screen coordinates (y down). */
export function rotate(vec: Point, deg: number): Point {
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return { x: vec.x * cos - vec.y * sin, y: vec.x * sin + vec.y * cos };
}

export interface RectPx {
  cx: number;
  cy: number;
  w: number;
  h: number;
}

export function transformToPx(t: LayerTransform, comp: CompSize): RectPx {
  return {
    cx: t.x * comp.width,
    cy: t.y * comp.height,
    w: Math.max(1, t.w * comp.width),
    h: Math.max(1, t.h * comp.height),
  };
}

export function pxToTransform(rect: RectPx, t: LayerTransform, comp: CompSize): LayerTransform {
  return {
    ...t,
    x: rect.cx / comp.width,
    y: rect.cy / comp.height,
    w: rect.w / comp.width,
    h: rect.h / comp.height,
  };
}

/** The four corners of a layer in composition pixels, rotation applied. */
export function layerCorners(layer: Pick<Layer, 'transform'>, comp: CompSize): Point[] {
  const rect = transformToPx(layer.transform, comp);
  const half = { x: rect.w / 2, y: rect.h / 2 };
  return [
    { x: -half.x, y: -half.y },
    { x: half.x, y: -half.y },
    { x: half.x, y: half.y },
    { x: -half.x, y: half.y },
  ].map((corner) => {
    const r = rotate(corner, layer.transform.rotation);
    return { x: rect.cx + r.x, y: rect.cy + r.y };
  });
}

export function pointInLayer(layer: Pick<Layer, 'transform'>, comp: CompSize, point: Point): boolean {
  const rect = transformToPx(layer.transform, comp);
  const local = rotate({ x: point.x - rect.cx, y: point.y - rect.cy }, -layer.transform.rotation);
  return Math.abs(local.x) <= rect.w / 2 && Math.abs(local.y) <= rect.h / 2;
}

/** Handle positions, in painting order (nw, n, ne, e, se, s, sw, w). */
export function handlePoints(t: LayerTransform, comp: CompSize): Record<HandleId, Point> {
  const rect = transformToPx(t, comp);
  const hx = rect.w / 2;
  const hy = rect.h / 2;
  const local: Record<HandleId, Point> = {
    nw: { x: -hx, y: -hy },
    n: { x: 0, y: -hy },
    ne: { x: hx, y: -hy },
    e: { x: hx, y: 0 },
    se: { x: hx, y: hy },
    s: { x: 0, y: hy },
    sw: { x: -hx, y: hy },
    w: { x: -hx, y: 0 },
  };
  const out = {} as Record<HandleId, Point>;
  for (const id of HANDLE_IDS) {
    const r = rotate(local[id], t.rotation);
    out[id] = { x: rect.cx + r.x, y: rect.cy + r.y };
  }
  return out;
}

/** Centre of the rotation grip, `offsetPx` above the top edge in layer space. */
export function rotationHandlePoint(t: LayerTransform, comp: CompSize, offsetPx = 34): Point {
  const rect = transformToPx(t, comp);
  const grip = rotate({ x: 0, y: -rect.h / 2 - offsetPx }, t.rotation);
  return { x: rect.cx + grip.x, y: rect.cy + grip.y };
}

export function rotationHandleAt(
  layer: Pick<Layer, 'transform'>,
  comp: CompSize,
  point: Point,
  tolerancePx = 12,
  offsetPx = 34,
): boolean {
  const grip = rotationHandlePoint(layer.transform, comp, offsetPx);
  return Math.hypot(grip.x - point.x, grip.y - point.y) <= tolerancePx;
}

/** Angle of `point` around the layer centre, degrees clockwise from +x. */
export function angleTo(t: LayerTransform, comp: CompSize, point: Point): number {
  const rect = transformToPx(t, comp);
  return (Math.atan2(point.y - rect.cy, point.x - rect.cx) * 180) / Math.PI;
}

/** Rotate a layer to `degrees`, optionally snapping to 15° steps. */
export function rotateTransform(t: LayerTransform, degrees: number, snap = false): LayerTransform {
  const value = normalizeTransform({ ...t, rotation: snap ? Math.round(degrees / 15) * 15 : degrees });
  return value;
}

export function handleAt(
  layer: Pick<Layer, 'transform'>,
  comp: CompSize,
  point: Point,
  tolerancePx = 10,
): HandleId | null {
  const handles = handlePoints(layer.transform, comp);
  for (const id of HANDLE_IDS) {
    const handle = handles[id];
    if (Math.hypot(handle.x - point.x, handle.y - point.y) <= tolerancePx) return id;
  }
  return null;
}

/**
 * Topmost layer under a point, skipping hidden/locked layers.
 *
 * The order is the painter order reversed (see ./order), so hit-testing agrees
 * with the picture: a background is always the last thing a click can land on.
 */
export function layerAt(
  layers: Layer[],
  comp: CompSize,
  point: Point,
  options: { includeLocked?: boolean } = {},
): Layer | null {
  for (const layer of frontToBack(layers)) {
    if (!layer.visible) continue;
    if (layer.locked && !options.includeLocked) continue;
    if (pointInLayer(layer, comp, point)) return layer;
  }
  return null;
}

export function moveTransform(t: LayerTransform, dxPx: number, dyPx: number, comp: CompSize): LayerTransform {
  return { ...t, x: t.x + dxPx / comp.width, y: t.y + dyPx / comp.height };
}

const MIN_PX = 8;

/**
 * Resize from one handle. `dxPx`/`dyPx` are pointer deltas in composition
 * pixels; they are rotated into the layer's own frame first so a rotated layer
 * resizes along its own edges.
 */
export function resizeTransform(
  t: LayerTransform,
  handle: HandleId,
  dxPx: number,
  dyPx: number,
  comp: CompSize,
  options: { keepAspect?: boolean } = {},
): LayerTransform {
  const rect = transformToPx(t, comp);
  const local = rotate({ x: dxPx, y: dyPx }, -t.rotation);

  let left = -rect.w / 2;
  let right = rect.w / 2;
  let top = -rect.h / 2;
  let bottom = rect.h / 2;

  if (handle.includes('w')) left += local.x;
  if (handle.includes('e')) right += local.x;
  if (handle.includes('n')) top += local.y;
  if (handle.includes('s')) bottom += local.y;

  // A corner dragged past the opposite edge flips the rect back outwards.
  if (right - left < MIN_PX) {
    if (handle.includes('w')) left = right - MIN_PX;
    else right = left + MIN_PX;
  }
  if (bottom - top < MIN_PX) {
    if (handle.includes('n')) top = bottom - MIN_PX;
    else bottom = top + MIN_PX;
  }

  let nextW = right - left;
  let nextH = bottom - top;

  if (options.keepAspect) {
    const ratio = rect.w / rect.h;
    const corner = handle.length === 2;
    if (corner || handle === 'e' || handle === 'w') {
      nextH = nextW / ratio;
      if (handle.includes('n')) top = bottom - nextH;
      else if (handle.includes('s')) bottom = top + nextH;
      else {
        const mid = (top + bottom) / 2;
        top = mid - nextH / 2;
        bottom = mid + nextH / 2;
      }
    } else {
      nextW = nextH * ratio;
      if (handle.includes('w')) left = right - nextW;
      else if (handle.includes('e')) right = left + nextW;
      else {
        const mid = (left + right) / 2;
        left = mid - nextW / 2;
        right = mid + nextW / 2;
      }
    }
    nextW = right - left;
    nextH = bottom - top;
  }

  const localCenter = { x: (left + right) / 2, y: (top + bottom) / 2 };
  const rotatedCenter = rotate(localCenter, t.rotation);
  const next: LayerTransform = {
    ...t,
    x: (rect.cx + rotatedCenter.x) / comp.width,
    y: (rect.cy + rotatedCenter.y) / comp.height,
    w: nextW / comp.width,
    h: nextH / comp.height,
  };
  return normalizeTransform(next);
}

export function normalizeTransform(t: LayerTransform): LayerTransform {
  const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
  let rotation = t.rotation % 360;
  if (rotation > 180) rotation -= 360;
  if (rotation < -180) rotation += 360;
  return {
    x: clamp(t.x, -0.5, 1.5),
    y: clamp(t.y, -0.5, 1.5),
    w: clamp(t.w, 0.01, 3),
    h: clamp(t.h, 0.01, 3),
    rotation,
    opacity: clamp(t.opacity, 0, 1),
  };
}

/** Pixel bounding box of all visible layers, for "fit" zoom. */
export function sceneBounds(layers: Layer[], comp: CompSize): { x: number; y: number; w: number; h: number } | null {
  const boxes = layers.filter((layer) => layer.visible).map((layer) => layerCorners(layer, comp));
  if (boxes.length === 0) return null;
  const xs = boxes.flatMap((corners) => corners.map((corner) => corner.x));
  const ys = boxes.flatMap((corners) => corners.map((corner) => corner.y));
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}
