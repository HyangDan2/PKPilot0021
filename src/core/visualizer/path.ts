/**
 * Path primitives shared by the two visualizer engines.
 *
 * `roundedRect` lived in `visualizer/draw.ts`; the V2 renderer needs it too, and
 * importing it back from `draw.ts` would make the two modules circular. It lives
 * here and `draw.ts` re-exports it, so every existing import keeps working.
 */

type Ctx = CanvasRenderingContext2D;

export function roundedRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.max(0, Math.min(r, Math.min(Math.abs(w), Math.abs(h)) / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.arcTo(x + w, y, x + w, y + radius, radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius);
  ctx.lineTo(x + radius, y + h);
  ctx.arcTo(x, y + h, x, y + h - radius, radius);
  ctx.lineTo(x, y + radius);
  ctx.arcTo(x, y, x + radius, y, radius);
  ctx.closePath();
}

/** Open smooth path through points (quadratic through the midpoints). */
export function smoothPath(ctx: Ctx, points: Array<[number, number]>): void {
  if (!points.length) return;
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length - 1; i += 1) {
    const [x, y] = points[i];
    const [nx, ny] = points[i + 1];
    ctx.quadraticCurveTo(x, y, (x + nx) / 2, (y + ny) / 2);
  }
  const last = points[points.length - 1];
  ctx.lineTo(last[0], last[1]);
}

/**
 * Appends a smooth loop to the current path without starting or closing it.
 * Used where a second contour (the inner edge of a ring band) must join the
 * first inside one outline — closing here would paint a chord across the shape.
 */
export function appendSmoothLoop(ctx: Ctx, points: Array<[number, number]>): void {
  const count = points.length;
  if (count < 3) return;
  const mid = (a: [number, number], b: [number, number]): [number, number] => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const start = mid(points[count - 1], points[0]);
  ctx.moveTo(start[0], start[1]);
  for (let i = 0; i < count; i += 1) {
    const current = points[i];
    const next = points[(i + 1) % count];
    const point = mid(current, next);
    ctx.quadraticCurveTo(current[0], current[1], point[0], point[1]);
  }
}

/** Closed smooth path through points; the seam is smoothed like the rest. */
export function smoothClosedPath(ctx: Ctx, points: Array<[number, number]>): void {
  if (points.length < 3) return;
  ctx.beginPath();
  appendSmoothLoop(ctx, points);
  ctx.closePath();
}
