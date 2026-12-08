/**
 * Cover Layout Module — the four layout presets.
 *
 * A preset is the whole frame at once: what happens to the background, where
 * the cover sits and how it is framed, and where the title, subtitle and meta
 * land with which typography. Applying one is a single undo step (the Studio
 * commits the whole scene once), so trying a layout never costs the user their
 * previous arrangement beyond one Undo.
 *
 * Numbers are authored for the composition the project is in, so 9:16 keeps a
 * real hierarchy instead of a shrunken 16:9.
 */

import type { CompSize } from '../scene/defaults';
import {
  COVER_PRESET_IDS,
  DEFAULT_COVER_FAMILY,
  defaultCoverArt,
  defaultCoverBackdrop,
  defaultCoverText,
  type CoverArtState,
  type CoverBackdropState,
  type CoverPresetId,
  type CoverState,
  type CoverTextRole,
  type CoverTextState,
} from './types';

interface TextPatch extends Partial<CoverTextState> {
  role: CoverTextRole;
}

function backdrop(patch: Partial<CoverBackdropState>): CoverBackdropState {
  return { ...defaultCoverBackdrop(), ...patch };
}

function art(patch: Partial<CoverArtState>): CoverArtState {
  return { ...defaultCoverArt(), ...patch };
}

function roleText(patch: TextPatch): CoverTextState {
  return { ...defaultCoverText(patch.role), ...patch };
}

/**
 * The four layouts. Landscape (16:9, and 1:1 which has the room for it) puts
 * the cover beside the text; portrait stacks them.
 */
export function coverPresetState(id: CoverPresetId, comp: CompSize): CoverState {
  const portrait = comp.height > comp.width;
  switch (id) {
    case 'cover-left':
      return portrait
        ? {
            preset: id,
            backdrop: backdrop({ mode: 'blurred-dimmed', blur: 44, dim: 0.34, vignette: 0.2, scrim: 0.24, scale: 1.12, readability: true }),
            art: art({ frame: 'soft-shadow', radius: 16, shadow: 0.8, scale: 0.62, x: 0.5, y: 0.345 }),
            text: {
              title: roleText({ role: 'title', size: 52, weight: 700, align: 'center', x: 0.5, y: 0.685, width: 0.84, letterSpacing: -1, lineHeight: 1.16 }),
              subtitle: roleText({ role: 'subtitle', size: 27, align: 'center', x: 0.5, y: 0.757, width: 0.84 }),
              meta: roleText({ role: 'meta', size: 18, align: 'center', x: 0.5, y: 0.808, width: 0.84, letterSpacing: 2.2 }),
            },
          }
        : {
            preset: id,
            backdrop: backdrop({ mode: 'blurred-dimmed', blur: 46, dim: 0.38, vignette: 0.22, scrim: 0.18, scale: 1.12, readability: true }),
            art: art({ frame: 'soft-shadow', radius: 16, shadow: 0.85, scale: 0.3, x: 0.245, y: 0.5 }),
            text: {
              title: roleText({ role: 'title', size: 62, weight: 700, align: 'left', x: 0.66, y: 0.4, width: 0.5, letterSpacing: -1.4, lineHeight: 1.16 }),
              subtitle: roleText({ role: 'subtitle', size: 30, align: 'left', x: 0.66, y: 0.508, width: 0.5 }),
              meta: roleText({ role: 'meta', size: 20, align: 'left', x: 0.66, y: 0.568, width: 0.5, letterSpacing: 2.4 }),
            },
          };
    case 'center-focus':
      return portrait
        ? {
            preset: id,
            backdrop: backdrop({ mode: 'dimmed', dim: 0.32, vignette: 0.38, scrim: 0.22, readability: true }),
            art: art({ frame: 'rounded-cover', radius: 26, shadow: 0.7, scale: 0.66, x: 0.5, y: 0.4 }),
            text: {
              title: roleText({ role: 'title', size: 50, weight: 700, align: 'center', x: 0.5, y: 0.668, width: 0.86 }),
              subtitle: roleText({ role: 'subtitle', size: 26, align: 'center', x: 0.5, y: 0.735, width: 0.86 }),
              meta: roleText({ role: 'meta', size: 17, align: 'center', x: 0.5, y: 0.78, width: 0.86, letterSpacing: 2.6 }),
            },
          }
        : {
            preset: id,
            backdrop: backdrop({ mode: 'dimmed', dim: 0.34, vignette: 0.4, scrim: 0.25, readability: true }),
            art: art({ frame: 'rounded-cover', radius: 24, shadow: 0.7, scale: 0.32, x: 0.5, y: 0.415 }),
            text: {
              title: roleText({ role: 'title', size: 56, weight: 700, align: 'center', x: 0.5, y: 0.805, width: 0.78 }),
              subtitle: roleText({ role: 'subtitle', size: 27, align: 'center', x: 0.5, y: 0.868, width: 0.78 }),
              meta: roleText({ role: 'meta', size: 18, align: 'center', x: 0.5, y: 0.908, width: 0.78, letterSpacing: 2.8 }),
            },
          };
    case 'bottom-card':
      return portrait
        ? {
            preset: id,
            backdrop: backdrop({ mode: 'blurred-cover', blur: 56, dim: 0.5, tintColor: '#0a0f22', tintOpacity: 0.16, vignette: 0.2, scrim: 0.82, scale: 1.2, readability: true, coverSource: 'artwork' }),
            art: art({ frame: 'thin-border', radius: 10, borderWidth: 1.5, shadow: 0.35, scale: 0.36, x: 0.5, y: 0.655 }),
            text: {
              title: roleText({ role: 'title', size: 46, weight: 700, align: 'center', x: 0.5, y: 0.822, width: 0.86 }),
              subtitle: roleText({ role: 'subtitle', size: 25, align: 'center', x: 0.5, y: 0.875, width: 0.86 }),
              meta: roleText({ role: 'meta', size: 17, align: 'center', x: 0.5, y: 0.912, width: 0.86, letterSpacing: 2 }),
            },
          }
        : {
            preset: id,
            backdrop: backdrop({ mode: 'blurred-cover', blur: 56, dim: 0.52, tintColor: '#0a0f22', tintOpacity: 0.16, vignette: 0.2, scrim: 0.86, scale: 1.25, readability: true, coverSource: 'artwork' }),
            art: art({ frame: 'thin-border', radius: 10, borderWidth: 1.5, shadow: 0.35, scale: 0.21, x: 0.33, y: 0.755 }),
            text: {
              title: roleText({ role: 'title', size: 50, weight: 700, align: 'left', x: 0.66, y: 0.705, width: 0.42 }),
              subtitle: roleText({ role: 'subtitle', size: 26, align: 'left', x: 0.66, y: 0.772, width: 0.42 }),
              meta: roleText({ role: 'meta', size: 18, align: 'left', x: 0.66, y: 0.822, width: 0.42, letterSpacing: 2 }),
            },
          };
    case 'floating-frame':
    default:
      return portrait
        ? {
            preset: 'floating-frame',
            backdrop: backdrop({ mode: 'blurred', blur: 28, dim: 0.18, tintColor: '#161033', tintOpacity: 0.34, vignette: 0.26, scrim: 0.2, scale: 1.18, readability: true }),
            art: art({ frame: 'glow-frame', radius: 24, padding: 20, shadow: 0.35, glowColor: '#8f7bff', scale: 0.64, x: 0.5, y: 0.39 }),
            text: {
              title: roleText({ role: 'title', size: 52, weight: 600, align: 'center', x: 0.5, y: 0.658, width: 0.84 }),
              subtitle: roleText({ role: 'subtitle', size: 26, align: 'center', x: 0.5, y: 0.724, width: 0.84 }),
              meta: roleText({ role: 'meta', size: 17, align: 'center', x: 0.5, y: 0.768, width: 0.84, letterSpacing: 3 }),
            },
          }
        : {
            preset: 'floating-frame',
            backdrop: backdrop({ mode: 'blurred', blur: 26, dim: 0.18, tintColor: '#161033', tintOpacity: 0.34, vignette: 0.26, scrim: 0.18, scale: 1.18, readability: true }),
            art: art({ frame: 'glow-frame', radius: 22, padding: 18, shadow: 0.35, glowColor: '#8f7bff', scale: 0.3, x: 0.5, y: 0.405 }),
            text: {
              title: roleText({ role: 'title', size: 54, weight: 600, align: 'center', x: 0.5, y: 0.755, width: 0.76 }),
              subtitle: roleText({ role: 'subtitle', size: 26, align: 'center', x: 0.5, y: 0.818, width: 0.76 }),
              meta: roleText({ role: 'meta', size: 18, align: 'center', x: 0.5, y: 0.862, width: 0.76, letterSpacing: 3 }),
            },
          };
  }
}

/**
 * Which preset (if any) the current state is: an exact match on the numbers a
 * preset decides. A hand-adjusted cover matches none, which is what the panel
 * shows as "사용자 조정".
 */
export function matchCoverPreset(state: CoverState, comp: CompSize): CoverPresetId | null {
  for (const id of COVER_PRESET_IDS) {
    if (sameState(state, coverPresetState(id, comp))) return id;
  }
  return null;
}

const EPSILON = 0.002;

function near(a: number, b: number): boolean {
  return Math.abs(a - b) <= EPSILON + Math.abs(b) * 0.001;
}

function sameText(a: CoverTextState, b: CoverTextState): boolean {
  return (
    a.family === b.family &&
    a.weight === b.weight &&
    near(a.size, b.size) &&
    near(a.letterSpacing, b.letterSpacing) &&
    near(a.lineHeight, b.lineHeight) &&
    a.align === b.align &&
    a.color === b.color &&
    a.shadow === b.shadow &&
    a.backplate === b.backplate &&
    a.uppercase === b.uppercase &&
    near(a.x, b.x) &&
    near(a.y, b.y) &&
    near(a.width, b.width)
  );
}

export function sameState(a: CoverState, b: CoverState): boolean {
  const backdropSame =
    a.backdrop.mode === b.backdrop.mode &&
    near(a.backdrop.blur, b.backdrop.blur) &&
    near(a.backdrop.dim, b.backdrop.dim) &&
    a.backdrop.tintColor === b.backdrop.tintColor &&
    near(a.backdrop.tintOpacity, b.backdrop.tintOpacity) &&
    near(a.backdrop.vignette, b.backdrop.vignette) &&
    near(a.backdrop.scrim, b.backdrop.scrim) &&
    near(a.backdrop.scale, b.backdrop.scale) &&
    near(a.backdrop.positionX, b.backdrop.positionX) &&
    near(a.backdrop.positionY, b.backdrop.positionY) &&
    a.backdrop.coverSource === b.backdrop.coverSource;
  if (!backdropSame) return false;
  const artSame =
    a.art.frame === b.art.frame &&
    near(a.art.radius, b.art.radius) &&
    near(a.art.borderWidth, b.art.borderWidth) &&
    near(a.art.shadow, b.art.shadow) &&
    near(a.art.padding, b.art.padding) &&
    near(a.art.scale, b.art.scale) &&
    near(a.art.x, b.art.x) &&
    near(a.art.y, b.art.y);
  if (!artSame) return false;
  return sameText(a.text.title, b.text.title) && sameText(a.text.subtitle, b.text.subtitle) && sameText(a.text.meta, b.text.meta);
}

/** Default typography for a role, exposed so the panel can offer a reset. */
export function resetText(role: CoverTextRole): CoverTextState {
  return { ...defaultCoverText(role), family: DEFAULT_COVER_FAMILY };
}

export interface CoverVisualizerPlacement {
  x: number;
  y: number;
  w: number;
  h: number;
  opacity: number;
}

/**
 * Where each layout puts the visualizer.
 *
 * The visualizer itself is untouched — its engine, look and settings are the
 * project's own. A layout only decides the box it breathes in: a slim meter in
 * the column the text left empty (Cover Left) or a quiet band above/below the
 * cover, so the spectrum never cuts through the cover art or the title.
 */
export function coverPresetVisualizer(id: CoverPresetId, comp: CompSize): CoverVisualizerPlacement {
  const portrait = comp.height > comp.width;
  if (portrait) {
    switch (id) {
      case 'cover-left':
        return { x: 0.5, y: 0.578, w: 0.8, h: 0.055, opacity: 0.62 };
      case 'center-focus':
        return { x: 0.5, y: 0.603, w: 0.62, h: 0.042, opacity: 0.62 };
      case 'bottom-card':
        return { x: 0.5, y: 0.793, w: 0.6, h: 0.026, opacity: 0.55 };
      case 'floating-frame':
      default:
        return { x: 0.5, y: 0.596, w: 0.6, h: 0.04, opacity: 0.62 };
    }
  }
  switch (id) {
    case 'cover-left':
      return { x: 0.66, y: 0.668, w: 0.5, h: 0.105, opacity: 0.8 };
    case 'center-focus':
      return { x: 0.5, y: 0.742, w: 0.34, h: 0.045, opacity: 0.66 };
    case 'bottom-card':
      return { x: 0.66, y: 0.885, w: 0.42, h: 0.04, opacity: 0.55 };
    case 'floating-frame':
    default:
      return { x: 0.5, y: 0.695, w: 0.32, h: 0.042, opacity: 0.66 };
  }
}
