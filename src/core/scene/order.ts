/**
 * Painter order (WO-08).
 *
 * A background is the picture the rest of the scene sits on, so it stays beneath
 * every other layer no matter what its `z` says: a background video added later
 * or a stray z edit can never put the background in front of the artwork, the
 * visualizer or the text. The order is a pure function of the layer list and is
 * shared by the renderer (preview + export) and by canvas hit-testing, so what
 * you click is what you see.
 *
 * It lives in its own module because both the scene defaults and the geometry
 * helpers need it, and neither may import the other.
 */

import type { Layer, LayerType } from './types';

/** Layer types that paint a background picture. */
export const BACKGROUND_TYPES: LayerType[] = ['background-image', 'background-video'];

export function isBackgroundType(type: LayerType): boolean {
  return type === 'background-image' || type === 'background-video';
}

/** Bottom → top painter order: backgrounds first, then z ascending (stable). */
export function orderLayers(layers: Layer[]): Layer[] {
  return layers
    .map((layer, index) => ({ layer, index }))
    .sort((a, b) => {
      const background = (layer: Layer) => (isBackgroundType(layer.type) ? 0 : 1);
      return background(a.layer) - background(b.layer) || a.layer.z - b.layer.z || a.index - b.index;
    })
    .map((entry) => entry.layer);
}

/** Top → bottom order, for hit-testing the topmost layer under a point. */
export function frontToBack(layers: Layer[]): Layer[] {
  return orderLayers(layers).slice().reverse();
}
