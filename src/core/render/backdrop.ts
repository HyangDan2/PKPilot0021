/**
 * Cover Layout — background presentation.
 *
 * The six backdrop modes (original / blurred / dimmed / tinted /
 * blurred + dimmed / blurred cover) are drawn here, in the one render path the
 * preview canvas and the offline Skia companion share. Everything is a pure
 * function of the layer's data and the picture handed in, so the same layer
 * data draws the same backdrop in both engines.
 *
 * Two details keep a backdrop looking like a finished frame rather than a
 * stretched thumbnail:
 *
 * - **Blur is applied in destination space, after a smoothed half-resolution
 *   pass.** A small album cover blown up to 1920 px and then blurred can show
 *   the upscaler's blocking; drawing the picture once into a half-size surface
 *   (with smoothing) and then blurring that surface at full size hides the
 *   block edges and halves the cost of a wide gaussian. The half-size surface is
 *   cached per picture and layer size, so a still backdrop costs one pass.
 * - **Readability guard.** When `readability` is on, the picture's own mean
 *   luminance is sampled on a 16×16 downsample and the backdrop is dimmed by
 *   the excess, so a white album cover cannot swallow the title.
 */

import type { CompSize } from '../scene/defaults';
import type { CoverBackdropSource, MediaFit } from '../scene/types';
import { createOffscreenSurface, type TileCanvasLike } from './effects';

export interface BackdropView {
  zoom: number;
  offsetX: number;
  offsetY: number;
}

/** The subset of a background layer's data that shapes its presentation. */
export interface BackdropSpec {
  fit: MediaFit;
  blur: number;
  brightness?: number;
  /** Darkening 0…1. */
  dim: number;
  coverSource?: CoverBackdropSource;
  tint?: string;
  tintOpacity?: number;
  vignette?: number;
  scrim?: number;
  readability?: boolean;
}

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

/** Where a picture lands inside a box for a fit mode and a pan/zoom view. */
export function contentRect(
  imageWidth: number,
  imageHeight: number,
  rect: { w: number; h: number },
  fit: MediaFit,
  view: BackdropView = { zoom: 1, offsetX: 0, offsetY: 0 },
): { x: number; y: number; w: number; h: number } {
  let scaleX = rect.w / imageWidth;
  let scaleY = rect.h / imageHeight;
  if (fit === 'cover' || fit === 'crop') {
    const scale = Math.max(scaleX, scaleY);
    scaleX = scale;
    scaleY = scale;
  } else if (fit === 'contain') {
    const scale = Math.min(scaleX, scaleY);
    scaleX = scale;
    scaleY = scale;
  }
  scaleX *= view.zoom;
  scaleY *= view.zoom;
  const w = imageWidth * scaleX;
  const h = imageHeight * scaleY;
  return {
    x: -rect.w / 2 + (rect.w - w) / 2 + view.offsetX * rect.w,
    y: -rect.h / 2 + (rect.h - h) / 2 + view.offsetY * rect.h,
    w,
    h,
  };
}

type PictureLike = {
  width?: number;
  height?: number;
  videoWidth?: number;
  videoHeight?: number;
};

export function pictureSize(image: unknown, rect: { w: number; h: number }): { w: number; h: number } {
  const source = image as PictureLike;
  const w = source.videoWidth ?? source.width ?? rect.w;
  const h = source.videoHeight ?? source.height ?? rect.h;
  return { w, h };
}

/** True when the picture is a video element or a decoded video frame canvas. */
function isMovingPicture(image: unknown): boolean {
  const source = image as { videoWidth?: number; tagName?: string };
  return typeof source.videoWidth === 'number' && source.videoWidth > 0;
}

// ── the half-resolution blur pass ──────────────────────────────────────────

interface BlurEntry {
  surface: TileCanvasLike;
  canvas: CanvasImageSource;
  w: number;
  h: number;
}

const blurCache = new Map<string, BlurEntry | null>();

/** Clears the half-resolution backdrop cache (tests, media swap). */
export function clearBackdropCaches(): void {
  blurCache.clear();
  luminanceCache.clear();
  luminanceSurface = null;
}

function blurKey(cacheKey: string, rect: { w: number; h: number }, view: BackdropView, blur: number): string {
  return `${cacheKey}|${Math.round(rect.w)}x${Math.round(rect.h)}|${Math.round(blur)}|${view.zoom.toFixed(2)}|${view.offsetX.toFixed(2)}|${view.offsetY.toFixed(2)}`;
}

/**
 * The picture drawn once into a half-size surface, already fitted and panned.
 * `null` when the environment has no canvas to spare (the caller then draws the
 * picture directly with the same filter, which is what every pre-cover project
 * did).
 */
function halfSizePass(
  image: CanvasImageSource,
  rect: { w: number; h: number },
  spec: BackdropSpec,
  view: BackdropView,
  cacheKey: string | null,
): BlurEntry | null {
  if (!cacheKey || isMovingPicture(image)) return null;
  const key = blurKey(cacheKey, rect, view, spec.blur);
  const cached = blurCache.get(key);
  if (cached !== undefined) return cached;
  const size = pictureSize(image, rect);
  if (!size.w || !size.h) {
    blurCache.set(key, null);
    return null;
  }
  const w = Math.max(2, Math.round(rect.w / 2));
  const h = Math.max(2, Math.round(rect.h / 2));
  const surface = createOffscreenSurface(w, h);
  const ctx = surface?.getContext('2d');
  if (!surface || !ctx) {
    blurCache.set(key, null);
    return null;
  }
  // `contentRect` answers in box-centred coordinates (the scene draws around a
  // translated origin); this surface has its origin at the top-left corner.
  const half = contentRect(size.w, size.h, { w: rect.w / 2, h: rect.h / 2 }, spec.fit, view);
  ctx.save();
  const smoothing = ctx as unknown as { imageSmoothingEnabled?: boolean; imageSmoothingQuality?: string };
  smoothing.imageSmoothingEnabled = true;
  smoothing.imageSmoothingQuality = 'high';
  if (spec.fit === 'crop') {
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.clip();
  }
  ctx.drawImage(image, w / 2 + half.x, h / 2 + half.y, half.w, half.h);
  ctx.restore();
  const entry: BlurEntry = { surface, canvas: surface as unknown as CanvasImageSource, w, h };
  blurCache.set(key, entry);
  return entry;
}

/**
 * Draws one backdrop picture into a layer box (the context is already
 * translated to the box centre). `filter` carries the layer's blur/brightness;
 * `blur` says whether a half-size pass is worth doing.
 */
export function drawBackdropPicture(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource,
  rect: { w: number; h: number },
  spec: BackdropSpec,
  view: BackdropView,
  filter: string | null,
  cacheKey: string | null,
): void {
  const size = pictureSize(image, rect);
  if (!size.w || !size.h) return;
  const half = spec.blur > 0 ? halfSizePass(image, rect, spec, view, cacheKey) : null;
  ctx.save();
  const smoothing = ctx as unknown as { imageSmoothingEnabled?: boolean; imageSmoothingQuality?: string };
  smoothing.imageSmoothingEnabled = true;
  smoothing.imageSmoothingQuality = 'high';
  if (filter) ctx.filter = filter;
  if (spec.fit === 'crop') {
    ctx.beginPath();
    ctx.rect(-rect.w / 2, -rect.h / 2, rect.w, rect.h);
    ctx.clip();
  }
  if (half) {
    // The half-size pass is already fitted to this box, so it is blitted 1:1
    // in geometry; the blur gaussian runs at full size and hides the upscale.
    ctx.drawImage(half.canvas, -rect.w / 2, -rect.h / 2, rect.w, rect.h);
  } else {
    const box = contentRect(size.w, size.h, rect, spec.fit, view);
    // A blurred picture is drawn a hair larger than its box so the gaussian's
    // soft edge never shows the box's boundary as a lighter fringe.
    const overscan = spec.blur > 0 ? 1 + Math.min(0.08, spec.blur / 900) : 1;
    ctx.drawImage(
      image,
      box.x - (box.w * (overscan - 1)) / 2,
      box.y - (box.h * (overscan - 1)) / 2,
      box.w * overscan,
      box.h * overscan,
    );
  }
  ctx.restore();
}

// ── luminance + the readability guard ──────────────────────────────────────

let luminanceSurface: (TileCanvasLike & { canvasLike?: unknown }) | null = null;
const luminanceCache = new Map<string, number>();

function sampleSurface(): TileCanvasLike | null {
  if (luminanceSurface) return luminanceSurface;
  const surface = createOffscreenSurface(16, 16);
  if (!surface) return null;
  luminanceSurface = surface as TileCanvasLike & { canvasLike?: unknown };
  return luminanceSurface;
}

/**
 * Mean relative luminance (0 = black, 1 = white) of a picture, from a 16×16
 * downsample. Still pictures are cached by their cache key; a video frame is
 * sampled as it comes.
 */
export function pictureLuminance(image: CanvasImageSource, cacheKey: string | null): number | null {
  if (cacheKey) {
    const cached = luminanceCache.get(cacheKey);
    if (cached !== undefined) return cached;
  }
  const surface = sampleSurface();
  const ctx = surface?.getContext('2d');
  if (!surface || !ctx) return null;
  try {
    ctx.clearRect(0, 0, 16, 16);
    ctx.drawImage(image, 0, 0, 16, 16);
    const data = ctx.getImageData(0, 0, 16, 16).data;
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) {
      sum += (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
    }
    const value = sum / (data.length / 4);
    if (cacheKey) luminanceCache.set(cacheKey, value);
    return value;
  } catch {
    return null;
  }
}

/**
 * Extra dimming a backdrop earns from its own brightness. 0 until mid-grey,
 * then up to 0.26 over white — enough to save a title, never enough to look
 * like a filter.
 */
export function readabilityDim(luminance: number | null): number {
  if (luminance === null || !Number.isFinite(luminance)) return 0;
  return Math.max(0, Math.min(0.26, (luminance - 0.45) * 0.55));
}

// ── overlays ───────────────────────────────────────────────────────────────

/**
 * Paints the presentation's overlays over the picture, inside the layer box.
 * Order is deliberate: readability → dim → tint → scrim → vignette, so nothing
 * brightens what the guard just darkened and a scrim still reads under a tint.
 */
export function drawBackdropOverlays(
  ctx: CanvasRenderingContext2D,
  rect: { w: number; h: number },
  spec: BackdropSpec,
  luminance: number | null,
): void {
  const x = -rect.w / 2;
  const y = -rect.h / 2;
  const extra = spec.readability ? readabilityDim(luminance) : 0;
  if (extra > 0) {
    ctx.save();
    ctx.fillStyle = `rgba(4,5,12,${extra.toFixed(3)})`;
    ctx.fillRect(x, y, rect.w, rect.h);
    ctx.restore();
  }
  if (spec.dim > 0) {
    ctx.save();
    ctx.fillStyle = `rgba(0,0,0,${clamp01(spec.dim).toFixed(3)})`;
    ctx.fillRect(x, y, rect.w, rect.h);
    ctx.restore();
  }
  const tintOpacity = clamp01(spec.tintOpacity ?? 0);
  if (tintOpacity > 0 && spec.tint) {
    ctx.save();
    ctx.globalAlpha = tintOpacity;
    ctx.fillStyle = spec.tint;
    ctx.fillRect(x, y, rect.w, rect.h);
    ctx.restore();
  }
  const scrim = clamp01(spec.scrim ?? 0);
  if (scrim > 0) {
    ctx.save();
    const gradient = ctx.createLinearGradient(0, y + rect.h * 0.28, 0, y + rect.h);
    gradient.addColorStop(0, 'rgba(3,4,10,0)');
    gradient.addColorStop(1, `rgba(3,4,10,${(0.92 * scrim).toFixed(3)})`);
    ctx.fillStyle = gradient;
    ctx.fillRect(x, y + rect.h * 0.28, rect.w, rect.h * 0.72);
    ctx.restore();
  }
  const vignette = clamp01(spec.vignette ?? 0);
  if (vignette > 0) {
    const radius = Math.hypot(rect.w, rect.h) / 2;
    const gradient = ctx.createRadialGradient(0, 0, radius * 0.45, 0, 0, radius * 1.02);
    gradient.addColorStop(0, 'rgba(0,0,0,0)');
    gradient.addColorStop(1, `rgba(0,0,0,${(0.85 * vignette).toFixed(3)})`);
    ctx.save();
    ctx.fillStyle = gradient;
    ctx.fillRect(x, y, rect.w, rect.h);
    ctx.restore();
  }
}

/** Composition-scale helper: cover values are authored at 1080p. */
export function coverScale(comp: CompSize): number {
  return Math.max(0.35, Math.min(3, Math.min(comp.width, comp.height) / 1080));
}
