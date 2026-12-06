/**
 * Headless Canvas 2D for the companion (C-01, C-03).
 *
 * The renderer uses `skia-canvas`, which is the same Skia rasteriser Chromium
 * draws the preview with — CSS `font` stacks, `ctx.filter` blur, letter spacing
 * and every blend mode the scene engine uses behave the same way there as in the
 * Studio. Pixels leave the surface as raw RGBA (`toBufferSync('raw')`), which
 * can be piped straight into FFmpeg without an image encode.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { Canvas, FontLibrary, Image } from 'skia-canvas';
import { registerImage, setLayerBufferFactory } from '../../src/core/render/scene';
import { setTileCanvasFactory } from '../../src/core/render/effects';

export interface Surface {
  canvas: Canvas;
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  /** Raw RGBA of the last drawn frame. */
  rgba(): Buffer;
}

export function createSurface(width: number, height: number): Surface {
  const canvas = new Canvas(width, height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  return {
    canvas,
    ctx,
    width,
    height,
    rgba: () => canvas.toBufferSync('raw') as Buffer,
  };
}

/**
 * Gives the shared render path a canvas for the grain tile. Without this the
 * grain effect — part of several templates — is skipped headlessly and the
 * export would differ from the preview.
 */
export function installGrainSurface(): void {
  setTileCanvasFactory((width, height) => {
    const canvas = new Canvas(width, height);
    return canvas as unknown as { width: number; height: number; getContext(type: '2d'): CanvasRenderingContext2D | null };
  });
  // FIX-01 — the compositing buffer a VFX layer is blended through. Skia has no
  // `document`/`OffscreenCanvas`, so the exporter hands its own surface in and
  // the exported frame composites the effects exactly like the preview does.
  setLayerBufferFactory((width, height) => {
    const canvas = new Canvas(width, height);
    return canvas as unknown as { width: number; height: number; getContext(type: '2d'): CanvasRenderingContext2D | null };
  });
}

// ── fonts ──────────────────────────────────────────────────────────────────

const FONT_FAMILIES: Array<{ family: string; match: RegExp }> = [
  { family: 'Pretendard', match: /pretendard/i },
  { family: 'Noto Sans KR', match: /notosanskr|notosanscjk/i },
  { family: 'Noto Sans', match: /^notosans[-_]?(regular|bold|medium|black|light)?\.(ttf|otf)$/i },
  { family: 'Inter', match: /inter[-_]/i },
  { family: 'Georgia', match: /georgia/i },
  // The scene's own fallbacks: the preview resolves these through the browser's
  // font stack, so the headless surface must resolve them the same way instead
  // of falling back to a serif default.
  { family: 'system-ui', match: /notosans[-_]?regular|notosanskr/i },
  { family: 'sans-serif', match: /notosans[-_]?regular|notosanskr/i },
];

function collectFontFiles(dir: string, depth = 0, out: string[] = []): string[] {
  if (depth > 3) return out;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) collectFontFiles(path, depth + 1, out);
    else if (['.ttf', '.otf', '.ttc'].includes(extname(entry.name).toLowerCase()) && out.length < 400) out.push(path);
  }
  return out;
}

export interface FontReport {
  registered: Array<{ family: string; files: number }>;
  families: string[];
}

/**
 * Registers family names the scene templates ask for. Without this a machine
 * that only ships a Latin font renders Korean lyrics as tofu, which would be a
 * preview/render difference invisible until export.
 */
export function registerFonts(dirs: string[]): FontReport {
  const files = dirs.filter((dir) => existsSync(dir)).flatMap((dir) => collectFontFiles(dir));
  const registered: Array<{ family: string; files: number }> = [];
  for (const { family, match } of FONT_FAMILIES) {
    const hits = files.filter((file) => match.test(file.split('/').pop() ?? ''));
    if (!hits.length) continue;
    try {
      FontLibrary.use(family, hits);
      registered.push({ family, files: hits.length });
    } catch {
      /* a broken font file must not stop the render */
    }
  }
  return { registered, families: [...FontLibrary.families] };
}

// ── images ─────────────────────────────────────────────────────────────────

const imageCache = new Map<string, Image>();

/** Loads a data URL or file path into a Canvas image (cached by source). */
export async function loadImage(src: string): Promise<Image | null> {
  if (!src) return null;
  const cached = imageCache.get(src);
  if (cached) return cached;
  const image = new Image();
  try {
    if (src.startsWith('data:')) {
      const comma = src.indexOf(',');
      const meta = src.slice(5, comma);
      const payload = src.slice(comma + 1);
      const bytes = meta.includes('base64') ? Buffer.from(payload, 'base64') : Buffer.from(decodeURIComponent(payload));
      image.src = bytes;
    } else if (existsSync(src)) {
      image.src = readFileSync(src);
    } else {
      return null;
    }
    imageCache.set(src, image);
    // The scene's own cache keys by the URL the project stores.
    registerImage(src, image as unknown as CanvasImageSource);
    return image;
  } catch {
    return null;
  }
}

/** Drops image memory once a job is finished. */
export function clearImageCache(): void {
  imageCache.clear();
}

// Background video lives in `companion/src/video.ts` (RC2): the streaming
// decoder, the data-URL materialiser and the probe moved there together so one
// module owns every frame that comes out of a clip. Earlier builds kept a
// reader here that was never qualified for export.
