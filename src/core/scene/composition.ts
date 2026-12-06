/**
 * Composition Presets (Gate 2).
 *
 * A Composition Preset is the whole look of the frame in one press: it sets the
 * visualizer's V3 colour rendering and shape *and* the VFX layer stack around
 * it (Phase 1 + Phase 2, six effects). The two halves were separate controls in
 * Gate 1 — a colour mode on the visualizer and VFX layers added by hand — so a
 * person had to know which pair went together. These are the pairs that were
 * tuned against a real track in the Gate 2 QA renders.
 *
 * Applying one is a single `commit`, i.e. one undo step, and the VFX stack it
 * owns is replaced as a whole (undo restores the previous stack).
 */

import type { BlendMode, Layer, LayerTransform, VisualizerConfig, VfxData, VfxKind } from './types';
import type { ProjectState } from '../project/types';
import { compOf, createVfxLayer } from './defaults';
import { makeVfxData } from '../vfx/types';

export interface CompositionVfxSpec {
  kind: VfxKind;
  /** Values folded over the effect's own defaults. */
  data?: Partial<VfxData>;
  z?: number;
  blend?: BlendMode;
  transform?: Partial<LayerTransform>;
}

export interface CompositionPreset {
  id: string;
  name: string;
  note: string;
  swatch: [string, string];
  /** Visualizer settings; every visualizer layer of the project receives them. */
  visualizer: Partial<VisualizerConfig>;
  vfx: CompositionVfxSpec[];
}

/**
 * Six compositions. Each one leads with a different effect and names the
 * visualizer design it was tuned with, so the grid in the modal reads as
 * "these six effects, in the look they belong to".
 */
export const COMPOSITION_PRESETS: CompositionPreset[] = [
  {
    id: 'neon-pulse',
    name: 'NEON PULSE',
    note: '비트마다 퍼지는 충격파 · FFT 반응 색 · 타원 링',
    swatch: ['#ff8fb0', '#8f7bff'],
    visualizer: {
      preset: 'linear',
      geometry: 'elliptical',
      renderStyle: 'rounded-bar',
      motionStyle: 'powerful',
      palette: 'inferno',
      radius: 0.6,
      barCount: 144,
      barWidth: 0.42,
      barSpacing: 0.3,
      cornerRadius: 1,
      lineThickness: 0.4,
      direction: 'outward',
      intensity: 1.15,
      speed: 1,
      glow: 0.35,
      trail: 0.06,
      layerCount: 1,
      smoothness: 0.2,
      colorMode: 'gradient',
      gradientStops: ['#ffcf6b', '#ff5f7e', '#8f7bff'],
      colorRender: 'energy-chromatic',
      colorSaturation: 0.92,
      colorSpread: 0.9,
      colorSpeed: 0.2,
      colorAudioReactivity: 1,
      colorDirection: 'forward',
      glowIntensity: 1.15,
      shader: undefined,
    },
    vfx: [
      { kind: 'shockwave', z: 21, data: { intensity: 1.05, density: 0.55, speed: 0.85, color: '#ff9ec0', color2: '#ffffff' } },
      { kind: 'stardust', z: 20, data: { intensity: 0.7, density: 0.35, color: '#ffd9a8', color2: '#ffb0d0', scale: 0.9 } },
    ],
  },
  {
    id: 'prism-bloom',
    name: 'PRISM BLOOM',
    note: '프리즘 분산 팬 · 광학 플레어 · 풀 스펙트럼 링',
    swatch: ['#7bd8ff', '#e5b2ff'],
    visualizer: {
      preset: 'circular',
      geometry: 'circular',
      renderStyle: 'fine-bar',
      motionStyle: 'serene',
      palette: 'opal',
      radius: 0.78,
      barCount: 192,
      barWidth: 0.62,
      barSpacing: 0.2,
      lineThickness: 0.42,
      direction: 'outward',
      intensity: 1,
      speed: 0.6,
      glow: 0.22,
      trail: 0.04,
      layerCount: 1,
      smoothness: 0.24,
      colorMode: 'gradient',
      gradientStops: ['#4dffc8', '#8f7bff', '#ff7bd5'],
      colorRender: 'chromatic-spectrum',
      colorSaturation: 0.9,
      colorSpread: 1,
      colorSpeed: 0.35,
      colorAudioReactivity: 0.5,
      colorDirection: 'forward',
      glowIntensity: 1.1,
      shader: undefined,
    },
    vfx: [
      { kind: 'prism-light', z: 18, data: { intensity: 0.95, density: 0.55, direction: 16, color: '#ffffff', color2: '#7bd8ff' } },
      { kind: 'lens-flare', z: 22, data: { intensity: 0.75, scale: 0.85 }, transform: { x: 0.78, y: 0.22, w: 0.5, h: 0.5 } },
      { kind: 'stardust', z: 20, data: { intensity: 0.55, density: 0.3, color: '#eaf4ff', color2: '#bfe6ff' } },
    ],
  },
  {
    id: 'streak-halo',
    name: 'STREAK HALO',
    note: '흐르는 빛 궤적 · 부드러운 안개 · 이동하는 컬러 웨이브',
    swatch: ['#cfe4ff', '#ff9ad5'],
    visualizer: {
      preset: 'linear',
      geometry: 'ribbon',
      renderStyle: 'thin-wave',
      motionStyle: 'dreamy',
      palette: 'aurora',
      barCount: 200,
      intensity: 1,
      speed: 0.7,
      glow: 0.28,
      trail: 0.08,
      lineThickness: 0.32,
      smoothness: 0.7,
      direction: 'outward',
      layerCount: 3,
      colorMode: 'gradient',
      gradientStops: ['#4dffc8', '#8f7bff', '#ff7bd5'],
      colorRender: 'gradient-sweep',
      colorSaturation: 0.85,
      colorSpread: 1.2,
      colorSpeed: 0.5,
      colorAudioReactivity: 0.6,
      colorDirection: 'forward',
      glowIntensity: 1,
      shader: undefined,
    },
    vfx: [
      { kind: 'aurora-mist', z: 4, data: { intensity: 0.75, density: 0.5, color: '#7b5cff', color2: '#3fe6d0' } },
      { kind: 'light-streak', z: 20, data: { intensity: 1, density: 0.55, direction: 288, color: '#cfe4ff', color2: '#ff9ad5' } },
      { kind: 'lens-flare', z: 22, data: { intensity: 0.6, scale: 0.7 }, transform: { x: 0.22, y: 0.24, w: 0.5, h: 0.5 } },
    ],
  },
  {
    id: 'aurora-veil',
    name: 'AURORA VEIL',
    note: '경계 없는 빛안개 · 프리즘 잔광 · 홀로그램 아이리스',
    swatch: ['#8eece2', '#b58cff'],
    visualizer: {
      preset: 'circular',
      geometry: 'circular',
      renderStyle: 'spike',
      motionStyle: 'dramatic',
      palette: 'champagne',
      radius: 0.7,
      barCount: 208,
      barWidth: 0.6,
      barSpacing: 0.18,
      lineThickness: 0.4,
      direction: 'both',
      intensity: 0.98,
      speed: 0.7,
      glow: 0.3,
      trail: 0.05,
      layerCount: 1,
      smoothness: 0.25,
      colorMode: 'gradient',
      gradientStops: ['#ffb8a2', '#e5b2ff', '#8eece2'],
      colorRender: 'iridescent',
      colorSaturation: 0.72,
      colorSpread: 1.1,
      colorSpeed: 0.3,
      colorAudioReactivity: 0.35,
      glowIntensity: 1.05,
      shader: undefined,
    },
    vfx: [
      { kind: 'aurora-mist', z: 4, data: { intensity: 1.05, density: 0.8, speed: 0.3, color: '#7b5cff', color2: '#3fe6d0' } },
      { kind: 'prism-light', z: 18, data: { intensity: 0.62, density: 0.45, direction: 196, color: '#d7f6ff', color2: '#b58cff' } },
      { kind: 'light-streak', z: 20, data: { intensity: 0.5, density: 0.3, direction: 300, color: '#bfe6ff', color2: '#e5b2ff' } },
    ],
  },
  {
    id: 'dust-drift',
    name: 'DUST DRIFT',
    note: '부유하는 입자 · 가느다란 빛 궤적 · 스펙트럼 리본',
    swatch: ['#ffe9c4', '#9fcbff'],
    visualizer: {
      preset: 'linear',
      geometry: 'ribbon',
      renderStyle: 'thin-wave',
      motionStyle: 'dreamy',
      palette: 'silk',
      barCount: 176,
      intensity: 0.95,
      speed: 0.6,
      glow: 0.24,
      trail: 0.1,
      lineThickness: 0.28,
      smoothness: 0.62,
      layerCount: 2,
      colorMode: 'gradient',
      gradientStops: ['#ffe9c4', '#9fcbff'],
      colorRender: 'chromatic-spectrum',
      colorSaturation: 0.8,
      colorSpread: 0.85,
      colorSpeed: 0.3,
      colorAudioReactivity: 0.45,
      colorDirection: 'pingpong',
      glowIntensity: 1,
      shader: undefined,
    },
    vfx: [
      { kind: 'aurora-mist', z: 4, data: { intensity: 0.6, density: 0.45, color: '#3d4b7a', color2: '#8fb8ff' } },
      { kind: 'light-streak', z: 20, data: { intensity: 0.45, density: 0.28, direction: 260, color: '#ffe9c4', color2: '#9fcbff' } },
      { kind: 'stardust', z: 22, data: { intensity: 1, density: 0.7, speed: 0.5, direction: 250, color: '#ffe9c4', color2: '#9fcbff' } },
    ],
  },
  {
    id: 'total-spectrum',
    name: 'TOTAL SPECTRUM',
    note: 'Phase 1 + Phase 2 6종 전부 · 홀로그램 링 · 최대 밀도',
    swatch: ['#ff7bd5', '#4dffc8'],
    visualizer: {
      preset: 'circular',
      geometry: 'circular',
      renderStyle: 'fine-bar',
      motionStyle: 'serene',
      palette: 'prism',
      radius: 0.72,
      barCount: 208,
      barWidth: 0.56,
      barSpacing: 0.2,
      lineThickness: 0.4,
      direction: 'outward',
      intensity: 1,
      speed: 0.65,
      glow: 0.26,
      trail: 0.05,
      layerCount: 1,
      smoothness: 0.3,
      colorMode: 'gradient',
      gradientStops: ['#4dffc8', '#8f7bff', '#ff7bd5'],
      colorRender: 'iridescent',
      colorSaturation: 0.78,
      colorSpread: 1.15,
      colorSpeed: 0.32,
      colorAudioReactivity: 0.4,
      glowIntensity: 1.05,
      shader: undefined,
    },
    vfx: [
      { kind: 'prism-light', z: 18, data: { intensity: 0.7, density: 0.5, direction: 20, color: '#ffffff', color2: '#7bd8ff' } },
      { kind: 'aurora-mist', z: 4, data: { intensity: 0.85, density: 0.6, color: '#7b5cff', color2: '#3fe6d0' } },
      { kind: 'shockwave', z: 19, data: { intensity: 0.8, density: 0.4, speed: 0.9, color: '#8fb4ff', color2: '#ffffff' } },
      { kind: 'light-streak', z: 20, data: { intensity: 0.7, density: 0.4, direction: 300, color: '#cfe4ff', color2: '#ff9ad5' } },
      { kind: 'stardust', z: 21, data: { intensity: 0.75, density: 0.45, color: '#ffe9c4', color2: '#9fcbff' } },
      { kind: 'lens-flare', z: 22, data: { intensity: 0.7, scale: 0.75 }, transform: { x: 0.76, y: 0.24, w: 0.44, h: 0.44 } },
    ],
  },
];

export function compositionPresetById(id: string): CompositionPreset | null {
  return COMPOSITION_PRESETS.find((preset) => preset.id === id) ?? null;
}

/** The effect kinds a composition draws, in its own order. */
export function compositionKinds(preset: CompositionPreset): VfxKind[] {
  return preset.vfx.map((spec) => spec.kind);
}

/**
 * Applies a composition to a project.
 *
 * - every visualizer layer takes the preset's visualizer settings; the layer's
 *   own bar count / placement is left alone when the preset does not name it,
 *   so a layout the person arranged is not thrown away;
 * - the VFX stack is replaced by the preset's, with the default composite order
 *   of each kind (ambient under the visualizer, foreground above it);
 * - nothing else — tracks, background, title, lyrics, effects — is touched.
 */
export function applyCompositionToProject(project: ProjectState, preset: CompositionPreset): ProjectState {
  const comp = compOf(project.aspect);
  const kept: Layer[] = [];
  for (const layer of project.layers) {
    if (layer.type === 'vfx') continue;
    if (layer.type === 'visualizer') {
      kept.push({ ...layer, data: { ...layer.data, ...preset.visualizer } });
      continue;
    }
    kept.push(layer);
  }
  const added = preset.vfx.map((spec) =>
    createVfxLayer(spec.kind, comp, kept, {
      id: `layer-vfx-${spec.kind}`,
      name: `${preset.name} · ${spec.kind.replace('-', ' ')}`,
      ...(spec.z === undefined ? {} : { z: spec.z }),
      ...(spec.blend === undefined ? {} : { blend: spec.blend }),
      ...(spec.transform === undefined ? {} : { transform: { ...createVfxLayer(spec.kind, comp).transform, ...spec.transform } }),
      data: makeVfxData(spec.kind, spec.data ?? {}),
    }),
  );
  return { ...project, layers: [...kept, ...added] };
}

/**
 * The composition a project currently shows, by comparing the effect stack and
 * the visualizer's colour rendering — the project file has no "applied preset"
 * field, so this is derived rather than stored, and it stays right after undo,
 * redo, reload and a hand edit of any control.
 */
export function activeCompositionId(project: ProjectState): string | null {
  const kinds = project.layers
    .filter((layer): layer is Extract<Layer, { type: 'vfx' }> => layer.type === 'vfx')
    .map((layer) => layer.data.kind);
  const visualizer = project.layers.find((layer): layer is Extract<Layer, { type: 'visualizer' }> => layer.type === 'visualizer');
  if (!visualizer) return null;
  const match = COMPOSITION_PRESETS.find((preset) => {
    const want = [...compositionKinds(preset).slice().sort()].join('|');
    const have = [...kinds.slice().sort()].join('|');
    if (want !== have) return false;
    if (preset.visualizer.colorRender && visualizer.data.colorRender !== preset.visualizer.colorRender) return false;
    if (preset.visualizer.geometry && visualizer.data.geometry !== preset.visualizer.geometry) return false;
    return true;
  });
  return match?.id ?? null;
}
