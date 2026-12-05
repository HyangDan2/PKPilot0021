/**
 * Visualizer engine V2.1 — the painted envelope of a layer (WO-07).
 *
 * The layer box is an authoring rectangle, not the picture: a ring sits at
 * `radius` of the box, a row grows from its bottom edge, a ribbon meanders in
 * the middle of a box three times its height. Selecting the box therefore drew a
 * frame with a large empty margin around the graphic. This module answers "how
 * much of the box does this config actually paint at full swing", including the
 * peak protrusion (`reach.ts`) and half of the glow halo, so the selection box
 * and its handles can sit on the graphic instead of on the box.
 *
 * The answer is a pure function of the config and the box — no frame, no time —
 * so the selection does not jitter with the music while it still covers every
 * peak the music can draw.
 */

import type { VisualizerConfig } from '../../scene/types';
import { isTrueCircleRing, v2Settings, type PixelRect } from './draw';
import { MAX_UNIT_REACH } from './reach';
import { aeEnvelope, isSupportedShader } from './shader';

export interface ContentRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Signed offsets of the painted graphic from the layer centre. */
interface Envelope {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const clamp = (value: number, min: number, max: number) => (value < min ? min : value > max ? max : value);
const clamp01 = (value: number) => clamp(value, 0, 1);

/** Half of the widest shadow the glow pass draws, in px. */
export function haloRadius(config: Pick<VisualizerConfig, 'glow'>, short: number): number {
  const glow = clamp01(config.glow ?? 0);
  // Mirrors the renderer: shadowBlur = glow * clamp(short * 0.06, 6, 42).
  return (glow * clamp(short * 0.06, 6, 42)) / 2;
}

function rowEnvelope(halfW: number, halfH: number, direction: string, mirrored: boolean): Envelope {
  // A bar's length is `value · span` from its baseline; a peak reaches
  // `MAX_UNIT_REACH · span`, so the free edge travels MAX_UNIT_REACH - 1 = 18 %
  // past the box edge and the anchored edge stays where it is.
  const slide = halfH * (MAX_UNIT_REACH - 1) * 2;
  if (mirrored || direction === 'both') {
    const reach = halfH * MAX_UNIT_REACH;
    return { left: -halfW, right: halfW, top: -reach, bottom: reach };
  }
  if (direction === 'inward') {
    return { left: -halfW, right: halfW, top: -halfH, bottom: halfH + slide };
  }
  return { left: -halfW, right: halfW, top: -halfH - slide, bottom: halfH };
}

function ringEnvelope(
  s: ReturnType<typeof v2Settings>,
  halfW: number,
  halfH: number,
  short: number,
): Envelope {
  const trueCircle = isTrueCircleRing(s.geometry, s.style);
  const a = trueCircle ? short / 2 : halfW;
  const b = trueCircle ? short / 2 : halfH;
  // `inward` bars live inside the ring, so the ring itself is the far edge.
  const outward = s.direction === 'inward' ? 0 : s.direction === 'both' ? 0.62 : 1;
  const f = s.radius + (1 - s.radius) * outward * MAX_UNIT_REACH;
  return { left: -a * f, right: a * f, top: -b * f, bottom: b * f };
}

function ribbonEnvelope(s: ReturnType<typeof v2Settings>, height: number): Envelope {
  // The band meanders and swells; the tallest excursion is the thin-wave bundle
  // (one long S-curve plus the strand spread), the shortest is the filled band.
  const factor = s.style === 'thin-wave' ? 0.21 : 0.24;
  return { left: -height, right: height, top: -height * factor, bottom: height * factor };
}

/**
 * The rectangle a V2 layer paints at full swing, in the layer's own local
 * coordinates (origin at the box centre, unrotated).
 */
export function visualizerContentRect(config: VisualizerConfig, rect: PixelRect): ContentRect {
  const s = v2Settings(config);
  const halfW = rect.w / 2;
  const halfH = rect.h / 2;
  const short = Math.min(rect.w, rect.h);
  const full = rect.h;
  const halo = haloRadius(config, short);
  const slack = Math.max(1, short * 0.006) + halo;

  // V2.4 / FIX-03 — an AE overlay is laid out by `shader.ts`, not by a geometry;
  // its envelope comes from that same layout (every unit at maximum reach, the
  // Trail echo copies, the Motion sway and the widest glow stroke), so the
  // selection box is the graphic — no invented padding around a small ring, no
  // hard-coded radius, and no peak drawn outside the box. The halo is already
  // inside that envelope, so only a hairline of slack is added here.
  if (config.shader && isSupportedShader(config.shader)) {
    const env = aeEnvelope(config.shader, config, rect);
    const edge = Math.max(1, short * 0.006);
    return {
      x: env.left - edge,
      y: env.top - edge,
      w: Math.max(1, env.right - env.left + edge * 2),
      h: Math.max(1, env.bottom - env.top + edge * 2),
    };
  }

  let env: Envelope;
  if (s.geometry === 'linear' || s.geometry === 'mirror') {
    env = rowEnvelope(halfW, halfH, s.direction, s.geometry === 'mirror');
  } else if (s.geometry === 'arc' || s.geometry === 'perspective') {
    env = { left: -halfW, right: halfW, top: -halfH, bottom: halfH };
  } else if (s.geometry === 'circular' || s.geometry === 'elliptical') {
    env = ringEnvelope(s, halfW, halfH, short);
  } else if (s.geometry === 'ribbon') {
    env = ribbonEnvelope(s, full);
  } else if (s.geometry === 'liquid') {
    const reach = short * 0.34;
    env = {
      left: -(halfW * 0.52 + reach),
      right: halfW * 0.52 + reach,
      top: -(halfH * 0.52 + reach),
      bottom: halfH * 0.52 + reach,
    };
  } else {
    const reach = short * 0.6;
    env = { left: -reach, right: reach, top: -reach, bottom: reach };
  }

  // Stroke width, dot radius, sparkle grains and the halo are all measured from
  // the drawn unit, so the envelope is widened by them rather than clipped.
  const left = env.left - slack;
  const right = env.right + slack;
  const top = env.top - slack;
  const bottom = env.bottom + slack;
  return { x: left, y: top, w: Math.max(1, right - left), h: Math.max(1, bottom - top) };
}
