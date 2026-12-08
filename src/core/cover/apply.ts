/**
 * Cover Layout Module — reading and writing the scene.
 *
 * The scene's own layers stay the single source of truth: this module derives a
 * `CoverState` from them (so the panel always shows what the frame really is),
 * lets a control patch one part of it, and writes the whole state back through
 * one project update. That keeps preview, export, save/load, undo/redo and the
 * layer list working with no second copy of the truth to drift.
 */

import type { ProjectState } from '../project/types';
import { compOf, createArtworkLayer, createTextLayer, squareHeight, type CompSize } from '../scene/defaults';
import type {
  AspectId,
  BackgroundData,
  BackgroundVideoData,
  CoverTextRole,
  Layer,
  TextData,
} from '../scene/types';
import {
  COVER_TEXT_ROLES,
  DEFAULT_COVER_FAMILY,
  defaultCoverArt,
  defaultCoverBackdrop,
  defaultCoverText,
  type CoverArtState,
  type CoverBackdropState,
  type CoverPresetId,
  type CoverState,
  type CoverTextState,
} from './types';
import { coverPresetState, coverPresetVisualizer, matchCoverPreset } from './presets';

type BackdropLayer = Extract<Layer, { type: 'background-image' | 'background-video' }>;
type BackdropData = BackgroundData | BackgroundVideoData;

const clamp = (value: number, min: number, max: number, fallback: number): number => {
  const number = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.min(max, Math.max(min, number));
};

const alignOf = (value: unknown): 'left' | 'center' | 'right' =>
  value === 'center' ? 'center' : value === 'right' ? 'right' : 'left';

/** The layer that is actually the visible backdrop. */
export function backdropLayerOf(layers: Layer[]): BackdropLayer | null {
  const videos = layers.filter((layer): layer is Extract<Layer, { type: 'background-video' }> => layer.type === 'background-video');
  const images = layers.filter((layer): layer is Extract<Layer, { type: 'background-image' }> => layer.type === 'background-image');
  const playingVideo = videos.find((layer) => layer.visible && layer.data.videoUrl);
  if (playingVideo) return playingVideo;
  const shownImage = images.find((layer) => layer.visible);
  if (shownImage) return shownImage;
  if (videos.length && videos[0].data.videoUrl) return videos[0];
  return images[0] ?? videos[0] ?? null;
}

export function artworkLayerOf(layers: Layer[]): Extract<Layer, { type: 'album-artwork' }> | null {
  return layers.find((layer): layer is Extract<Layer, { type: 'album-artwork' }> => layer.type === 'album-artwork') ?? null;
}

/** The three typography layers, adopting a hand-made title when there is one. */
export function textLayerOf(layers: Layer[], role: CoverTextRole): Extract<Layer, { type: 'text' }> | null {
  const texts = layers.filter((layer): layer is Extract<Layer, { type: 'text' }> => layer.type === 'text');
  const tagged = texts.find((layer) => (layer.data as TextData).role === role);
  if (tagged) return tagged;
  if (role === 'title') return texts.find((layer) => !(layer.data as TextData).role) ?? null;
  return null;
}

/** Infers a named mode for a backdrop written before the modes existed. */
export function inferBackdropMode(data: BackdropData): CoverBackdropState['mode'] {
  if (data.coverMode) return data.coverMode;
  if (data.coverSource === 'artwork') return 'blurred-cover';
  if (data.blur > 0.5) return data.dim >= 0.3 ? 'blurred-dimmed' : 'blurred';
  if ((data.tintOpacity ?? 0) > 0.01) return 'tinted';
  if (data.dim > 0.05) return 'dimmed';
  return 'original';
}

export function readBackdrop(layer: BackdropLayer | null): CoverBackdropState {
  const base = defaultCoverBackdrop();
  if (!layer) return base;
  const data = layer.data;
  return {
    mode: inferBackdropMode(data),
    blur: clamp(data.blur, 0, 80, 0),
    dim: clamp(data.dim, 0, 1, 0),
    tintColor: typeof data.tint === 'string' && data.tint ? data.tint : base.tintColor,
    tintOpacity: clamp(data.tintOpacity ?? 0, 0, 1, 0),
    vignette: clamp(data.vignette ?? 0, 0, 1, 0),
    scrim: clamp(data.scrim ?? 0, 0, 1, 0),
    scale: clamp(data.zoom ?? 1, 0.1, 8, 1),
    positionX: clamp(data.offsetX ?? 0, -1, 1, 0),
    positionY: clamp(data.offsetY ?? 0, -1, 1, 0),
    readability: Boolean(data.readability),
    coverSource: data.coverSource === 'artwork' ? 'artwork' : 'own',
  };
}

export function readArt(layer: Extract<Layer, { type: 'album-artwork' }> | null): CoverArtState {
  const base = defaultCoverArt();
  if (!layer) return base;
  const frame = layer.data.frame;
  return {
    ...base,
    frame: frame === 'none' || frame === 'card' || frame === 'vinyl' ? 'soft-shadow' : frame,
    radius: clamp(layer.data.radius, 0, 200, base.radius),
    borderWidth: clamp(layer.data.borderWidth ?? base.borderWidth, 0, 4, base.borderWidth),
    shadow: clamp(layer.data.shadowIntensity ?? (layer.data.shadow ? 0.55 : 0), 0, 1, base.shadow),
    padding: clamp(layer.data.padding ?? base.padding, 0, 200, base.padding),
    scale: clamp(layer.transform.w, 0.02, 1, base.scale),
    x: clamp(layer.transform.x, -0.5, 1.5, base.x),
    y: clamp(layer.transform.y, -0.5, 1.5, base.y),
    fit: layer.data.fit === 'contain' ? 'contain' : 'cover',
    glowColor: layer.data.glowColor ?? base.glowColor,
  };
}

export function readText(layer: Extract<Layer, { type: 'text' }> | null, role: CoverTextRole): CoverTextState {
  const base = defaultCoverText(role);
  if (!layer) return base;
  const data = layer.data;
  return {
    family: data.family || base.family,
    weight: clamp(data.weight, 100, 900, base.weight),
    size: clamp(data.size, 6, 400, base.size),
    letterSpacing: clamp(data.letterSpacing, -20, 60, base.letterSpacing),
    lineHeight: clamp(data.lineHeight, 0.8, 3, base.lineHeight),
    align: alignOf(data.align),
    color: data.color || base.color,
    shadow: Boolean(data.shadow),
    backplate: Boolean(data.box),
    backplateColor: data.boxColor || base.backplateColor,
    backplateOpacity: clamp(data.boxOpacity, 0, 1, base.backplateOpacity),
    uppercase: Boolean(data.uppercase),
    x: clamp(layer.transform.x, -0.5, 1.5, base.x),
    y: clamp(layer.transform.y, -0.5, 1.5, base.y),
    width: clamp(layer.transform.w, 0.05, 1.5, base.width),
  };
}

/** The cover as the current scene draws it. */
export function readCoverState(project: Pick<ProjectState, 'layers' | 'aspect'>): CoverState {
  const layers = project.layers;
  const text = {} as Record<CoverTextRole, CoverTextState>;
  for (const role of COVER_TEXT_ROLES) text[role.id] = readText(textLayerOf(layers, role.id), role.id);
  const state: CoverState = {
    preset: null,
    backdrop: readBackdrop(backdropLayerOf(layers)),
    art: readArt(artworkLayerOf(layers)),
    text,
  };
  // A hand-adjusted cover matches no preset, which is exactly what the panel's
  // status line should say.
  state.preset = matchCoverPreset(state, compOf(project.aspect as AspectId));
  return state;
}

/** Thrown at the Studio so it can report a scene it cannot lay out. */
export class CoverApplyError extends Error {}

function textContentFor(role: CoverTextRole, existing: TextData | null): string {
  if (existing && existing.content.trim()) return existing.content;
  switch (role) {
    case 'title':
      return '{{title}}';
    case 'subtitle':
      return '{{artist}}';
    default:
      return '{{album}} · {{year}}';
  }
}

function coverTextDefaults(role: CoverTextRole): Partial<TextData> {
  return {
    role,
    family: DEFAULT_COVER_FAMILY,
    boxPadding: 14,
    boxRadius: 12,
  };
}

/** Text boxes are sized from the type, so vertical centring stays honest. */
function textHeight(size: number, comp: CompSize): number {
  return Math.max(0.03, (size * 1.7) / comp.height);
}

/**
 * Writes a whole cover state into the scene. Missing pieces are added, not
 * replaced: an artwork layer, the two text roles a project did not have yet,
 * and a backdrop when the scene has none at all.
 */
export function applyCoverState(
  project: ProjectState,
  state: CoverState,
  options: { clearAnimation?: boolean } = {},
): ProjectState {
  const comp = compOf(project.aspect as AspectId);
  let layers = [...project.layers];
  const backdrop = backdropLayerOf(layers);
  const art = artworkLayerOf(layers);

  const animated = (layer: Layer): Layer => (options.clearAnimation ? { ...layer, animation: {} } : layer);

  // ── backdrop ────────────────────────────────────────────────────────────
  if (backdrop) {
    layers = layers.map((layer) =>
      layer.id === backdrop.id
        ? animated({
            ...layer,
            data: {
              ...layer.data,
              coverMode: state.backdrop.mode,
              blur: state.backdrop.blur,
              dim: state.backdrop.dim,
              tint: state.backdrop.tintColor,
              tintOpacity: state.backdrop.tintOpacity,
              vignette: state.backdrop.vignette,
              scrim: state.backdrop.scrim,
              readability: state.backdrop.readability,
              coverSource: state.backdrop.coverSource,
              zoom: state.backdrop.scale,
              offsetX: state.backdrop.positionX,
              offsetY: state.backdrop.positionY,
            },
          } as Layer)
        : layer,
    );
  }

  // ── album art ───────────────────────────────────────────────────────────
  if (art) {
    layers = layers.map((layer) =>
      layer.id === art.id
        ? animated({
            ...layer,
            visible: true,
            transform: {
              ...layer.transform,
              x: state.art.x,
              y: state.art.y,
              w: state.art.scale,
              h: squareHeight(state.art.scale, comp),
              rotation: 0,
            },
            data: {
              ...layer.data,
              frame: state.art.frame,
              radius: state.art.radius,
              borderWidth: state.art.borderWidth,
              shadowIntensity: state.art.shadow,
              shadow: state.art.shadow > 0.05,
              padding: state.art.padding,
              fit: state.art.fit,
              glowColor: state.art.glowColor,
            },
          } as Layer)
        : layer,
    );
  }

  // ── typography ──────────────────────────────────────────────────────────
  let z = layers.reduce((max, layer) => Math.max(max, layer.z), 0);
  for (const role of COVER_TEXT_ROLES) {
    const style = state.text[role.id];
    const existing = textLayerOf(layers, role.id);
    if (existing) {
      const next = animated({
        ...existing,
        visible: true,
        transform: {
          ...existing.transform,
          x: style.x,
          y: style.y,
          w: style.width,
          h: textHeight(style.size, comp),
          rotation: 0,
        },
        data: {
          ...existing.data,
          ...coverTextDefaults(role.id),
          content: textContentFor(role.id, existing.data),
          family: style.family,
          size: style.size,
          weight: style.weight,
          letterSpacing: style.letterSpacing,
          lineHeight: style.lineHeight,
          align: style.align,
          color: style.color,
          shadow: style.shadow,
          box: style.backplate,
          boxColor: style.backplateColor,
          boxOpacity: style.backplateOpacity,
          uppercase: style.uppercase,
          outline: false,
        },
      } as Layer);
      layers = layers.map((layer) => (layer.id === existing.id ? next : layer));
      continue;
    }
    z += 1;
    const created = createTextLayer(comp, {
      id: `layer-cover-${role.id}`,
      name: role.id === 'title' ? 'Title' : role.id === 'subtitle' ? 'Subtitle' : 'Meta',
      z,
      transform: {
        x: style.x,
        y: style.y,
        w: style.width,
        h: textHeight(style.size, comp),
        rotation: 0,
        opacity: 1,
      },
      data: {
        ...createTextLayer(comp).data,
        ...coverTextDefaults(role.id),
        content: textContentFor(role.id, null),
        family: style.family,
        size: style.size,
        weight: style.weight,
        letterSpacing: style.letterSpacing,
        lineHeight: style.lineHeight,
        align: style.align,
        color: style.color,
        shadow: style.shadow,
        box: style.backplate,
        boxColor: style.backplateColor,
        boxOpacity: style.backplateOpacity,
        uppercase: style.uppercase,
        outline: false,
      },
    });
    layers = [...layers, created];
  }

  // ── a scene with no art layer gets one, so the cover can exist ──────────
  if (!art) {
    const layer = createArtworkLayer(comp, {
      id: 'layer-cover-art',
      z: 12,
      transform: {
        x: state.art.x,
        y: state.art.y,
        w: state.art.scale,
        h: squareHeight(state.art.scale, comp),
        rotation: 0,
        opacity: 1,
      },
      data: {
        fit: state.art.fit,
        radius: state.art.radius,
        shadow: state.art.shadow > 0.05,
        frame: state.art.frame,
        borderWidth: state.art.borderWidth,
        shadowIntensity: state.art.shadow,
        padding: state.art.padding,
        glowColor: state.art.glowColor,
      },
    });
    layers = [...layers, layer];
  }

  return { ...project, layers };
}

/**
 * Applies one layout to a scene: backdrop, cover frame, the three type roles
 * and the box the spectrum breathes in — one project update, one undo step.
 */
export function applyCoverPreset(project: ProjectState, id: CoverPresetId): ProjectState {
  const comp = compOf(project.aspect as AspectId);
  const withCover = applyCoverState(project, coverPresetState(id, comp), { clearAnimation: true });
  const placement = coverPresetVisualizer(id, comp);
  return {
    ...withCover,
    layers: withCover.layers.map((layer) => {
      if (layer.type === 'visualizer') {
        return {
          ...layer,
          visible: true,
          transform: {
            ...layer.transform,
            x: placement.x,
            y: placement.y,
            w: placement.w,
            h: placement.h,
            opacity: placement.opacity,
          },
        };
      }
      // A cover frame carries a title, a subtitle and a meta line; a lyric line
      // is a different frame's job. The layer is hidden, not deleted — its eye
      // in the layer list brings it back, and Undo returns the previous layout.
      if (layer.type === 'lyrics') return { ...layer, visible: false };
      return layer;
    }),
  };
}

/** The preset the scene currently matches, for the panel's status line. */
export function activeCoverPreset(project: Pick<ProjectState, 'layers' | 'aspect'>): CoverState['preset'] {
  return readCoverState(project).preset;
}

export { COVER_TEXT_ROLES };

/** The named mode the current numbers add up to (after a manual adjustment). */
export function modeFromBackdrop(state: CoverBackdropState): CoverBackdropState['mode'] {
  if (state.coverSource === 'artwork') return 'blurred-cover';
  if (state.blur > 0.5) return state.dim >= 0.3 ? 'blurred-dimmed' : 'blurred';
  if (state.tintOpacity > 0.01) return 'tinted';
  if (state.dim > 0.05) return 'dimmed';
  return 'original';
}
