/**
 * Visualizer engine V2.1 — how far a unit may reach (WO-07).
 *
 * A unit's length used to be clamped to its slot, so a peak that the motion
 * styles pushed past full scale was flattened at the layer box: the loudest hit
 * of a bar looked cut off exactly when it should look biggest. V2.1 lets a peak
 * grow a little past the box instead, and this module is the single place that
 * says how much — the renderer and the content bounds both read it, so the
 * selection box always covers the protrusion the music draws.
 */

/** How far past a unit's slot a peak may grow, as a fraction of its span. */
export const PEAK_OVERFLOW = 0.18;

/** Bar-field value at which a unit has used all of its overflow. */
export const PEAK_CEILING = 0.3;

/**
 * A unit's length as a multiple of its base slot.
 *
 * 0…1 is drawn 1:1, so a quiet passage keeps the proportions it always had.
 * Above 1 the growth slows down and stops at `1 + PEAK_OVERFLOW` when the field
 * reaches `1 + PEAK_CEILING` (the ceiling `modulateBars` clamps to). The curve is
 * the same in the preview and in the export because it is a pure function of
 * the value.
 */
export function unitReach(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value <= 1) return value;
  return 1 + PEAK_OVERFLOW * Math.min(1, (value - 1) / PEAK_CEILING);
}

/** The largest multiple of a slot any unit can reach. */
export const MAX_UNIT_REACH = 1 + PEAK_OVERFLOW;
