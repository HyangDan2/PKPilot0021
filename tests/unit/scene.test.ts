import { describe, expect, it } from 'vitest';
import { compOf, createDefaultLayers, createLayer, sortLayers, squareHeight } from '../../src/core/scene/defaults';
import {
  handleAt,
  handlePoints,
  layerAt,
  layerCorners,
  moveTransform,
  normalizeTransform,
  pointInLayer,
  resizeTransform,
} from '../../src/core/scene/geometry';
import { SCENE_PRESETS } from '../../src/core/scene/presets';
import type { Layer } from '../../src/core/scene/types';

const comp = compOf('16:9'); // 1920×1080

const textLayer = (): Layer => createDefaultLayers('16:9').find((layer) => layer.type === 'text')!;

describe('scene defaults', () => {
  it('builds the five Phase A layers with a square artwork', () => {
    const layers = createDefaultLayers('16:9');
    expect(layers.map((layer) => layer.type)).toEqual(['background-image', 'album-artwork', 'visualizer', 'text', 'lyrics']);
    const art = layers.find((layer) => layer.type === 'album-artwork')!;
    expect(art.transform.w * comp.width).toBeCloseTo(art.transform.h * comp.height, 4);
    expect(squareHeight(0.32, comp)).toBeCloseTo(0.5689, 3);
  });

  it('sorts layers by z and keeps duplicates above the original', () => {
    const layers = createDefaultLayers('16:9');
    const extra = createLayer('text', '16:9', layers);
    const sorted = sortLayers([...layers, extra]);
    expect(sorted[sorted.length - 1].id).toBe(extra.id);
    expect(extra.z).toBeGreaterThan(0);
  });

  it('has three layout presets that all keep the layers', () => {
    for (const preset of SCENE_PRESETS) {
      const layers = preset.apply(createDefaultLayers('9:16'), compOf('9:16'), '9:16');
      expect(layers.length).toBe(5);
      const art = layers.find((layer) => layer.type === 'album-artwork')!;
      expect(art.transform.x).toBeGreaterThan(0);
    }
  });
});

describe('hit testing and transforms', () => {
  it('finds a layer under a point and ignores hidden ones', () => {
    const layers = createDefaultLayers('16:9');
    const art = layers.find((layer) => layer.type === 'album-artwork')!;
    const center = { x: art.transform.x * comp.width, y: art.transform.y * comp.height };
    expect(pointInLayer(art, comp, center)).toBe(true);
    expect(layerAt(layers, comp, center)?.id).toBe(art.id);

    art.visible = false;
    expect(layerAt(layers, comp, center)?.id).not.toBe(art.id);
  });

  it('hits handles at the rotated corners', () => {
    const layer = textLayer();
    layer.transform = { ...layer.transform, x: 0.5, y: 0.5, w: 0.4, h: 0.2, rotation: 30 };
    const handles = handlePoints(layer.transform, comp);
    for (const [id, point] of Object.entries(handles)) {
      expect(handleAt(layer, comp, point, 2)).toBe(id);
    }
    const corners = layerCorners(layer, comp);
    expect(corners.length).toBe(4);
  });

  it('moves by pixel deltas and resizes from a corner keeping the aspect ratio', () => {
    const layer = textLayer();
    layer.transform = { x: 0.5, y: 0.5, w: 0.2, h: 0.1, rotation: 0, opacity: 1 };
    const moved = moveTransform(layer.transform, 96, 54, comp);
    expect(moved.x).toBeCloseTo(0.55, 6);
    expect(moved.y).toBeCloseTo(0.55, 6);

    const resized = resizeTransform(layer.transform, 'se', 96, 54, comp, { keepAspect: true });
    expect(resized.w).toBeGreaterThan(layer.transform.w);
    const before = (layer.transform.w * comp.width) / (layer.transform.h * comp.height);
    const after = (resized.w * comp.width) / (resized.h * comp.height);
    expect(after).toBeCloseTo(before, 5);
    // Top-left corner stays put when dragging the bottom-right handle.
    expect(resized.x - resized.w / 2).toBeCloseTo(layer.transform.x - layer.transform.w / 2, 5);
  });

  it('resizes along a rotated layer’s own edges', () => {
    const layer = textLayer();
    const rotated = { x: 0.5, y: 0.5, w: 0.3, h: 0.2, rotation: 90, opacity: 1 };
    layer.transform = rotated;
    // Dragging the east handle down in screen space grows the rotated width.
    const resized = resizeTransform(rotated, 'e', 0, 50, comp);
    expect(resized.w).toBeGreaterThan(rotated.w);
    expect(resized.h).toBeCloseTo(rotated.h, 5);
  });

  it('clamps and wraps transforms', () => {
    const normalized = normalizeTransform({ x: 2, y: -3, w: 0, h: 9, rotation: 725, opacity: 2 });
    expect(normalized.x).toBe(1.5);
    expect(normalized.opacity).toBe(1);
    expect(normalized.rotation).toBe(5);
    expect(normalized.w).toBeGreaterThan(0);
  });
});
