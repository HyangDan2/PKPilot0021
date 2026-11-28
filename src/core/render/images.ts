import { registerImage } from './scene';

const pending = new Map<string, Promise<HTMLImageElement | null>>();
const loaded = new Map<string, HTMLImageElement>();

/** Loads an image once per URL and registers it with the scene renderer. */
export function ensureImage(url: string | null | undefined): HTMLImageElement | null {
  if (!url) return null;
  const done = loaded.get(url);
  if (done) return done;
  if (typeof Image === 'undefined') return null;
  if (!pending.has(url)) {
    pending.set(
      url,
      new Promise<HTMLImageElement | null>((resolve) => {
        const image = new Image();
        image.crossOrigin = 'anonymous';
        image.onload = () => {
          loaded.set(url, image);
          registerImage(url, image);
          pending.delete(url);
          resolve(image);
        };
        image.onerror = () => {
          pending.delete(url);
          resolve(null);
        };
        image.src = url;
      }),
    );
  }
  return null;
}

export function loadedImage(url: string | null | undefined): HTMLImageElement | null {
  if (!url) return null;
  return loaded.get(url) ?? null;
}
