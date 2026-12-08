/**
 * Cover Layout Module — vocabulary.
 *
 * A playlist video's first impression is its cover frame: a backdrop treatment,
 * an album cover that sits on it like an object, and a title/subtitle/meta
 * hierarchy that stays readable over any picture. This module owns those three
 * systems and four layout presets that place them together.
 *
 * The module does not add a renderer of its own. It writes the player's own
 * layer data (background, album-artwork, text), which `renderScene` already
 * draws for the preview canvas and for the offline Skia companion — so a cover
 * edited here is the cover that ships in the MP4, by construction.
 */

import type {
  CoverBackgroundMode,
  CoverBackdropSource,
  CoverFrameStyle,
  CoverTextRole,
} from '../scene/types';

export type { CoverBackgroundMode, CoverFrameStyle, CoverTextRole };

export type CoverPresetId = 'cover-left' | 'center-focus' | 'bottom-card' | 'floating-frame';

export const COVER_PRESET_IDS: CoverPresetId[] = ['cover-left', 'center-focus', 'bottom-card', 'floating-frame'];

export interface CoverPresetMeta {
  id: CoverPresetId;
  label: string;
  note: string;
}

export const COVER_PRESETS_META: CoverPresetMeta[] = [
  { id: 'cover-left', label: 'Cover Left', note: '커버 왼쪽 · 텍스트 오른쪽 정렬' },
  { id: 'center-focus', label: 'Center Focus', note: '커버 중앙 · 하단 중앙 텍스트' },
  { id: 'bottom-card', label: 'Bottom Card', note: '커버 백드롭 · 하단 카드 밴드' },
  { id: 'floating-frame', label: 'Floating Frame', note: '글로우 프레임 · 떠 있는 오브제' },
];

export const COVER_BACKGROUND_MODES: Array<{ id: CoverBackgroundMode; label: string; note: string }> = [
  { id: 'original', label: 'Original Background', note: '원본 그대로' },
  { id: 'blurred', label: 'Blurred Backdrop', note: '흐림' },
  { id: 'dimmed', label: 'Dimmed Backdrop', note: '어둡게' },
  { id: 'tinted', label: 'Tinted Backdrop', note: '색조' },
  { id: 'blurred-dimmed', label: 'Blurred + Dimmed', note: '흐림 + 어둡게' },
  { id: 'blurred-cover', label: 'Blurred Cover Backdrop', note: '앨범 커버를 배경으로' },
];

export const COVER_FRAME_STYLES: Array<{ id: CoverFrameStyle; label: string; note: string }> = [
  { id: 'plain-square', label: 'Plain Square', note: '각진 사각형' },
  { id: 'rounded-cover', label: 'Rounded Cover', note: '둥근 모서리' },
  { id: 'thin-border', label: 'Thin Border', note: '얇은 테두리' },
  { id: 'soft-shadow', label: 'Soft Shadow', note: '부드러운 그림자' },
  { id: 'glass-frame', label: 'Glass Frame', note: '유리 판' },
  { id: 'glow-frame', label: 'Glow Frame', note: '은은한 광' },
];

export const COVER_TEXT_ROLES: Array<{ id: CoverTextRole; label: string; token: string }> = [
  { id: 'title', label: 'Title', token: '{{title}}' },
  { id: 'subtitle', label: 'Subtitle', token: '{{artist}}' },
  { id: 'meta', label: 'Meta', token: '{{album}} · {{year}}' },
];

/** How the backdrop is presented — the six modes are named states of these. */
export interface CoverBackdropState {
  mode: CoverBackgroundMode;
  /** Blur radius in composition px at 1080p. */
  blur: number;
  /** Darkening 0…1. */
  dim: number;
  tintColor: string;
  tintOpacity: number;
  /** Corner darkening 0…1. */
  vignette: number;
  /** Bottom-up scrim 0…1. */
  scrim: number;
  /** Picture zoom on top of its fit (1 = as fitted). */
  scale: number;
  /** Content pan, -1…1 of the layer box. */
  positionX: number;
  positionY: number;
  /** Dim a bright picture enough for the text to stay readable. */
  readability: boolean;
  /** Draw the album cover as the backdrop instead of the picture/clip. */
  coverSource: CoverBackdropSource;
}

export interface CoverArtState {
  frame: CoverFrameStyle;
  radius: number;
  borderWidth: number;
  /** Soft shadow strength 0…1. */
  shadow: number;
  /** Frame breathing room in composition px. */
  padding: number;
  /** Artwork width as a fraction of composition width. */
  scale: number;
  /** Artwork centre as a fraction of composition width/height. */
  x: number;
  y: number;
  fit: 'cover' | 'contain';
  glowColor: string;
}

export interface CoverTextState {
  family: string;
  weight: number;
  size: number;
  letterSpacing: number;
  lineHeight: number;
  align: 'left' | 'center' | 'right';
  color: string;
  shadow: boolean;
  /** Soft plate behind the line (TextData.box). */
  backplate: boolean;
  backplateColor: string;
  backplateOpacity: number;
  uppercase: boolean;
  /** Paragraph box centre and width, as composition fractions. */
  x: number;
  y: number;
  width: number;
}

export interface CoverState {
  /** The preset the layers currently match, or null for a hand-adjusted cover. */
  preset: CoverPresetId | null;
  backdrop: CoverBackdropState;
  art: CoverArtState;
  text: Record<CoverTextRole, CoverTextState>;
}

export const COVER_FONT_FAMILIES: Array<{ id: string; label: string; stack: string }> = [
  {
    id: 'pretendard',
    label: 'Pretendard Sans',
    stack: 'Pretendard Variable, Pretendard, "Apple SD Gothic Neo", system-ui, sans-serif',
  },
  { id: 'system-sans', label: 'System Sans', stack: 'system-ui, "Helvetica Neue", Arial, sans-serif' },
  { id: 'system-serif', label: 'System Serif', stack: 'Georgia, "Times New Roman", serif' },
];

export const DEFAULT_COVER_FAMILY = COVER_FONT_FAMILIES[0].stack;

export function defaultCoverBackdrop(): CoverBackdropState {
  return {
    mode: 'original',
    blur: 0,
    dim: 0,
    tintColor: '#141a38',
    tintOpacity: 0,
    vignette: 0,
    scrim: 0,
    scale: 1,
    positionX: 0,
    positionY: 0,
    readability: false,
    coverSource: 'own',
  };
}

export function defaultCoverArt(): CoverArtState {
  return {
    frame: 'soft-shadow',
    radius: 18,
    borderWidth: 1.5,
    shadow: 0.55,
    padding: 14,
    scale: 0.32,
    x: 0.5,
    y: 0.43,
    fit: 'cover',
    glowColor: '#8f7bff',
  };
}

export function defaultCoverText(role: CoverTextRole): CoverTextState {
  const family = DEFAULT_COVER_FAMILY;
  if (role === 'title') {
    return {
      family,
      weight: 700,
      size: 56,
      letterSpacing: -1,
      lineHeight: 1.18,
      align: 'left',
      color: '#ffffff',
      shadow: true,
      backplate: false,
      backplateColor: '#05060d',
      backplateOpacity: 0.45,
      uppercase: false,
      x: 0.66,
      y: 0.42,
      width: 0.5,
    };
  }
  if (role === 'subtitle') {
    return {
      family,
      weight: 500,
      size: 28,
      letterSpacing: 0,
      lineHeight: 1.3,
      align: 'left',
      color: '#d8dcf0',
      shadow: true,
      backplate: false,
      backplateColor: '#05060d',
      backplateOpacity: 0.4,
      uppercase: false,
      x: 0.66,
      y: 0.52,
      width: 0.5,
    };
  }
  return {
    family,
    weight: 500,
    size: 19,
    letterSpacing: 2,
    lineHeight: 1.4,
    align: 'left',
    color: '#9aa4c6',
    shadow: true,
    backplate: false,
    backplateColor: '#05060d',
    backplateOpacity: 0.35,
    uppercase: true,
    x: 0.66,
    y: 0.58,
    width: 0.5,
  };
}

export function defaultCoverState(): CoverState {
  return {
    preset: null,
    backdrop: defaultCoverBackdrop(),
    art: defaultCoverArt(),
    text: {
      title: defaultCoverText('title'),
      subtitle: defaultCoverText('subtitle'),
      meta: defaultCoverText('meta'),
    },
  };
}

/** The backdrop numbers each named mode stands for. */
export function backdropModePatch(mode: CoverBackgroundMode): Partial<CoverBackdropState> {
  switch (mode) {
    case 'original':
      return { mode, blur: 0, dim: 0, tintOpacity: 0, vignette: 0, scrim: 0, scale: 1, coverSource: 'own' };
    case 'blurred':
      return { mode, blur: 42, dim: 0.14, tintOpacity: 0, vignette: 0.12, scrim: 0.12, scale: 1.1, coverSource: 'own' };
    case 'dimmed':
      return { mode, blur: 0, dim: 0.4, tintOpacity: 0, vignette: 0.24, scrim: 0.2, scale: 1, coverSource: 'own' };
    case 'tinted':
      return { mode, blur: 0, dim: 0.16, tintOpacity: 0.42, vignette: 0.3, scrim: 0.16, scale: 1, coverSource: 'own' };
    case 'blurred-dimmed':
      return { mode, blur: 46, dim: 0.36, tintOpacity: 0, vignette: 0.22, scrim: 0.2, scale: 1.12, coverSource: 'own' };
    case 'blurred-cover':
      return { mode, blur: 54, dim: 0.42, tintOpacity: 0.1, vignette: 0.24, scrim: 0.28, scale: 1.22, coverSource: 'artwork' };
  }
}
