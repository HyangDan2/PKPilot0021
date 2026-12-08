/**
 * Cover Layout Module — lyrics integration.
 *
 * The cover presets already decide where the backdrop, the album art and the
 * three type roles sit. This module adds the fourth tenant of the frame: the
 * existing LRC lyric layer. It does not bring a lyric engine of its own — the
 * player's `lyrics` layer, its LRC parser, its timing and its renderer stay the
 * single source — it only decides *where the block lives* and *how the type is
 * dressed*, so a cover frame and a lyric line never fight for the same pixels.
 *
 * Two things live here:
 *
 *   1. A lyrics-aware variant of each of the four layouts. With the lyric layer
 *      showing, the cover group makes room (the art lifts and shrinks a little,
 *      the title block moves up or the lyrics take the empty half of the frame)
 *      and the lyric block gets its own band. With the lyric layer off, the
 *      preset's original numbers are used untouched.
 *   2. Four lyric presentations (`Minimal Caption`, `Lyric Focus`,
 *      `Scrolling Lyrics`, `Cinematic Lyrics`) expressed entirely as ordinary
 *      `LyricsData`: size, weight, spacing, colours, context lines, opacity,
 *      transition. No new renderer, no new project field that an older build
 *      would misread.
 *
 * Typography is shared with the cover on purpose: when `followCover` is on the
 * lyric block borrows the Title's family, weight, spacing, line height and
 * colours (active line = Title colour, context lines = Subtitle colour), so a
 * cover and its lyrics read as one design instead of two.
 */

import type { CompSize } from '../scene/defaults';
import type { CoverTextRole, LyricsData, LyricsPresentationId } from '../scene/types';
import { coverPresetState, sameState, type CoverVisualizerPlacement } from './presets';
import { defaultCoverArt, defaultCoverText, COVER_PRESET_IDS, type CoverPresetId, type CoverState, type CoverTextState } from './types';

export type { LyricsPresentationId };

// ── vocabulary ──────────────────────────────────────────────────────────────

export interface LyricsPresentationMeta {
  id: LyricsPresentationId;
  label: string;
  note: string;
}

export const LYRICS_PRESENTATIONS: LyricsPresentationMeta[] = [
  { id: 'minimal-caption', label: 'Minimal Caption', note: '한 줄 캡션 · 낮은 존재감 · 얇은 판' },
  { id: 'lyric-focus', label: 'Lyric Focus', note: '현재 줄 중심 · 앞뒤 한 줄은 흐리게' },
  { id: 'scrolling', label: 'Scrolling Lyrics', note: '앞뒤 두 줄 · 줄이 바뀌면 위로 흐른다' },
  { id: 'cinematic', label: 'Cinematic Lyrics', note: '넓은 자간 · 긴 크로스페이드' },
];

export const LYRICS_PRESENTATION_IDS: LyricsPresentationId[] = LYRICS_PRESENTATIONS.map((entry) => entry.id);

export const DEFAULT_LYRICS_PRESENTATION: LyricsPresentationId = 'lyric-focus';

export function isLyricsPresentationId(value: unknown): value is LyricsPresentationId {
  return typeof value === 'string' && (LYRICS_PRESENTATION_IDS as string[]).includes(value);
}

// ── the numbers each presentation stands for ────────────────────────────────

export interface LyricsPresentationStyle {
  /** Active line size in px, authored for the composition it is applied in. */
  size: number;
  weight: number;
  letterSpacing: number;
  lineHeight: number;
  contextLines: number;
  contextOpacity: number;
  contextScale: number;
  transition: 'fade' | 'scroll';
  crossfade: number;
  shadow: boolean;
  box: boolean;
  boxOpacity: number;
  boxColor: string;
  boxPadding: number;
  boxRadius: number;
}

/**
 * Sizes scale with the composition's width so a 9:16 frame keeps the same
 * readable hierarchy as a 16:9 one instead of shrinking the type.
 */
export function lyricsPresentationStyle(id: LyricsPresentationId, comp: CompSize): LyricsPresentationStyle {
  const size = (ratio: number) => Math.max(10, Math.round(comp.width * ratio));
  switch (id) {
    case 'minimal-caption':
      return {
        size: size(0.0175),
        weight: 500,
        letterSpacing: 0.2,
        lineHeight: 1.4,
        contextLines: 0,
        contextOpacity: 0,
        contextScale: 0.86,
        transition: 'fade',
        crossfade: 0.28,
        shadow: true,
        box: true,
        boxOpacity: 0.34,
        boxColor: '#05060d',
        boxPadding: 14,
        boxRadius: 11,
      };
    case 'scrolling':
      return {
        size: size(0.018),
        weight: 500,
        letterSpacing: 0,
        lineHeight: 1.55,
        contextLines: 2,
        contextOpacity: 0.3,
        contextScale: 0.86,
        transition: 'scroll',
        crossfade: 0.3,
        shadow: true,
        box: false,
        boxOpacity: 0.3,
        boxColor: '#05060d',
        boxPadding: 14,
        boxRadius: 11,
      };
    case 'cinematic':
      return {
        size: size(0.0225),
        weight: 600,
        letterSpacing: 1.1,
        lineHeight: 1.62,
        contextLines: 1,
        contextOpacity: 0.34,
        contextScale: 0.84,
        transition: 'fade',
        crossfade: 0.75,
        shadow: true,
        box: false,
        boxOpacity: 0.3,
        boxColor: '#05060d',
        boxPadding: 16,
        boxRadius: 12,
      };
    case 'lyric-focus':
    default:
      return {
        size: size(0.024),
        weight: 600,
        letterSpacing: 0,
        lineHeight: 1.5,
        contextLines: 1,
        contextOpacity: 0.42,
        contextScale: 0.82,
        transition: 'fade',
        crossfade: 0.4,
        shadow: true,
        box: false,
        boxOpacity: 0.3,
        boxColor: '#05060d',
        boxPadding: 14,
        boxRadius: 11,
      };
  }
}

/** Height of the drawn block as a fraction of the composition height. */
export function lyricsNeededHeight(id: LyricsPresentationId, comp: CompSize): number {
  const style = lyricsPresentationStyle(id, comp);
  const rows = style.contextLines * 2 + 1;
  return (rows * style.size * style.lineHeight + (style.box ? style.boxPadding * 2 : 0)) / comp.height;
}

// ── where the lyric block lives in each layout ──────────────────────────────

export interface CoverLyricsSlot {
  /** Paragraph centre and width, as composition fractions (like a layer). */
  x: number;
  y: number;
  w: number;
  /** Box height as a composition fraction. */
  h: number;
  align: 'left' | 'center' | 'right';
}

interface LyricsBand {
  x: number;
  w: number;
  /** Top and bottom of the free band, composition fractions. */
  top: number;
  bottom: number;
  align: CoverLyricsSlot['align'];
  /** Smallest box the band may shrink to. */
  minHeight: number;
}

interface LayoutSpec {
  art: { x: number; y: number; scale: number; frame?: CoverState['art']['frame'] };
  title: Partial<CoverTextState> & { y: number };
  subtitle: Partial<CoverTextState> & { y: number };
  meta: Partial<CoverTextState> & { y: number };
  visualizer: CoverVisualizerPlacement;
  band: LyricsBand;
}

/**
 * The four layouts with the lyric block in the frame. The backdrop each preset
 * already authored is kept; only the tenants' boxes move, so the character of a
 * layout (blurred split, centred object, bottom band, floating frame) survives.
 *
 * Values are authored for 16:9 and 9:16 separately: a portrait frame has the
 * room to stack art → lyrics → title, and uses it.
 */
const LANDSCAPE_SPECS: Record<CoverPresetId, LayoutSpec> = {
  'cover-left': {
    art: { x: 0.245, y: 0.42, scale: 0.27 },
    title: { y: 0.345, size: 56, weight: 700, align: 'left', x: 0.66, width: 0.5, letterSpacing: -1.2, lineHeight: 1.16 },
    subtitle: { y: 0.452, size: 27, align: 'left', x: 0.66, width: 0.5 },
    meta: { y: 0.512, size: 18, align: 'left', x: 0.66, width: 0.5, letterSpacing: 2.4 },
    visualizer: { x: 0.66, y: 0.585, w: 0.5, h: 0.075, opacity: 0.78 },
    band: { x: 0.66, w: 0.5, top: 0.68, bottom: 0.955, align: 'left', minHeight: 0.09 },
  },
  'center-focus': {
    art: { x: 0.5, y: 0.215, scale: 0.2 },
    title: { y: 0.796, size: 56, weight: 700, align: 'center', x: 0.5, width: 0.78 },
    subtitle: { y: 0.866, size: 27, align: 'center', x: 0.5, width: 0.78 },
    meta: { y: 0.906, size: 18, align: 'center', x: 0.5, width: 0.78, letterSpacing: 2.8 },
    visualizer: { x: 0.5, y: 0.73, w: 0.3, h: 0.018, opacity: 0.7 },
    band: { x: 0.5, w: 0.78, top: 0.43, bottom: 0.712, align: 'center', minHeight: 0.09 },
  },
  'bottom-card': {
    art: { x: 0.33, y: 0.7, scale: 0.19, frame: 'thin-border' },
    title: { y: 0.655, size: 50, weight: 700, align: 'left', x: 0.66, width: 0.42 },
    subtitle: { y: 0.722, size: 26, align: 'left', x: 0.66, width: 0.42 },
    meta: { y: 0.772, size: 18, align: 'left', x: 0.66, width: 0.42, letterSpacing: 2 },
    visualizer: { x: 0.66, y: 0.885, w: 0.42, h: 0.04, opacity: 0.62 },
    band: { x: 0.5, w: 0.8, top: 0.1, bottom: 0.48, align: 'center', minHeight: 0.1 },
  },
  'floating-frame': {
    art: { x: 0.5, y: 0.3, scale: 0.22, frame: 'glow-frame' },
    title: { y: 0.6, size: 54, weight: 600, align: 'center', x: 0.5, width: 0.76 },
    subtitle: { y: 0.668, size: 26, align: 'center', x: 0.5, width: 0.76 },
    meta: { y: 0.712, size: 18, align: 'center', x: 0.5, width: 0.76, letterSpacing: 3 },
    visualizer: { x: 0.5, y: 0.535, w: 0.3, h: 0.02, opacity: 0.66 },
    band: { x: 0.5, w: 0.76, top: 0.745, bottom: 0.955, align: 'center', minHeight: 0.09 },
  },
};

const PORTRAIT_SPECS: Record<CoverPresetId, LayoutSpec> = {
  'cover-left': {
    art: { x: 0.5, y: 0.33, scale: 0.6 },
    title: { y: 0.665, size: 52, weight: 700, align: 'center', x: 0.5, width: 0.84, letterSpacing: -1, lineHeight: 1.16 },
    subtitle: { y: 0.737, size: 27, align: 'center', x: 0.5, width: 0.84 },
    meta: { y: 0.788, size: 18, align: 'center', x: 0.5, width: 0.84, letterSpacing: 2.2 },
    visualizer: { x: 0.5, y: 0.56, w: 0.8, h: 0.045, opacity: 0.62 },
    band: { x: 0.5, w: 0.84, top: 0.808, bottom: 0.955, align: 'center', minHeight: 0.075 },
  },
  'center-focus': {
    art: { x: 0.5, y: 0.34, scale: 0.58, frame: 'rounded-cover' },
    title: { y: 0.625, size: 50, weight: 700, align: 'center', x: 0.5, width: 0.86 },
    subtitle: { y: 0.688, size: 26, align: 'center', x: 0.5, width: 0.86 },
    meta: { y: 0.73, size: 17, align: 'center', x: 0.5, width: 0.86, letterSpacing: 2.6 },
    visualizer: { x: 0.5, y: 0.55, w: 0.62, h: 0.038, opacity: 0.62 },
    band: { x: 0.5, w: 0.86, top: 0.758, bottom: 0.96, align: 'center', minHeight: 0.075 },
  },
  'bottom-card': {
    art: { x: 0.5, y: 0.655, scale: 0.36, frame: 'thin-border' },
    title: { y: 0.822, size: 46, weight: 700, align: 'center', x: 0.5, width: 0.86 },
    subtitle: { y: 0.875, size: 25, align: 'center', x: 0.5, width: 0.86 },
    meta: { y: 0.912, size: 17, align: 'center', x: 0.5, width: 0.86, letterSpacing: 2 },
    visualizer: { x: 0.5, y: 0.775, w: 0.6, h: 0.026, opacity: 0.55 },
    band: { x: 0.5, w: 0.86, top: 0.1, bottom: 0.5, align: 'center', minHeight: 0.1 },
  },
  'floating-frame': {
    art: { x: 0.5, y: 0.36, scale: 0.58, frame: 'glow-frame' },
    title: { y: 0.615, size: 52, weight: 600, align: 'center', x: 0.5, width: 0.84 },
    subtitle: { y: 0.672, size: 26, align: 'center', x: 0.5, width: 0.84 },
    meta: { y: 0.712, size: 17, align: 'center', x: 0.5, width: 0.84, letterSpacing: 3 },
    visualizer: { x: 0.5, y: 0.55, w: 0.6, h: 0.036, opacity: 0.62 },
    band: { x: 0.5, w: 0.84, top: 0.735, bottom: 0.96, align: 'center', minHeight: 0.075 },
  },
};

function specFor(id: CoverPresetId, comp: CompSize): LayoutSpec {
  const portrait = comp.height > comp.width;
  return (portrait ? PORTRAIT_SPECS : LANDSCAPE_SPECS)[id];
}

function role(role: CoverTextRole, patch: Partial<CoverTextState>): CoverTextState {
  return { ...defaultCoverText(role), ...patch };
}

/**
 * The lyric block's box for a layout and a presentation: the presentation's own
 * height when the band has room for it, the band itself when it does not (the
 * renderer then keeps the block inside the box and drops context rows first).
 */
export function lyricsSlotFor(id: CoverPresetId, comp: CompSize, presentation: LyricsPresentationId): CoverLyricsSlot {
  const band = specFor(id, comp).band;
  const available = Math.max(0.02, band.bottom - band.top);
  const wanted = lyricsNeededHeight(presentation, comp);
  const h = Math.min(available, Math.max(band.minHeight, wanted));
  return { x: band.x, y: band.bottom - h / 2, w: band.w, h, align: band.align };
}

/**
 * A layout with the lyric block in it. The backdrop stays the preset's own; the
 * album art, the three type roles and the spectrum get the variant's boxes.
 */
export function coverPresetWithLyrics(id: CoverPresetId, comp: CompSize): CoverState {
  const base = coverPresetState(id, comp);
  const spec = specFor(id, comp);
  return {
    preset: id,
    backdrop: { ...base.backdrop },
    art: { ...defaultCoverArt(), ...spec.art, frame: spec.art.frame ?? base.art.frame },
    text: {
      title: role('title', spec.title),
      subtitle: role('subtitle', spec.subtitle),
      meta: role('meta', spec.meta),
    },
  };
}

/** Where the spectrum breathes when the lyric block is in the frame. */
export function coverLyricsVisualizer(id: CoverPresetId, comp: CompSize): CoverVisualizerPlacement {
  return { ...specFor(id, comp).visualizer };
}

/** The band a layout hands to lyrics, for the free-space fallback and tests. */
export function lyricsBandOf(id: CoverPresetId, comp: CompSize): LyricsBand {
  return { ...specFor(id, comp).band };
}

/** The same four layouts with the lyric block in the frame. */
export function matchLyricsLayout(state: CoverState, comp: CompSize): CoverPresetId | null {
  for (const id of COVER_PRESET_IDS) {
    if (sameState(state, coverPresetWithLyrics(id, comp))) return id;
  }
  return null;
}

// ── style: presentation + cover typography ──────────────────────────────────

const EXPORT_WEIGHTS = [400, 500, 600, 700];

function snapWeight(value: number): number {
  let best = EXPORT_WEIGHTS[0];
  for (const weight of EXPORT_WEIGHTS) {
    if (Math.abs(weight - value) < Math.abs(best - value)) best = weight;
  }
  return best;
}

/**
 * The lyric layer's data for a presentation in a layout.
 *
 * With `followCover` the type family, weight, spacing, line height and the two
 * colours come from the cover's Title/Subtitle, so the lyric block is part of the
 * same typographic system. Without it, the presentation's own neutral type is
 * used and the user can dress it by hand.
 */
export function lyricsStyleFor(
  presentation: LyricsPresentationId,
  comp: CompSize,
  cover?: CoverState | null,
  options: { followCover?: boolean; align?: CoverLyricsSlot['align']; fallback?: string } = {},
): LyricsData {
  const style = lyricsPresentationStyle(presentation, comp);
  const follow = options.followCover === true && Boolean(cover);
  const title = cover?.text.title;
  const subtitle = cover?.text.subtitle;
  return {
    family: follow && title ? title.family : defaultCoverText('subtitle').family,
    size: style.size,
    weight: follow && title ? snapWeight(title.weight) : style.weight,
    letterSpacing: follow && title ? title.letterSpacing : style.letterSpacing,
    lineHeight: follow && title ? Math.max(1.2, Math.min(2.2, title.lineHeight + 0.28)) : style.lineHeight,
    align: options.align ?? title?.align ?? 'center',
    color: follow && subtitle ? subtitle.color : '#8b93b8',
    activeColor: follow && title ? title.color : '#ffffff',
    contextLines: style.contextLines,
    shadow: style.shadow,
    outline: false,
    outlineColor: 'rgba(0,0,0,0.7)',
    transition: style.transition,
    crossfade: style.crossfade,
    box: style.box,
    boxColor: style.boxColor,
    boxOpacity: style.boxOpacity,
    boxPadding: style.boxPadding,
    boxRadius: style.boxRadius,
    uppercase: false,
    // A track without an LRC draws nothing at all: no placeholder, no empty
    // plate, no reserved band. `fitToBox` keeps long lines inside the box.
    fallback: options.fallback ?? '',
    presentation,
    followCover: follow,
    contextOpacity: style.contextOpacity,
    contextScale: style.contextScale,
    fitToBox: true,
  };
}

/**
 * The typography fields a cover edit should push into a lyric layer that follows
 * the cover. Position, size and the presentation's own rhythm are left alone.
 */
export function coverTypographyPatch(cover: CoverState): Partial<LyricsData> {
  const title = cover.text.title;
  const subtitle = cover.text.subtitle;
  return {
    family: title.family,
    weight: snapWeight(title.weight),
    letterSpacing: title.letterSpacing,
    lineHeight: Math.max(1.2, Math.min(2.2, title.lineHeight + 0.28)),
    color: subtitle.color,
    activeColor: title.color,
  };
}
