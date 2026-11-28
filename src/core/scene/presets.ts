import type { CompSize } from './defaults';
import { squareHeight } from './defaults';
import type { AspectId, Layer, LayerTransform } from './types';

export interface ScenePreset {
  id: string;
  name: string;
  note: string;
  swatch: [string, string];
  apply: (layers: Layer[], comp: CompSize, aspect: AspectId) => Layer[];
}

const portrait = (aspect: AspectId) => aspect === '9:16';

function relayout(
  layers: Layer[],
  byType: Partial<Record<Layer['type'], Partial<LayerTransform>>>,
): Layer[] {
  return layers.map((layer) => {
    const patch = byType[layer.type];
    return patch ? { ...layer, transform: { ...layer.transform, ...patch } } : layer;
  });
}

/**
 * Starting layouts, not the WO-09 template system: they only move the five
 * default layers. Template JSON, palettes and animation belong to Phase B.
 */
export const SCENE_PRESETS: ScenePreset[] = [
  {
    id: 'centered',
    name: 'Centered Art',
    note: '앨범 아트 중앙 · 스펙트럼 하단 · 가사 하단',
    swatch: ['#8f7bff', '#3fe6d0'],
    apply: (layers, comp, aspect) => {
      const artW = portrait(aspect) ? 0.72 : 0.32;
      const laid = relayout(layers, {
        'album-artwork': { x: 0.5, y: portrait(aspect) ? 0.42 : 0.41, w: artW, h: squareHeight(artW, comp) },
        visualizer: { x: 0.5, y: portrait(aspect) ? 0.75 : 0.8, w: portrait(aspect) ? 0.86 : 0.8, h: 0.17 },
        text: { x: 0.5, y: portrait(aspect) ? 0.09 : 0.12, w: 0.8, h: 0.1 },
        lyrics: { x: 0.5, y: portrait(aspect) ? 0.9 : 0.92, w: 0.8, h: 0.12 },
      });
      if (!portrait(aspect)) return laid;
      return laid.map((layer) => {
        if (layer.type === 'text') return { ...layer, data: { ...layer.data, size: Math.max(layer.data.size, 60) } };
        if (layer.type === 'lyrics') return { ...layer, data: { ...layer.data, size: Math.max(layer.data.size, 44) } };
        return layer;
      });
    },
  },
  {
    id: 'minimal',
    name: 'Minimal Album',
    note: '작은 아트 좌상단 · 얇은 진행 바 · 좌측 정렬',
    swatch: ['#30405f', '#9fb3d9'],
    apply: (layers, comp, aspect) => {
      const artW = portrait(aspect) ? 0.42 : 0.2;
      return relayout(layers, {
        'album-artwork': { x: portrait(aspect) ? 0.32 : 0.2, y: portrait(aspect) ? 0.3 : 0.34, w: artW, h: squareHeight(artW, comp) },
        visualizer: { x: 0.5, y: portrait(aspect) ? 0.82 : 0.9, w: 0.78, h: 0.05 },
        text: { x: portrait(aspect) ? 0.6 : 0.56, y: portrait(aspect) ? 0.3 : 0.36, w: 0.42, h: 0.1, rotation: 0 },
        lyrics: { x: 0.5, y: portrait(aspect) ? 0.72 : 0.74, w: 0.72, h: 0.12 },
      });
    },
  },
  {
    id: 'fullbleed',
    name: 'Full Art',
    note: '앨범 아트가 화면을 채우고 그 위에 스펙트럼',
    swatch: ['#ffcf6b', '#ff6b8b'],
    apply: (layers, _comp, aspect) =>
      relayout(layers, {
        'album-artwork': { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0 },
        visualizer: { x: 0.5, y: portrait(aspect) ? 0.86 : 0.88, w: 0.9, h: 0.14 },
        text: { x: 0.5, y: portrait(aspect) ? 0.84 : 0.8, w: 0.86, h: 0.08 },
        lyrics: { x: 0.5, y: portrait(aspect) ? 0.76 : 0.72, w: 0.82, h: 0.1 },
      }),
  },
];
