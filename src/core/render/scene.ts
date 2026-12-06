import type { CompSize } from '../scene/defaults';
import { sortLayers } from '../scene/defaults';
import { transformToPx } from '../scene/geometry';
import { evaluateTransform } from '../scene/animation';
import type {
  BackgroundVideoLayer,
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

function drawGradient(
  ctx: CanvasRenderingContext2D,
  layer: Extract<Layer, { type: 'background-image' }>,
  comp: CompSize,
  transform: Layer['transform'],
): void {
  const data = layer.data;
  const rect = transformToPx(transform, comp);
  if (data.kind === 'image' && data.imageUrl) {
    const image = imageCache.get(data.imageUrl);
    ctx.save();
    const filter = mediaFilter(data);
    if (filter) ctx.filter = filter;
    if (image) {
      drawImageFit(
        ctx,
        image,
        { x: -rect.w / 2, y: -rect.h / 2, w: rect.w, h: rect.h },
        data.fit,
        0,
        mediaView(data),
      );
    } else {
      ctx.fillStyle = data.gradient.from;
      ctx.fillRect(-rect.w / 2, -rect.h / 2, rect.w, rect.h);
    }
    ctx.restore();
  } else {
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
    ctx.fillStyle = gradient;
    ctx.fillRect(-rect.w / 2, -rect.h / 2, rect.w, rect.h);
  }
  if (data.dim > 0) {
    ctx.fillStyle = `rgba(0,0,0,${Math.min(1, data.dim)})`;
    ctx.fillRect(-rect.w / 2, -rect.h / 2, rect.w, rect.h);
  }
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
  let scaleX = rect.w / iw;
  let scaleY = rect.h / ih;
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
  const w = iw * scaleX;
  const h = ih * scaleY;
  const x = rect.x + (rect.w - w) / 2 + view.offsetX * rect.w;
  const y = rect.y + (rect.h - h) / 2 + view.offsetY * rect.h;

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
): void {
  const data = layer.data;
  const rect = transformToPx(transform, comp);
  if (video) {
    ctx.save();
    const filter = mediaFilter(data);
    if (filter) ctx.filter = filter;
    drawImageFit(
      ctx,
      video,
      { x: -rect.w / 2, y: -rect.h / 2, w: rect.w, h: rect.h },
      data.fit,
      0,
      mediaView(data),
    );
    ctx.restore();
  } else {
    ctx.fillStyle = '#0a0d16';
    ctx.fillRect(-rect.w / 2, -rect.h / 2, rect.w, rect.h);
  }
  if (data.dim > 0) {
    ctx.fillStyle = `rgba(0,0,0,${Math.min(1, data.dim)})`;
    ctx.fillRect(-rect.w / 2, -rect.h / 2, rect.w, rect.h);
  }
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
  // FIX-01 — a VFX layer is composited once, as a picture, instead of letting
  // the effect's internal `lighter` strokes land on the scene:
  //   1. the effect draws into its own transparent buffer, where its additive
  //      internal style is exactly the look it always had;
  //   2. that finished picture is composited with the layer's own blend mode
  //      and its opacity, once.
  // So Normal / Screen / Add are real choices now, opacity is independent of
  // the blend, three stacked VFX layers each keep their own mode, and the
  // preview and the export run this very function.
  const width = Math.max(1, Math.round(rect.w));
  const height = Math.max(1, Math.round(rect.h));
  const outerAlpha = ctx.globalAlpha;
  const opacity = Math.min(1, Math.max(0, transform.opacity));
  // Fast path: the additive composite the effects are designed with. Adding a
  // stroke at 60% opacity is the same as adding it whole and taking 60% of the
  // sum, so an Add layer draws straight onto the scene — no buffer, no extra
  // full-frame pass, exactly the cost the effect had before this correction.
  if (layer.blend === 'lighter') {
    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.globalCompositeOperation = 'lighter';
    drawVfxLayer(ctx, layer.data, { w: rect.w, h: rect.h }, time, analysis);
    ctx.restore();
    ctx.globalAlpha = outerAlpha;
    return;
  }
  // Everything else (Normal / Screen / Overlay / Multiply …) needs the picture
  // first and the blend second: draw the effect into a buffer, then composite it
  // once with the layer's blend and its opacity. The buffer is allocated at the
  // device resolution of this scene, so a half-scale preview does not pay for a
  // full 1080p offscreen pass.
  const matrix = typeof ctx.getTransform === 'function' ? ctx.getTransform() : null;
  // The buffer never resolves finer than 1280 px on its long edge: these are soft
  // glows, and a full-frame composite of an oversized RGBA buffer costs far more
  // in Chromium/Skia than the extra detail it paints (measured: a full-frame
  // Lens Flare at 1920 px cost 63 ms per frame through the buffer, while the
  // same picture at 1280 px costs a fraction of that).
  const rawScale = matrix ? Math.max(0.1, Math.min(4, Math.hypot(matrix.a, matrix.b))) : 1;
  const deviceScale = Math.min(rawScale, MAX_BUFFER_EDGE / Math.max(1, Math.max(width, height)));
  const buffer = ensureLayerBuffer(ctx, Math.max(1, Math.round(width * deviceScale)), Math.max(1, Math.round(height * deviceScale)));
  if (!buffer) {
    // No offscreen canvas in this environment: draw straight into the scene,
    // which is the pre-correction path (visible only in exotic embeddings).
    drawVfxLayer(ctx, layer.data, { w: rect.w, h: rect.h }, time, analysis);
    return;
  }
  const surface = buffer.ctx;
  const bufferW = Math.max(1, Math.round(width * deviceScale));
  const bufferH = Math.max(1, Math.round(height * deviceScale));
  surface.setTransform(1, 0, 0, 1, 0, 0);
  surface.globalAlpha = 1;
  surface.globalCompositeOperation = 'source-over';
  surface.clearRect(0, 0, bufferW, bufferH);
  surface.save();
  // Effects draw in the layer's local coordinates (origin at the centre) at the
  // same device scale as the scene, so the buffer's pixels map 1:1 onto it.
  surface.setTransform(deviceScale, 0, 0, deviceScale, bufferW / 2, bufferH / 2);
  drawVfxLayer(surface, layer.data, { w: rect.w, h: rect.h }, time, analysis);
  surface.restore();

  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.globalCompositeOperation = layer.blend === 'normal' ? 'source-over' : (layer.blend as GlobalCompositeOperation);
  ctx.drawImage(buffer.canvas as unknown as CanvasImageSource, -rect.w / 2, -rect.h / 2, rect.w, rect.h);
  ctx.restore();
  ctx.globalAlpha = outerAlpha;
}

// ── reusable compositing buffer (FIX-01) ───────────────────────────────────

/** The slice of a canvas this module needs; the DOM canvas and Skia both fit. */
export interface LayerBufferLike {
  width: number;
  height: number;
  getContext(type: '2d'): CanvasRenderingContext2D | null;
}

/** Longest edge of a compositing buffer, in device pixels. */
const MAX_BUFFER_EDGE = 1280;

let layerBufferFactory: ((width: number, height: number) => LayerBufferLike | null) | null = null;

/**
 * Installs the offscreen-canvas source for the scene renderer. The browser
 * needs nothing (it falls back to a DOM canvas / OffscreenCanvas); the headless
 * Companion hands its own Skia surface in so an export composites exactly like
 * the preview.
 */
export function setLayerBufferFactory(factory: ((width: number, height: number) => LayerBufferLike | null) | null): void {
  layerBufferFactory = factory;
}

interface LayerBuffer {
  canvas: LayerBufferLike;
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
}

/** One buffer per scene context, resized only when the layer box changes. */
const layerBuffers = new WeakMap<CanvasRenderingContext2D, LayerBuffer>();

function createLayerBuffer(width: number, height: number): LayerBufferLike | null {
  if (layerBufferFactory) {
    try {
      return layerBufferFactory(width, height);
    } catch {
      return null;
    }
  }
  if (typeof OffscreenCanvas !== 'undefined') {
    try {
      return new OffscreenCanvas(width, height) as unknown as LayerBufferLike;
    } catch {
      /* fall through to the DOM path */
    }
  }
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas as unknown as LayerBufferLike;
  }
  return null;
}

function ensureLayerBuffer(scene: CanvasRenderingContext2D, width: number, height: number): LayerBuffer | null {
  let entry = layerBuffers.get(scene);
  if (!entry || entry.width < width || entry.height < height) {
    const canvas = createLayerBuffer(Math.max(width, entry?.width ?? 0), Math.max(height, entry?.height ?? 0));
    if (!canvas) return null;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    entry = { canvas, ctx, width: canvas.width, height: canvas.height };
    layerBuffers.set(scene, entry);
  }
  return entry;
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
  const x = -rect.w / 2;
  const y = -rect.h / 2;

  ctx.save();
  if (data.shadow) {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = Math.min(80, rect.w * 0.08);
    ctx.shadowOffsetY = Math.min(30, rect.h * 0.04);
    ctx.fillStyle = 'rgba(0,0,0,0.001)';
    roundedRect(ctx, x, y, rect.w, rect.h, data.radius);
    ctx.fill();
    ctx.restore();
  }
  if (data.frame === 'card') {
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
    roundedRect(ctx, x, y, rect.w, rect.h, data.radius);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.font = `${Math.round(rect.h * 0.09)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('NO ARTWORK', 0, 0);
    ctx.restore();
    return;
  }
  if (data.frame === 'vinyl') {
    ctx.beginPath();
    ctx.arc(0, 0, Math.min(rect.w, rect.h) / 2, 0, Math.PI * 2);
    ctx.clip();
    drawImageFit(ctx, artwork, { x, y, w: rect.w, h: rect.h }, data.fit, 0);
  } else {
    drawImageFit(ctx, artwork, { x, y, w: rect.w, h: rect.h }, data.fit, data.radius);
  }
  ctx.restore();
}

function normalizeLyrics(input: LyricsInput): LyricsView | null {
  if (!input || !input.lines.length) return null;
  if ('times' in input) return input;
  return { lines: input.lines, times: input.lines.map(() => 0), active: input.active, progress: 0, remaining: null };
}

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
  const lineHeight = data.size * (data.lineHeight || 1.5);
  const shown = last - first + 1;
  const scrollOffset = data.transition === 'scroll' ? content.progress * lineHeight : 0;
  let y = -Math.min(rect.h, shown * lineHeight) / 2 - scrollOffset;

  if (data.box) {
    const boxHeight = Math.min(rect.h, shown * lineHeight) + data.boxPadding * 2;
    textBox(ctx, data, rect.w + data.boxPadding * 2, boxHeight, data.boxRadius, 1);
  }

  ctx.save();
  ctx.textBaseline = 'top';
  for (let index = first; index <= last; index += 1) {
    const isActive = index === active;
    const alpha = lineOpacity(index, content, 0.72, data.crossfade);
    if (alpha <= 0.01) {
      y += lineHeight;
      continue;
    }
    const size = isActive ? data.size : data.size * 0.82;
    ctx.font = `${isActive ? Math.min(900, data.weight + 100) : data.weight} ${Math.round(size)}px ${data.family}`;
    ctx.fillStyle = isActive ? data.activeColor : data.color;
    ctx.globalAlpha = alpha;
    ctx.textAlign = data.align === 'center' ? 'center' : data.align === 'right' ? 'right' : 'left';
    if (data.shadow) {
      ctx.shadowColor = 'rgba(0,0,0,0.6)';
      ctx.shadowBlur = data.size * 0.3;
    } else {
      ctx.shadowBlur = 0;
    }
    const text = data.uppercase ? content.lines[index].toUpperCase() : content.lines[index];
    const x = data.align === 'center' ? 0 : data.align === 'right' ? rect.w / 2 : -rect.w / 2;
    if (data.outline && isActive) {
      ctx.lineWidth = Math.max(2, size * 0.06);
      ctx.strokeStyle = data.outlineColor;
      ctx.strokeText(text, x, y - (lineHeight - size) / 4);
    }
    ctx.fillText(text, x, y - (lineHeight - size) / 4);
    y += lineHeight;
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
      drawGradient(ctx, layer, comp, transform);
    } else if (layer.type === 'background-video') {
      drawVideo(ctx, layer, comp, transform, input.backgroundVideo ?? null);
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
