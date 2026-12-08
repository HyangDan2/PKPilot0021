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
  LyricsData,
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
import {
  DEFAULT_LYRICS_PRESENTATION,
  coverLyricsVisualizer,
  coverPresetWithLyrics,
  coverTypographyPatch,
  isLyricsPresentationId,
  lyricsNeededHeight,
  lyricsSlotFor,
  lyricsStyleFor,
  matchLyricsLayout,
  type CoverLyricsSlot,
  type LyricsPresentationId,
} from './lyrics';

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
  // status line should say. With the lyric block in the frame the numbers are
  // the lyrics-aware variant, so both families are asked.
  const comp = compOf(project.aspect as AspectId);
  state.preset = matchCoverPreset(state, comp) ?? (lyricsLayerOf(layers)?.visible ? matchLyricsLayout(state, comp) : null);
  return state;
}

/** The lyric layer of the scene, if it has one. */
export function lyricsLayerOf(layers: Layer[]): Extract<Layer, { type: 'lyrics' }> | null {
  return layers.find((layer): layer is Extract<Layer, { type: 'lyrics' }> => layer.type === 'lyrics') ?? null;
}

/** The layout a scene currently sits in — the lyric variant when lyrics show. */
export function activeLyricsLayout(project: Pick<ProjectState, 'layers' | 'aspect'>): CoverPresetId {
  return readCoverState(project).preset ?? 'cover-left';
}

/**
 * The lyric block's own state, read from the scene: which presentation authored
 * it, where it sits and everything the panel shows.
 */
export interface CoverLyricsState {
  visible: boolean;
  presentation: LyricsPresentationId;
  followCover: boolean;
  slot: CoverLyricsSlot;
  data: Extract<Layer, { type: 'lyrics' }>['data'] | null;
}

export function readCoverLyrics(project: Pick<ProjectState, 'layers' | 'aspect'>): CoverLyricsState {
  const comp = compOf(project.aspect as AspectId);
  const layer = lyricsLayerOf(project.layers);
  const presentation = isLyricsPresentationId(layer?.data.presentation) ? layer.data.presentation : DEFAULT_LYRICS_PRESENTATION;
  const fallbackSlot = lyricsSlotFor('cover-left', comp, presentation);
  return {
    visible: Boolean(layer?.visible),
    presentation,
    followCover: layer ? layer.data.followCover === true : false,
    slot: layer
      ? { x: layer.transform.x, y: layer.transform.y, w: layer.transform.w, h: layer.transform.h, align: layer.data.align }
      : fallbackSlot,
    data: layer?.data ?? null,
  };
}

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

  // ── the lyric block borrows the cover's type ───────────────────────────
  // Only when it was asked to: a lyric layer the module dressed follows the
  // Title, so editing the title's family/weight/spacing/colour keeps the two in
  // one typographic system. A hand-set lyric layer is left alone.
  const lyrics = lyricsLayerOf(layers);
  if (lyrics && lyrics.data.followCover === true && isLyricsPresentationId(lyrics.data.presentation)) {
    const patch = coverTypographyPatch(state);
    layers = layers.map((layer) =>
      layer.id === lyrics.id ? ({ ...layer, data: { ...lyrics.data, ...patch } } as Layer) : layer,
    );
  }

  return { ...project, layers };
}

/**
 * Applies one layout to a scene: backdrop, cover frame, the three type roles,
 * the box the spectrum breathes in and — when the lyric layer is showing — the
 * band the lyrics live in. One project update, one undo step.
 *
 * The lyric layer's ON/OFF is the user's: a layout never hides it. With lyrics
 * off the preset's original numbers are used, so an existing cover is untouched;
 * with lyrics on the lyrics-aware variant of the same layout is used, which is
 * what keeps art, title, spectrum and lyrics from overlapping.
 */
export function applyCoverPreset(project: ProjectState, id: CoverPresetId): ProjectState {
  const comp = compOf(project.aspect as AspectId);
  const lyrics = lyricsLayerOf(project.layers);
  const withLyrics = Boolean(lyrics?.visible);
  const state = withLyrics ? coverPresetWithLyrics(id, comp) : coverPresetState(id, comp);
  const withCover = applyCoverState(project, state, { clearAnimation: true });
  const placement = withLyrics ? coverLyricsVisualizer(id, comp) : coverPresetVisualizer(id, comp);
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
      if (layer.type === 'lyrics') return withLyrics ? placeLyrics(layer, state, comp) : layer;
      return layer;
    }),
  };
}

/**
 * Puts a lyric layer in a layout's band and dresses it for the presentation it
 * already carries. Its visibility is left exactly as it was.
 */
function placeLyrics(
  layer: Extract<Layer, { type: 'lyrics' }>,
  cover: CoverState | null,
  comp: CompSize,
  options: { presentation?: LyricsPresentationId; slot?: CoverLyricsSlot } = {},
): Extract<Layer, { type: 'lyrics' }> {
  const presentation = options.presentation ?? (isLyricsPresentationId(layer.data.presentation) ? layer.data.presentation : DEFAULT_LYRICS_PRESENTATION);
  const slot = options.slot ?? (cover?.preset ? lyricsSlotFor(cover.preset, comp, presentation) : lyricsSlotFor('cover-left', comp, presentation));
  // A layout dresses a block that has no presentation yet; a block the user
  // already tuned only moves, so switching layouts never undoes their numbers.
  const restyle = !isLyricsPresentationId(layer.data.presentation) || layer.data.presentation !== presentation;
  const style = cover && restyle
    ? lyricsStyleFor(presentation, comp, cover, { followCover: layer.data.followCover === true, align: slot.align })
    : null;
  return {
    ...layer,
    transform: {
      ...layer.transform,
      x: slot.x,
      y: slot.y,
      w: slot.w,
      h: slot.h,
      rotation: 0,
    },
    data: style
      ? { ...layer.data, ...style, align: slot.align, boxPadding: style.boxPadding, boxRadius: style.boxRadius }
      : { ...layer.data, align: slot.align },
  };
}

/** The preset the scene currently matches, for the panel's status line. */
export function activeCoverPreset(project: Pick<ProjectState, 'layers' | 'aspect'>): CoverState['preset'] {
  return readCoverState(project).preset;
}

// ── lyrics in the frame ─────────────────────────────────────────────────────

const SAFE_TOP = 0.045;
const SAFE_BOTTOM = 0.955;

/**
 * Where a hand-adjusted cover can still hold a lyric block: the larger of the
 * free band below everything and the free band above everything. A preset never
 * needs this (it has an authored band); a cover the user moved by hand does,
 * and the answer is measured from the frame itself rather than guessed.
 */
export function freeLyricsSlot(
  cover: CoverState,
  layers: Layer[],
  comp: CompSize,
  presentation: LyricsPresentationId,
): CoverLyricsSlot {
  const artTop = cover.art.y - squareHeight(cover.art.scale, comp) / 2;
  const artBottom = cover.art.y + squareHeight(cover.art.scale, comp) / 2;
  const lows = [artBottom];
  const highs = [artTop];
  for (const role of COVER_TEXT_ROLES) {
    const style = cover.text[role.id];
    const half = textHeight(style.size, comp) / 2;
    lows.push(style.y + half);
    highs.push(style.y - half);
  }
  const visualizer = layers.find((layer) => layer.type === 'visualizer');
  if (visualizer) {
    lows.push(visualizer.transform.y + visualizer.transform.h / 2);
    highs.push(visualizer.transform.y - visualizer.transform.h / 2);
  }
  const lowTop = Math.max(...lows) + 0.02;
  const lowHeight = SAFE_BOTTOM - lowTop;
  const highBottom = Math.min(...highs) - 0.02;
  const highHeight = highBottom - SAFE_TOP;
  const below = lowHeight >= highHeight;
  const available = Math.max(0.05, below ? lowHeight : highHeight);
  const bottom = below ? SAFE_BOTTOM : highBottom;
  const h = Math.min(available, Math.max(0.08, lyricsNeededHeight(presentation, comp)));
  return { x: cover.text.title.x, y: bottom - h / 2, w: cover.text.title.width, h, align: cover.text.title.align };
}

export interface CoverLyricsOptions {
  presentation?: LyricsPresentationId;
  visible?: boolean;
  followCover?: boolean;
  slot?: Partial<CoverLyricsSlot>;
  style?: Partial<LyricsData>;
  /**
   * Re-dress the block for the presentation (size, spacing, colours, context).
   * Picking a presentation does; dragging the block or toggling its eye does
   * not, so a hand-tuned block keeps its numbers.
   */
  restyle?: boolean;
}

/**
 * One lyrics edit, as one project state, so the Studio commits it as one undo
 * step.
 *
 * Picking a presentation (or switching the lyric layer on/off) is a layout
 * change: the current presets re-runs in its lyrics-aware form, which is what
 * makes room for the block. Moving, resizing or styling the block changes only
 * the lyric layer and leaves the cover group where the user put it.
 */
export function applyCoverLyrics(project: ProjectState, options: CoverLyricsOptions = {}): ProjectState {
  const comp = compOf(project.aspect as AspectId);
  const layer = lyricsLayerOf(project.layers);
  if (!layer) return project;
  const presentation = options.presentation
    ?? (isLyricsPresentationId(layer.data.presentation) ? layer.data.presentation : DEFAULT_LYRICS_PRESENTATION);
  const visible = options.visible ?? layer.visible;
  const followCover = options.followCover ?? layer.data.followCover === true;
  const preset = readCoverState(project).preset;
  const restyle = options.restyle ?? options.presentation !== undefined;
  const reflow = Boolean(preset) && (options.visible !== undefined || restyle);

  let next = reflow
    ? applyCoverPreset({ ...project, layers: project.layers.map((item) => (item.type === 'lyrics' ? { ...item, visible } : item)) }, preset as CoverPresetId)
    : project;

  const cover = readCoverState(next);
  const authored = preset ? lyricsSlotFor(preset, comp, presentation) : freeLyricsSlot(cover, next.layers, comp, presentation);
  const slot: CoverLyricsSlot = { ...authored, ...options.slot, align: options.slot?.align ?? authored.align };
  const linkJustOn = followCover && layer.data.followCover !== true;
  const place = restyle || reflow || Boolean(options.slot);

  next = {
    ...next,
    layers: next.layers.map((item) => {
      if (item.type !== 'lyrics') return item;
      let data: LyricsData = { ...item.data, presentation, followCover };
      let transform = item.transform;
      if (restyle) {
        data = { ...data, ...lyricsStyleFor(presentation, comp, cover, { followCover, align: slot.align }), align: slot.align };
      }
      if (place) {
        data = { ...data, align: slot.align };
        transform = { ...transform, x: slot.x, y: slot.y, w: slot.w, h: slot.h };
      }
      if (linkJustOn) data = { ...data, ...coverTypographyPatch(cover) };
      if (options.style) data = { ...data, ...options.style };
      return { ...item, visible, transform, data };
    }),
  };
  return next;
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
