/**
 * Preview backing-store scale (WO-01 — Canvas resolution and DPR).
 *
 * The studio draws the preview at composition resolution (1920×1080 for 16:9),
 * which already matches a 1080p export pixel for pixel. On a large HiDPI screen
 * that composition is then magnified past its own pixel grid, so the picture is
 * resampled by the browser — the "soft outline" the work order asks about. This
 * helper says how many device pixels the backing store should hold so the drawn
 * frame is never magnified:
 *
 *   - 1× is the floor: a composition is never rendered below its own resolution,
 *     which keeps preview and export on the same geometry.
 *   - The display's device pixels (CSS width × devicePixelRatio) decide the rest.
 *   - 2× is the ceiling, and ~4.2 MP caps the total, so a phone does not pay for
 *     a 4K frame it cannot show.
 *
 * It is a pure function of its inputs so the Unit tests and the stage agree.
 */
export function previewRenderScale(displayW: number, dpr: number, compW: number, compH: number): number {
  const width = Math.max(1, compW);
  const height = Math.max(1, compH);
  const wanted = (Math.max(0, displayW) * Math.max(1, dpr)) / width;
  const byPixels = Math.sqrt(4_200_000 / (width * height));
  const capped = Math.min(Math.max(1, wanted), 2, Math.max(1, byPixels));
  return Math.max(1, Math.round(capped * 100) / 100);
}
