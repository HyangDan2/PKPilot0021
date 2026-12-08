import type { CompSize } from '../scene/defaults';
import { sortLayers } from '../scene/defaults';
import { transformToPx } from '../scene/geometry';
import { evaluateTransform } from '../scene/animation';
import type {
  ArtworkFrame,
  BackgroundVideoLayer,
  CoverFrameStyle,
  EffectsConfig,
  Layer,
  LyricsData,
  MediaFit,
  TextData,
  VisualizerConfig,
  VfxLayer,
} from '../scene/types';
import type { AudioAnalysis } from '../audio/analysis';
import { drawVisualizer, roundedRect } from '../visualizer/draw';
import type { VisualizerFrame } from '../visualizer/frame';
import { cameraAt, drawEffects } from './effects';
import {
  contentRect,
  drawBackdropOverlays,
  drawBackdropPicture,
  pictureLuminance,
  type BackdropSpec,
} from './backdrop';
import { lineOpacity, type LyricsView } from './lyrics';
import { drawVfxLayer } from '../vfx/render';

type LyricsInput = LyricsView | { lines: string[]; active: number } | null;

export interface SceneRenderInput {
  layers: Layer[];
  comp: CompSize;
  time: number;
  visualizer: VisualizerFrame | null;
  lyrics: LyricsInput;
  tokens: Record<string, string>;
  artwork: CanvasImageSource | null;
  background: CanvasImageSource | null;
  /** Decoded frame/video element of the background-video layer. */
  backgroundVideo?: CanvasImageSource | null;
  /** Timeline length; layers with end <= start run for the whole video. */
  duration: number;
  /** Phase B effects stack; absent = no effects (Phase A behaviour). */
  effects?: EffectsConfig;
  /** Deterministic analysis of the same moment, used by the reactive camera. */
  analysis?: AudioAnalysis;
  /**
   * Editor-only hints ("NO ARTWORK", the LRC instruction line). The preview
   * shows them; an exported video never does, so a finished file has no
   * placeholder text in it (D-03). Defaults to true.
   */
  showPlaceholders?: boolean;
}

export function layerActive(layer: Layer, time: number, duration: number): boolean {
  // FIX-05 — layer ranges are half-open ([start, end)), which is right for
  // switching between two layers at the same instant, but the very last instant
  // of the timeline belongs to the scene: the transport lands on `duration`
  // when the last sample ends, and an open-ended layer (end = 0, meaning "the
  // whole timeline") used to fall out of its own range there, leaving an empty
  // stage — the blackout after the final track. Evaluate that instant as the
  // last representable one, so the background and every open layer stay.
  const instant = duration > 0 ? Math.min(time, duration - 1e-6) : time;
  const end = layer.end > layer.start ? layer.end : Math.max(duration, layer.start + 1e-6);
  return instant >= layer.start - 1e-6 && instant < end;
}

export function resolveTokens(text: string, tokens: Record<string, string>): string {
  return text.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (_, key: string) => tokens[key.toLowerCase()] ?? '');
}

function applyPaint(ctx: CanvasRenderingContext2D, layer: Layer, transform: Layer['transform'], comp: CompSize): void {
  const rect = transformToPx(transform, comp);
  ctx.globalAlpha = transform.opacity;
  ctx.globalCompositeOperation = layer.blend === 'normal' ? 'source-over' : (layer.blend as GlobalCompositeOperation);
  ctx.translate(rect.cx, rect.cy);
  if (transform.rotation) ctx.rotate((transform.rotation * Math.PI) / 180);
}

type BackgroundPictureData =
  | Extract<Layer, { type: 'background-image' }>['data']
  | Extract<Layer, { type: 'background-video' }>['data'];

/** The presentation fields a Cover Layout backdrop shares with a plain one. */
function backdropSpec(data: BackgroundPictureData): BackdropSpec {
  return {
    fit: data.fit,
    blur: data.blur,
    brightness: data.brightness,
    dim: data.dim,
    coverSource: data.coverSource,
    tint: data.tint,
    tintOpacity: data.tintOpacity,
    vignette: data.vignette,
    scrim: data.scrim,
    readability: data.readability,
  };
}

/**
 * Draws a backdrop picture (the layer's own, or the album cover when the cover
 * layout says so) and then its presentation overlays.
 */
function drawBackdrop(
  ctx: CanvasRenderingContext2D,
  picture: CanvasImageSource,
  rect: { w: number; h: number },
  data: BackgroundPictureData,
  cacheKey: string | null,
): void {
  const spec = backdropSpec(data);
  drawBackdropPicture(ctx, picture, rect, spec, mediaView(data), mediaFilter(data), cacheKey);
  drawBackdropOverlays(ctx, rect, spec, data.readability ? pictureLuminance(picture, cacheKey) : null);
}

function drawGradient(
  ctx: CanvasRenderingContext2D,
  layer: Extract<Layer, { type: 'background-image' }>,
  comp: CompSize,
  transform: Layer['transform'],
  artwork: CanvasImageSource | null,
): void {
  const data = layer.data;
  const rect = transformToPx(transform, comp);
  const coverBackdrop = data.coverSource === 'artwork' && artwork;
  const image = data.kind === 'image' && data.imageUrl ? imageCache.get(data.imageUrl) : null;
  const picture = coverBackdrop ? artwork : image;
  if (picture) {
    drawBackdrop(ctx, picture, rect, data, coverBackdrop ? null : data.imageUrl);
    return;
  }
  const angle = (data.gradient.angle * Math.PI) / 180;
  const half = Math.hypot(rect.w, rect.h) / 2;
  const gradient = ctx.createLinearGradient(
    -Math.cos(angle) * half,
    -Math.sin(angle) * half,
    Math.cos(angle) * half,
    Math.sin(angle) * half,
  );
  gradient.addColorStop(0, data.gradient.from);
  gradient.addColorStop(1, data.gradient.to);
  ctx.save();
  ctx.fillStyle = gradient;
  ctx.fillRect(-rect.w / 2, -rect.h / 2, rect.w, rect.h);
  ctx.restore();
  drawBackdropOverlays(ctx, rect, backdropSpec(data), null);
}

const imageCache = new Map<string, CanvasImageSource>();

/** Registers a decoded image for a URL so background layers can draw it. */
export function registerImage(url: string, image: CanvasImageSource): void {
  imageCache.set(url, image);
}

export function forgetImage(url: string): void {
  imageCache.delete(url);
}

/** Content view of a background picture: pan and zoom on top of the fit. */
export interface MediaView {
  zoom: number;
  offsetX: number;
  offsetY: number;
}

const clampRange = (value: number | undefined, min: number, max: number, fallback: number): number => {
  const number = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.min(max, Math.max(min, number));
};

/**
 * Reads the pan/zoom of a background picture. Absent values mean "as fitted",
 * so every project written before these controls existed draws unchanged.
 */
export function mediaView(data: { zoom?: number; offsetX?: number; offsetY?: number }): MediaView {
  return {
    zoom: clampRange(data.zoom, 0.1, 8, 1),
    offsetX: clampRange(data.offsetX, -1, 1, 0),
    offsetY: clampRange(data.offsetY, -1, 1, 0),
  };
}

/**
 * The canvas filter a background picture is drawn with. Both the Studio canvas
 * and the headless Skia surface behind the Companion apply `blur()` and
 * `brightness()` the same way, so preview and export stay identical.
 */
export function mediaFilter(data: { blur: number; brightness?: number }): string | null {
  const parts: string[] = [];
  if (data.blur > 0) parts.push(`blur(${Math.round(data.blur)}px)`);
  const brightness = clampRange(data.brightness, 0.1, 3, 1);
  if (Math.abs(brightness - 1) > 0.001) parts.push(`brightness(${brightness.toFixed(3)})`);
  return parts.length ? parts.join(' ') : null;
}

function drawImageFit(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource,
  rect: { x: number; y: number; w: number; h: number },
  fit: MediaFit,
  radius: number,
  view: MediaView = { zoom: 1, offsetX: 0, offsetY: 0 },
): void {
  const source = image as unknown as { width?: number; height?: number; videoWidth?: number; videoHeight?: number };
  const iw = source.videoWidth ?? source.width ?? rect.w;
  const ih = source.videoHeight ?? source.height ?? rect.h;
  if (!iw || !ih) return;
  const box = contentRect(iw, ih, rect, fit, view);
  const w = box.w;
  const h = box.h;
  const x = rect.x + rect.w / 2 + box.x;
  const y = rect.y + rect.h / 2 + box.y;

  ctx.save();
  if (radius > 0) {
    roundedRect(ctx, rect.x, rect.y, rect.w, rect.h, radius);
    ctx.clip();
  } else if (fit === 'crop') {
    // `cover` lets a picture larger than its box spill over; `crop` is the
    // layer-sized window: fill the box, then keep only what is inside it.
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.w, rect.h);
    ctx.clip();
  }
  ctx.drawImage(image, x, y, w, h);
  ctx.restore();
}

function drawVideo(
  ctx: CanvasRenderingContext2D,
  layer: BackgroundVideoLayer,
  comp: CompSize,
  transform: Layer['transform'],
  video: CanvasImageSource | null,
  artwork: CanvasImageSource | null,
): void {
  const data = layer.data;
  const rect = transformToPx(transform, comp);
  const coverBackdrop = data.coverSource === 'artwork' && artwork;
  if (coverBackdrop) {
    drawBackdrop(ctx, artwork, rect, data, null);
    return;
  }
  if (video) {
    // A video's every frame is new, so its blur is a direct destination-space
    // filter (no half-size cache) — the decoded source is already smooth.
    drawBackdrop(ctx, video, rect, data, null);
    return;
  }
  ctx.save();
  ctx.fillStyle = '#0a0d16';
  ctx.fillRect(-rect.w / 2, -rect.h / 2, rect.w, rect.h);
  ctx.restore();
  drawBackdropOverlays(ctx, rect, backdropSpec(data), null);
}

function drawVfx(
  ctx: CanvasRenderingContext2D,
  layer: VfxLayer,
  comp: CompSize,
  transform: Layer['transform'],
  time: number,
  analysis: AudioAnalysis | undefined,
): void {
  const rect = transformToPx(transform, comp);
  drawVfxLayer(ctx, layer.data, { w: rect.w, h: rect.h }, time, analysis);
}

function drawTextLayer(
  ctx: CanvasRenderingContext2D,
  layer: Extract<Layer, { type: 'text' }>,
  comp: CompSize,
  tokens: Record<string, string>,
  transform: Layer['transform'],
): void {
  const data = layer.data;
  const rect = transformToPx(transform, comp);
  const raw = resolveTokens(data.content, tokens);
  const content = data.uppercase ? raw.toUpperCase() : raw;
  if (!content.trim()) return;
  drawParagraph(ctx, content, data, rect.w, rect.h, data.color, true, 1);
}

function textBox(
  ctx: CanvasRenderingContext2D,
  data: TextData | LyricsData,
  width: number,
  height: number,
  radius: number,
  opacity: number,
): void {
  if (!data.box || data.boxOpacity <= 0) return;
  ctx.save();
  ctx.globalAlpha = Math.min(1, Math.max(0, data.boxOpacity)) * opacity;
  ctx.fillStyle = data.boxColor;
  roundedRect(ctx, -width / 2, -height / 2, width, height, radius);
  ctx.fill();
  ctx.restore();
}

function drawParagraph(
  ctx: CanvasRenderingContext2D,
  content: string,
  data: TextData | LyricsData,
  width: number,
  height: number,
  color: string,
  isText: boolean,
  lineOpacityValue: number,
): void {
  const size = Math.max(6, data.size);
  const weight = isText ? (data as TextData).weight : (data as LyricsData).weight;
  const shadow = data.shadow;
  const outline = data.outline;
  const letterSpacing = isText ? (data as TextData).letterSpacing : 0;
  const lineHeightRatio = isText ? (data as TextData).lineHeight : (data as LyricsData).lineHeight;
  ctx.font = `${weight} ${size}px ${data.family}`;
  ctx.textBaseline = 'top';
  const align = data.align;
  ctx.textAlign = align === 'center' ? 'center' : align === 'right' ? 'right' : 'left';
  const x = align === 'center' ? 0 : align === 'right' ? width / 2 : -width / 2;
  const lineHeight = size * (lineHeightRatio || 1.35);

  const lines = wrapText(ctx, content, width, letterSpacing);
  const totalHeight = Math.max(lineHeight, lines.length * lineHeight);
  const boxHeight = totalHeight + (data.box ? data.boxPadding * 2 : 0);
  textBox(ctx, data, width + data.boxPadding * 2, boxHeight, data.boxRadius, lineOpacityValue);
  let y = -Math.min(Math.max(height, boxHeight), totalHeight) / 2;

  ctx.save();
  ctx.globalAlpha = lineOpacityValue;
  if (letterSpacing) {
    const spaced = 'letterSpacing' in ctx;
    if (spaced) (ctx as unknown as { letterSpacing: string }).letterSpacing = `${letterSpacing}px`;
  }
  if (shadow) {
    ctx.shadowColor = 'rgba(0,0,0,0.65)';
    ctx.shadowBlur = size * 0.35;
    ctx.shadowOffsetY = size * 0.06;
  }
  for (const line of lines) {
    if (outline) {
      ctx.lineWidth = Math.max(2, size * 0.06);
      ctx.strokeStyle = data.outlineColor ?? 'rgba(0,0,0,0.7)';
      ctx.strokeText(line, x, y);
    }
    ctx.fillStyle = color;
    ctx.fillText(line, x, y);
    y += lineHeight;
  }
  ctx.restore();
}

/** Greedy word wrap that also breaks long CJK runs at character boundaries. */
export function wrapText(ctx: CanvasRenderingContext2D, content: string, maxWidth: number, letterSpacing = 0): string[] {
  const result: string[] = [];
  for (const paragraph of content.split('\n')) {
    if (!paragraph) {
      result.push('');
      continue;
    }
    const words = paragraph.includes(' ') ? paragraph.split(' ') : Array.from(paragraph);
    const joiner = paragraph.includes(' ') ? ' ' : '';
    let line = '';
    for (const word of words) {
      const candidate = line ? `${line}${joiner}${word}` : word;
      const width = ctx.measureText(candidate).width + letterSpacing * candidate.length;
      if (width > maxWidth && line) {
        result.push(line);
        line = word;
      } else {
        line = candidate;
      }
    }
    if (line) result.push(line);
  }
  return result;
}

const COVER_FRAMES: CoverFrameStyle[] = [
  'plain-square',
  'rounded-cover',
  'thin-border',
  'soft-shadow',
  'glass-frame',
  'glow-frame',
];

/** Frame IDs a Cover Layout frame paints (the three original ids do not). */
export function isCoverFrame(frame: string): frame is CoverFrameStyle {
  return COVER_FRAMES.includes(frame as CoverFrameStyle);
}

/** `#rrggbb` → `rgba(r,g,b,a)`; anything else is passed through as-is. */
function withAlpha(color: string, alpha: number): string {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!match) return color;
  const hex = match[1].length === 3 ? match[1].split('').map((part) => part + part).join('') : match[1];
  const value = Number.parseInt(hex, 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

interface FrameLook {
  /** Outer corner radius, composition px. */
  radius: number;
  /** Hairline width; 0 = none. */
  border: number;
  /** Soft shadow strength 0…1. */
  shadow: number;
  /** Breathing room between the frame and the picture, composition px. */
  padding: number;
  /** Translucent plate behind the picture (glass frame). */
  plate: boolean;
  /** Outer glow strength 0…1. */
  glow: number;
}

/**
 * The six Cover Layout frames as one look descriptor.
 *
 * They are quiet by design: no bevels, no thick outlines, no bright rim — a
 * hairline of at most a couple of pixels, a shadow a screen can swallow, and a
 * glow that reads as light rather than as a sticker.
 */
function frameLook(frame: CoverFrameStyle, data: ArtworkFrame, size: number): FrameLook {
  const intensity = typeof data.shadowIntensity === 'number' ? Math.max(0, Math.min(1, data.shadowIntensity)) : data.shadow ? 0.55 : 0;
  const radius = Math.max(0, Math.min(size / 2, data.radius));
  const border = Math.max(0, Math.min(4, data.borderWidth ?? 1.5));
  switch (frame) {
    case 'plain-square':
      return { radius: 0, border: 0, shadow: intensity, padding: 0, plate: false, glow: 0 };
    case 'rounded-cover':
      return { radius: Math.max(radius, 16), border: 0, shadow: intensity, padding: 0, plate: false, glow: 0 };
    case 'thin-border':
      return { radius: Math.max(4, radius), border, shadow: Math.min(0.35, intensity), padding: 0, plate: false, glow: 0 };
    case 'soft-shadow':
      return { radius: Math.max(radius, 12), border: 0, shadow: Math.max(0.6, intensity), padding: 0, plate: false, glow: 0 };
    case 'glass-frame':
      return { radius: Math.max(radius, 10), border: 1, shadow: Math.min(0.4, intensity), padding: data.padding ?? 14, plate: true, glow: 0 };
    case 'glow-frame':
      return { radius: Math.max(radius, 12), border: 0, shadow: 0.2, padding: data.padding ?? 18, plate: false, glow: 0.55 };
  }
}

function drawArtwork(
  ctx: CanvasRenderingContext2D,
  layer: Extract<Layer, { type: 'album-artwork' }>,
  comp: CompSize,
  artwork: CanvasImageSource | null,
  transform: Layer['transform'],
  showPlaceholder: boolean,
): void {
  const rect = transformToPx(transform, comp);
  const data = layer.data;
  const frame = data.frame;
  const coverFrame = isCoverFrame(frame) ? frame : null;
  const look = coverFrame ? frameLook(coverFrame, data, Math.min(rect.w, rect.h)) : null;
  const outerRadius = look ? look.radius : data.radius;
  const padding = look ? Math.max(0, Math.min(Math.min(rect.w, rect.h) / 3, look.padding)) : 0;
  const artW = Math.max(1, rect.w - padding * 2);
  const artH = Math.max(1, rect.h - padding * 2);
  const x = -rect.w / 2;
  const y = -rect.h / 2;
  const ax = x + padding;
  const ay = y + padding;

  ctx.save();
  const shadowStrength = look ? look.shadow : data.shadow ? 1 : 0;
  if (shadowStrength > 0) {
    ctx.save();
    ctx.shadowColor = `rgba(0,0,0,${(0.55 * Math.min(1, shadowStrength)).toFixed(3)})`;
    ctx.shadowBlur = Math.min(110, (coverFrame === 'soft-shadow' ? rect.w * 0.14 : rect.w * 0.075) * (0.6 + shadowStrength * 0.6));
    ctx.shadowOffsetY = Math.min(40, rect.h * (coverFrame === 'soft-shadow' ? 0.05 : 0.025));
    ctx.fillStyle = 'rgba(0,0,0,0.001)';
    roundedRect(ctx, x, y, rect.w, rect.h, outerRadius);
    ctx.fill();
    ctx.restore();
  }
  if (look && look.glow > 0) {
    // The glow is the picture's own light, not a neon rim: a wide, low-alpha
    // halo the colour of the frame's accent. The radial pass is what reads as
    // light in both rasterisers; the shadow pass below deepens it.
    const color = data.glowColor ?? '#8f7bff';
    const halo = ctx.createRadialGradient(0, 0, Math.min(rect.w, rect.h) * 0.34, 0, 0, Math.max(rect.w, rect.h) * 0.66);
    halo.addColorStop(0, withAlpha(color, 0.62 * look.glow));
    halo.addColorStop(0.4, withAlpha(color, 0.34 * look.glow));
    halo.addColorStop(1, withAlpha(color, 0));
    ctx.save();
    ctx.fillStyle = halo;
    ctx.fillRect(-rect.w * 0.85, -rect.h * 0.85, rect.w * 1.7, rect.h * 1.7);
    ctx.restore();
    ctx.save();
    ctx.shadowColor = data.glowColor ?? '#8f7bff';
    ctx.shadowBlur = Math.min(150, rect.w * (0.16 + look.glow * 0.12));
    ctx.shadowOffsetY = 0;
    ctx.globalAlpha = Math.min(0.75, look.glow);
    ctx.fillStyle = 'rgba(0,0,0,0.001)';
    roundedRect(ctx, x, y, rect.w, rect.h, outerRadius);
    ctx.fill();
    ctx.restore();
  }
  if (look?.plate) {
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    roundedRect(ctx, x, y, rect.w, rect.h, outerRadius);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.20)';
    ctx.lineWidth = 1;
    ctx.stroke();
    // One soft sheen across the top of the plate — the only highlight allowed.
    const sheen = ctx.createLinearGradient(0, y, 0, y + rect.h * 0.42);
    sheen.addColorStop(0, 'rgba(255,255,255,0.10)');
    sheen.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sheen;
    roundedRect(ctx, x, y, rect.w, rect.h, outerRadius);
    ctx.fill();
    ctx.restore();
  }
  if (frame === 'card') {
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    roundedRect(ctx, x - 10, y - 10, rect.w + 20, rect.h + 20, data.radius + 8);
    ctx.fill();
  }
  if (!artwork) {
    if (!showPlaceholder) {
      ctx.restore();
      return;
    }
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    roundedRect(ctx, ax, ay, artW, artH, outerRadius);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.font = `${Math.round(artH * 0.09)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('NO ARTWORK', 0, 0);
    ctx.restore();
    return;
  }
  if (frame === 'vinyl') {
    ctx.beginPath();
    ctx.arc(0, 0, Math.min(rect.w, rect.h) / 2, 0, Math.PI * 2);
    ctx.clip();
    drawImageFit(ctx, artwork, { x, y, w: rect.w, h: rect.h }, data.fit, 0);
  } else {
    drawImageFit(ctx, artwork, { x: ax, y: ay, w: artW, h: artH }, data.fit, outerRadius);
    if (look && look.border > 0) {
      ctx.save();
      ctx.strokeStyle = coverFrame === 'glass-frame' ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.42)';
      ctx.lineWidth = look.border;
      roundedRect(ctx, ax, ay, artW, artH, outerRadius);
      ctx.stroke();
      ctx.restore();
    }
  }
  ctx.restore();
}

function normalizeLyrics(input: LyricsInput): LyricsView | null {
  if (!input || !input.lines.length) return null;
  if ('times' in input) return input;
  return { lines: input.lines, times: input.lines.map(() => 0), active: input.active, progress: 0, remaining: null };
}

interface LyricsRow {
  text: string;
  alpha: number;
  color: string;
  size: number;
  weight: number;
  active: boolean;
  height: number;
}

/**
 * The lyric block, drawn from the existing LRC view.
 *
 * Two rules come from the cover integration and stay true outside it:
 *
 *   - **Nothing is drawn for a track without lyrics.** No placeholder line and
 *     no empty plate: the viewer sees the cover, not a gap that says "lyrics".
 *   - **A line never leaves its box.** Each line is wrapped to the layer's width
 *     (Korean, English and Japanese alike) and, on a layer that asks for it
 *     (`fitToBox`), the furthest context rows are dropped until the block fits
 *     the box height. The active line is the last thing to give way.
 *
 * Context lines are drawn at `contextOpacity` (default 0.72 — the value the
 * player has always used), never brighter than the active one.
 */
function drawLyricsLayer(
  ctx: CanvasRenderingContext2D,
  layer: Extract<Layer, { type: 'lyrics' }>,
  comp: CompSize,
  lyricsInput: LyricsInput,
  transform: Layer['transform'],
  tokens: Record<string, string>,
  showPlaceholder: boolean,
): void {
  const data = layer.data;
  const lyrics = normalizeLyrics(lyricsInput);
  const rect = transformToPx(transform, comp);
  const placeholder = showPlaceholder ? resolveTokens(data.fallback, tokens) : '';
  const content = lyrics ?? (placeholder.trim() ? { lines: [placeholder], times: [0], active: 0, progress: 0, remaining: null } : null);
  if (!content || !content.lines.length) return;

  const contextLines = Math.max(0, Math.round(data.contextLines));
  const active = content.active < 0 ? 0 : content.active;
  const first = Math.max(0, active - contextLines);
  const last = Math.min(content.lines.length - 1, active + contextLines);
  const baseSize = Math.max(6, data.size);
  const lineHeightRatio = data.lineHeight || 1.5;
  const contextOpacity = Math.max(0, Math.min(1, data.contextOpacity ?? 0.72));
  const contextScale = Math.max(0.4, Math.min(1, data.contextScale ?? 0.82));
  const letterSpacing = data.letterSpacing ?? 0;
  const innerWidth = Math.max(24, rect.w - (data.box ? data.boxPadding * 2 : 0));
  const measureCtx = ctx as unknown as { letterSpacing?: string };
  const supportsSpacing = 'letterSpacing' in ctx && letterSpacing !== 0;

  // ── rows: every drawn line, wrapped to the box width ────────────────────
  const blocks: LyricsRow[][] = [];
  for (let index = first; index <= last; index += 1) {
    const isActive = index === active;
    const size = isActive ? baseSize : Math.max(6, baseSize * contextScale);
    const weight = isActive ? Math.min(900, data.weight + 100) : data.weight;
    const alpha = lineOpacity(index, content, contextOpacity, data.crossfade, Math.max(1, contextLines));
    const source = data.uppercase ? content.lines[index].toUpperCase() : content.lines[index];
    ctx.font = `${weight} ${Math.round(size)}px ${data.family}`;
    if (supportsSpacing) measureCtx.letterSpacing = `${letterSpacing}px`;
    const wrapped = source.trim() ? wrapText(ctx, source, innerWidth, letterSpacing) : [];
    if (supportsSpacing) measureCtx.letterSpacing = '0px';
    blocks.push(
      wrapped.map((text) => ({
        text,
        alpha,
        color: isActive ? data.activeColor : data.color,
        size,
        weight,
        active: isActive,
        height: size * lineHeightRatio,
      })),
    );
  }

  // ── fit: context lines give way before the active one ───────────────────
  const rowsOf = (list: LyricsRow[][]) => list.reduce((sum, block) => sum + block.reduce((inner, row) => inner + row.height, 0), 0);
  if (data.fitToBox) {
    while (blocks.length > 1 && rowsOf(blocks) > rect.h + 0.5) {
      const activeBlock = blocks.findIndex((block) => block.some((row) => row.active));
      if (activeBlock < blocks.length - 1 - activeBlock) blocks.pop();
      else blocks.shift();
    }
    const only = blocks[0] ?? [];
    while (only.length > 1 && rowsOf([only]) > rect.h + 0.5) only.pop();
  }
  const rows = blocks.flat();
  if (!rows.length) return;

  const blockHeight = rowsOf(blocks);
  const lineHeight = baseSize * lineHeightRatio;
  const scrollOffset = data.transition === 'scroll' ? content.progress * lineHeight : 0;
  let y = -Math.min(rect.h, blockHeight) / 2 - scrollOffset;

  if (data.box) {
    const boxHeight = Math.min(rect.h, blockHeight) + data.boxPadding * 2;
    textBox(ctx, data, rect.w + data.boxPadding * 2, boxHeight, data.boxRadius, 1);
  }

  ctx.save();
  ctx.textBaseline = 'top';
  ctx.textAlign = data.align === 'center' ? 'center' : data.align === 'right' ? 'right' : 'left';
  const x = data.align === 'center' ? 0 : data.align === 'right' ? rect.w / 2 : -rect.w / 2;
  if (supportsSpacing) measureCtx.letterSpacing = `${letterSpacing}px`;
  for (const row of rows) {
    if (row.alpha <= 0.01) {
      y += row.height;
      continue;
    }
    ctx.font = `${row.weight} ${Math.round(row.size)}px ${data.family}`;
    ctx.fillStyle = row.color;
    ctx.globalAlpha = row.alpha;
    if (data.shadow) {
      ctx.shadowColor = 'rgba(0,0,0,0.55)';
      ctx.shadowBlur = row.size * 0.28;
    } else {
      ctx.shadowBlur = 0;
    }
    const baseline = y - (row.height - row.size) / 4;
    if (data.outline && row.active) {
      ctx.lineWidth = Math.max(2, row.size * 0.06);
      ctx.strokeStyle = data.outlineColor;
      ctx.strokeText(row.text, x, baseline);
    }
    ctx.fillText(row.text, x, baseline);
    y += row.height;
  }
  ctx.restore();
}

/**
 * Draws one frame of the scene. Shared by the preview canvas and (Phase C) the
 * offline renderer so the exported video is the same picture the editor showed.
 *
 * Order: solid base → camera (Ken Burns / reactive zoom) → layers by z →
 * rain/snow/particles → grain → vignette → glow.
 */
export function renderScene(ctx: CanvasRenderingContext2D, input: SceneRenderInput): void {
  const { comp } = input;
  ctx.save();
  ctx.clearRect(0, 0, comp.width, comp.height);
  ctx.fillStyle = '#05060d';
  ctx.fillRect(0, 0, comp.width, comp.height);

  const camera = input.effects
    ? cameraAt(input.effects, comp, input.duration, input.time, input.analysis?.bassPulse ?? 0)
    : { scale: 1, x: 0, y: 0 };
  const cameraActive = Math.abs(camera.scale - 1) > 1e-4 || Math.abs(camera.x) > 1e-3 || Math.abs(camera.y) > 1e-3;
  if (cameraActive) {
    ctx.translate(comp.width / 2 + camera.x, comp.height / 2 + camera.y);
    ctx.scale(camera.scale, camera.scale);
    ctx.translate(-comp.width / 2, -comp.height / 2);
  }

  for (const layer of sortLayers(input.layers)) {
    if (!layer.visible) continue;
    if (!layerActive(layer, input.time, input.duration)) continue;
    const transform = evaluateTransform(layer, input.time);
    ctx.save();
    applyPaint(ctx, layer, transform, comp);
    if (layer.type === 'background-image') {
      drawGradient(ctx, layer, comp, transform, input.artwork);
    } else if (layer.type === 'background-video') {
      drawVideo(ctx, layer, comp, transform, input.backgroundVideo ?? null, input.artwork);
    } else if (layer.type === 'album-artwork') {
      drawArtwork(ctx, layer, comp, input.artwork, transform, input.showPlaceholders !== false);
    } else if (layer.type === 'visualizer') {
      const rect = transformToPx(transform, comp);
      drawVisualizer(
        ctx,
        input.visualizer ?? { bars: new Float32Array(0), wave: new Float32Array(0), level: 0, bass: 0, mid: 0, treble: 0, peak: 0, progress: 0, time: input.time },
        layer.data as VisualizerConfig,
        { x: -rect.w / 2, y: -rect.h / 2, w: rect.w, h: rect.h },
      );
    } else if (layer.type === 'text') {
      drawTextLayer(ctx, layer, comp, input.tokens, transform);
    } else if (layer.type === 'vfx') {
      // VFX layers are ordinary layers: their z decides whether they sit over
      // the visualizer (foreground) or under it (ambient), and the transform
      // decides where and how large the effect field is.
      drawVfx(ctx, layer, comp, transform, input.time, input.analysis);
    } else if (layer.type === 'lyrics') {
      drawLyricsLayer(ctx, layer, comp, input.lyrics, transform, input.tokens, input.showPlaceholders !== false);
    }
    ctx.restore();
  }

  if (cameraActive) ctx.restore();

  if (input.effects) {
    drawEffects(ctx, {
      comp,
      effects: input.effects,
      time: input.time,
      duration: input.duration,
      bass: input.analysis?.bassPulse ?? input.analysis?.bass ?? 0,
    });
  }
  ctx.restore();
}
