import type { CompSize } from '../scene/defaults';
import { sortLayers } from '../scene/defaults';
import { transformToPx } from '../scene/geometry';
import type { Layer, LyricsData, TextData, VisualizerConfig } from '../scene/types';
import { drawVisualizer, roundedRect } from '../visualizer/draw';
import type { VisualizerFrame } from '../visualizer/frame';

export interface SceneRenderInput {
  layers: Layer[];
  comp: CompSize;
  time: number;
  visualizer: VisualizerFrame | null;
  lyrics: { lines: string[]; active: number } | null;
  tokens: Record<string, string>;
  artwork: CanvasImageSource | null;
  background: CanvasImageSource | null;
  /** Timeline length; layers with end <= start run for the whole video. */
  duration: number;
}

export function layerActive(layer: Layer, time: number, duration: number): boolean {
  const end = layer.end > layer.start ? layer.end : duration;
  return time >= layer.start - 1e-6 && time < Math.max(end, layer.start + 1e-6);
}

export function resolveTokens(text: string, tokens: Record<string, string>): string {
  return text.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (_, key: string) => tokens[key.toLowerCase()] ?? '');
}

function applyPaint(ctx: CanvasRenderingContext2D, layer: Layer, comp: CompSize): void {
  const rect = transformToPx(layer.transform, comp);
  ctx.globalAlpha = layer.transform.opacity;
  ctx.globalCompositeOperation = layer.blend === 'normal' ? 'source-over' : (layer.blend as GlobalCompositeOperation);
  ctx.translate(rect.cx, rect.cy);
  if (layer.transform.rotation) ctx.rotate((layer.transform.rotation * Math.PI) / 180);
}

function drawGradient(ctx: CanvasRenderingContext2D, layer: Extract<Layer, { type: 'background-image' }>, comp: CompSize): void {
  const data = layer.data;
  if (data.kind === 'image' && data.imageUrl) {
    const image = imageCache.get(data.imageUrl);
    if (image) {
      drawImageFit(ctx, image, { x: -comp.width / 2, y: -comp.height / 2, w: comp.width, h: comp.height }, data.fit, 0);
    } else {
      ctx.fillStyle = data.gradient.from;
      ctx.fillRect(-comp.width / 2, -comp.height / 2, comp.width, comp.height);
    }
  } else {
    const angle = (data.gradient.angle * Math.PI) / 180;
    const half = Math.hypot(comp.width, comp.height) / 2;
    const gradient = ctx.createLinearGradient(
      -Math.cos(angle) * half,
      -Math.sin(angle) * half,
      Math.cos(angle) * half,
      Math.sin(angle) * half,
    );
    gradient.addColorStop(0, data.gradient.from);
    gradient.addColorStop(1, data.gradient.to);
    ctx.fillStyle = gradient;
    ctx.fillRect(-comp.width / 2, -comp.height / 2, comp.width, comp.height);
  }
  if (data.dim > 0) {
    ctx.fillStyle = `rgba(0,0,0,${Math.min(1, data.dim)})`;
    ctx.fillRect(-comp.width / 2, -comp.height / 2, comp.width, comp.height);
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

function drawImageFit(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource,
  rect: { x: number; y: number; w: number; h: number },
  fit: 'cover' | 'contain' | 'stretch',
  radius: number,
): void {
  const source = image as unknown as { width?: number; height?: number };
  const iw = source.width ?? rect.w;
  const ih = source.height ?? rect.h;
  if (!iw || !ih) return;
  let scaleX = rect.w / iw;
  let scaleY = rect.h / ih;
  if (fit === 'cover') {
    const scale = Math.max(scaleX, scaleY);
    scaleX = scale;
    scaleY = scale;
  } else if (fit === 'contain') {
    const scale = Math.min(scaleX, scaleY);
    scaleX = scale;
    scaleY = scale;
  }
  const w = iw * scaleX;
  const h = ih * scaleY;
  const x = rect.x + (rect.w - w) / 2;
  const y = rect.y + (rect.h - h) / 2;

  ctx.save();
  if (radius > 0) {
    roundedRect(ctx, rect.x, rect.y, rect.w, rect.h, radius);
    ctx.clip();
  }
  ctx.drawImage(image, x, y, w, h);
  ctx.restore();
}

function drawTextLayer(ctx: CanvasRenderingContext2D, layer: Extract<Layer, { type: 'text' }>, comp: CompSize, tokens: Record<string, string>): void {
  const data = layer.data;
  const rect = transformToPx(layer.transform, comp);
  const content = resolveTokens(data.content, tokens);
  if (!content.trim()) return;
  drawParagraph(ctx, content, data, rect.w, rect.h, data.color, 1, false);
}

function drawParagraph(
  ctx: CanvasRenderingContext2D,
  content: string,
  data: TextData | LyricsData,
  width: number,
  height: number,
  color: string,
  lineOpacity: number,
  boldActive: boolean,
): void {
  const size = Math.max(6, data.size);
  const weight = 'weight' in data ? data.weight : boldActive ? 700 : 500;
  const shadow = data.shadow;
  const outline = 'outline' in data ? data.outline : false;
  ctx.font = `${weight} ${size}px ${data.family}`;
  ctx.textBaseline = 'top';
  const align = data.align;
  ctx.textAlign = align === 'center' ? 'center' : align === 'right' ? 'right' : 'left';
  const x = align === 'center' ? 0 : align === 'right' ? width / 2 : -width / 2;
  const letterSpacing = 'letterSpacing' in data ? data.letterSpacing : 0;
  const lineHeight = size * ('lineHeight' in data ? data.lineHeight : 1.35);

  const lines = wrapText(ctx, content, width, letterSpacing);
  const totalHeight = lines.length * lineHeight;
  let y = -Math.min(height, totalHeight) / 2;

  ctx.save();
  ctx.globalAlpha = lineOpacity;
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
      ctx.strokeStyle = 'rgba(0,0,0,0.7)';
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
): void {
  const rect = transformToPx(layer.transform, comp);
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

function drawLyricsLayer(
  ctx: CanvasRenderingContext2D,
  layer: Extract<Layer, { type: 'lyrics' }>,
  comp: CompSize,
  lyrics: { lines: string[]; active: number } | null,
): void {
  if (!lyrics || !lyrics.lines.length) return;
  const data = layer.data;
  const rect = transformToPx(layer.transform, comp);
  const contextLines = Math.max(0, Math.round(data.contextLines));
  const first = Math.max(0, lyrics.active - contextLines);
  const last = Math.min(lyrics.lines.length - 1, lyrics.active + contextLines);
  const lineHeight = data.size * 1.5;
  const shown = last - first + 1;
  let y = -Math.min(rect.h, shown * lineHeight) / 2;

  ctx.save();
  ctx.textBaseline = 'top';
  for (let index = first; index <= last; index += 1) {
    const active = index === lyrics.active;
    ctx.font = `${active ? 700 : 500} ${active ? data.size : data.size * 0.86}px ${data.family}`;
    ctx.fillStyle = active ? data.activeColor : data.color;
    ctx.globalAlpha = active ? 1 : 0.72;
    ctx.textAlign = data.align === 'center' ? 'center' : data.align === 'right' ? 'right' : 'left';
    if (data.shadow) {
      ctx.shadowColor = 'rgba(0,0,0,0.6)';
      ctx.shadowBlur = data.size * 0.3;
    }
    const x = data.align === 'center' ? 0 : data.align === 'right' ? rect.w / 2 : -rect.w / 2;
    ctx.fillText(lyrics.lines[index], x, y);
    y += lineHeight;
  }
  ctx.restore();
}

/**
 * Draws one frame of the scene. Shared by the preview canvas and (Phase C) the
 * offline renderer so the exported video is the same picture the editor showed.
 */
export function renderScene(ctx: CanvasRenderingContext2D, input: SceneRenderInput): void {
  const { comp } = input;
  ctx.save();
  ctx.clearRect(0, 0, comp.width, comp.height);
  ctx.fillStyle = '#05060d';
  ctx.fillRect(0, 0, comp.width, comp.height);

  for (const layer of sortLayers(input.layers)) {
    if (!layer.visible) continue;
    if (!layerActive(layer, input.time, input.duration)) continue;
    ctx.save();
    applyPaint(ctx, layer, comp);
    if (layer.type === 'background-image') {
      drawGradient(ctx, layer, comp);
    } else if (layer.type === 'album-artwork') {
      drawArtwork(ctx, layer, comp, input.artwork);
    } else if (layer.type === 'visualizer') {
      const rect = transformToPx(layer.transform, comp);
      drawVisualizer(
        ctx,
        input.visualizer ?? { bars: new Float32Array(0), wave: new Float32Array(0), level: 0, bass: 0, mid: 0, treble: 0, peak: 0, progress: 0, time: input.time },
        layer.data as VisualizerConfig,
        { x: -rect.w / 2, y: -rect.h / 2, w: rect.w, h: rect.h },
      );
    } else if (layer.type === 'text') {
      drawTextLayer(ctx, layer, comp, input.tokens);
    } else if (layer.type === 'lyrics') {
      drawLyricsLayer(ctx, layer, comp, input.lyrics);
    }
    ctx.restore();
  }
  ctx.restore();
}
