/**
 * Template system (B-06).
 *
 * Eight built-in moods, each a complete, deterministic scene recipe: gradient,
 * visualizer styling, typography, lyrics styling and the effects stack (with
 * its own seed). Applying one is a single ProjectState replacement, so undo
 * brings the previous look back in one step.
 *
 * Custom templates snapshot the user's current layers + effects and can be
 * stored in localStorage or moved as JSON.
 */

import { createDefaultLayers, compOf, defaultEffects, DEFAULT_LYRICS, DEFAULT_TEXT, DEFAULT_VISUALIZER } from './defaults';
import { newKeyframeId } from './animation';
import type {
  AspectId,
  EffectGroupId,
  EffectsConfig,
  GradientSpec,
  Layer,
  LayerAnimation,
  LayerTransform,
  LyricsData,
  TextData,
  VisualizerConfig,
} from './types';

export type TemplateLayout = 'centered' | 'minimal' | 'fullbleed' | 'lyrics-focus' | 'vinyl' | 'orb';

export interface SceneTemplate {
  id: string;
  name: string;
  note: string;
  swatches: [string, string, string];
  seed: number;
  background: { gradient: GradientSpec; dim: number; blur: number };
  effects: Partial<EffectsConfig> & { enabled?: EffectGroupId[] };
  visualizer: Partial<VisualizerConfig>;
  text: Partial<TextData>;
  lyrics: Partial<LyricsData>;
  layout: TemplateLayout;
  intro: 'fade' | 'rise' | 'none';
}

const baseEffects = () => defaultEffects();

function effectsFor(template: SceneTemplate): EffectsConfig {
  const effects = baseEffects();
  effects.seed = template.seed;
  const enabled = new Set(template.effects.enabled ?? []);
  effects.rain = { ...effects.rain, ...(template.effects.rain ?? {}) };
  effects.snow = { ...effects.snow, ...(template.effects.snow ?? {}) };
  effects.particles = { ...effects.particles, ...(template.effects.particles ?? {}) };
  effects.grain = { ...effects.grain, ...(template.effects.grain ?? {}) };
  effects.glow = { ...effects.glow, ...(template.effects.glow ?? {}) };
  effects.vignette = { ...effects.vignette, ...(template.effects.vignette ?? {}) };
  effects.kenBurns = { ...effects.kenBurns, ...(template.effects.kenBurns ?? {}) };
  effects.reactiveZoom = { ...effects.reactiveZoom, ...(template.effects.reactiveZoom ?? {}) };
  for (const key of enabled) effects[key].enabled = true;
  return effects;
}

export const TEMPLATES: SceneTemplate[] = [
  {
    id: 'nott',
    name: 'NÓTT',
    note: '다크 미니멀 · 모노톤 · 얇은 스펙트럼',
    swatches: ['#0b0d12', '#434955', '#f2f3f7'],
    seed: 101,
    layout: 'centered',
    intro: 'fade',
    background: { gradient: { from: '#171c26', to: '#030406', angle: 165 }, dim: 0.3, blur: 0 },
    effects: { enabled: ['grain', 'vignette'], grain: { enabled: true, amount: 0.12 }, vignette: { enabled: true, amount: 0.45, color: 'rgba(0,0,0,0.92)' } },
    visualizer: {
      // V2: a quiet single-line spectrum, still monochrome and thin.
      preset: 'linear',
      geometry: 'linear',
      renderStyle: 'line',
      motionStyle: 'serene',
      palette: 'ocean',
      colorMode: 'gradient',
      gradientStops: ['#f2f3f7', '#9aa0ad', '#434955'],
      color1: '#e7e9ef',
      color2: '#9aa0ad',
      glow: 0.08,
      barWidth: 0.3,
      barSpacing: 0.66,
      barCount: 96,
      lineThickness: 0.28,
      intensity: 0.9,
      speed: 0.7,
      trail: 0.3,
      layerCount: 2,
      sensitivity: 1.05,
    },
    text: { size: 54, weight: 500, letterSpacing: 4.2, uppercase: true, color: '#f3f4f8', shadow: false },
    lyrics: { size: 27, weight: 400, color: '#6d727d', activeColor: '#f2f3f7', contextLines: 1 },
  },
  {
    id: 'regn',
    name: 'REGN',
    note: '비 오는 날 · 감성 글로우 · 미러 스펙트럼',
    swatches: ['#101a2c', '#4f7fc4', '#b9d4ff'],
    seed: 202,
    layout: 'centered',
    intro: 'rise',
    background: { gradient: { from: '#16243c', to: '#04070d', angle: 150 }, dim: 0.22, blur: 0 },
    effects: {
      enabled: ['rain', 'glow', 'vignette', 'grain'],
      rain: { enabled: true, density: 300, angle: 13, speed: 900, opacity: 0.72, color: '#c9ddff' },
      glow: { enabled: true, color: '#5f9dff', amount: 0.4 },
      vignette: { enabled: true, amount: 0.42, color: 'rgba(0,6,18,0.9)' },
      grain: { enabled: true, amount: 0.08 },
    },
    visualizer: {
      // V2: rain-soft mirrored bars, glowing blue.
      preset: 'mirrored',
      geometry: 'mirror',
      renderStyle: 'rounded-bar',
      motionStyle: 'dreamy',
      palette: 'ocean',
      colorMode: 'gradient',
      gradientStops: ['#d7e7ff', '#6ea8ff', '#2f5aa8'],
      color1: '#6ea8ff',
      color2: '#d7e7ff',
      glow: 0.5,
      glowColor: '#6ea8ff',
      barWidth: 0.52,
      barSpacing: 0.3,
      barCount: 64,
      cornerRadius: 0.7,
      direction: 'both',
      intensity: 1,
      speed: 0.85,
      trail: 0.45,
      layerCount: 2,
      gradientAngle: 90,
    },
    text: { size: 58, weight: 300, letterSpacing: 1.8, color: '#eaf2ff' },
    lyrics: { size: 30, color: '#8fa6c9', activeColor: '#eaf2ff', crossfade: 0.5 },
  },
  {
    id: 'draumar',
    name: 'DRAUMR',
    note: '몽환적 파티클 · 블러 · 웨이브',
    swatches: ['#241a3a', '#8f6fd6', '#7de0d0'],
    seed: 303,
    layout: 'vinyl',
    intro: 'fade',
    background: { gradient: { from: '#2b1f4a', to: '#08050f', angle: 135 }, dim: 0.26, blur: 3 },
    effects: {
      enabled: ['particles', 'glow', 'vignette'],
      particles: { enabled: true, count: 220, size: 2.4, speed: 0.7, color: '#d9c8ff', reactive: 0.85 },
      glow: { enabled: true, color: '#8a63ff', amount: 0.35 },
      vignette: { enabled: true, amount: 0.36, color: 'rgba(4,0,12,0.85)' },
    },
    visualizer: {
      // V2: a liquid form breathing with the track.
      preset: 'waveform',
      geometry: 'liquid',
      renderStyle: 'filled-wave',
      motionStyle: 'dreamy',
      palette: 'cosmic',
      colorMode: 'gradient',
      gradientStops: ['#d9c8ff', '#b79dff', '#7de0d0'],
      color1: '#b79dff',
      color2: '#7de0d0',
      glow: 0.75,
      glowColor: '#b79dff',
      barCount: 96,
      intensity: 1,
      speed: 0.7,
      trail: 0.5,
      layerCount: 3,
      lineThickness: 0.4,
      sensitivity: 1.3,
    },
    text: { size: 56, weight: 400, letterSpacing: 0.6, color: '#f0eaff' },
    lyrics: { size: 30, color: '#9b8fc4', activeColor: '#ffffff', crossfade: 0.65, contextLines: 1 },
  },
  {
    id: 'aurora',
    name: 'AURORA',
    note: '오로라 그라디언트 · 원형 스펙트럼',
    swatches: ['#0d2b2a', '#3fe6b0', '#a06bff'],
    seed: 404,
    layout: 'orb',
    intro: 'rise',
    background: { gradient: { from: '#0b2f2c', to: '#1b1038', angle: 118 }, dim: 0.16, blur: 0 },
    effects: {
      enabled: ['particles', 'glow', 'vignette'],
      particles: { enabled: true, count: 110, size: 1.9, speed: 0.55, color: '#8bffd9', reactive: 0.8 },
      glow: { enabled: true, color: '#3fe6b0', amount: 0.42 },
      vignette: { enabled: true, amount: 0.3, color: 'rgba(2,10,9,0.8)' },
    },
    visualizer: {
      // V2: the ring the AURORA layout was built around.
      preset: 'orbit',
      geometry: 'circular',
      renderStyle: 'line',
      motionStyle: 'serene',
      palette: 'aurora',
      colorMode: 'cycle',
      cycleSpeed: 0.14,
      color1: '#5bffcf',
      color2: '#a06bff',
      glow: 0.85,
      glowColor: '#5bffcf',
      barWidth: 0.55,
      barCount: 96,
      radius: 0.5,
      lineThickness: 0.34,
      direction: 'outward',
      intensity: 1,
      speed: 0.75,
      trail: 0.4,
      layerCount: 2,
      gradientAngle: 40,
    },
    text: { size: 54, weight: 600, letterSpacing: 2.2, color: '#f2fffb' },
    lyrics: { size: 29, color: '#93d8c7', activeColor: '#ffffff' },
  },
  {
    id: 'neon',
    name: 'NEON',
    note: '사이버 네온 · 미러 스펙트럼 · 강한 글로우',
    swatches: ['#06060b', '#ff2fb3', '#22e6ff'],
    seed: 505,
    layout: 'centered',
    intro: 'fade',
    background: { gradient: { from: '#12001c', to: '#04040a', angle: 100 }, dim: 0.18, blur: 0 },
    effects: {
      enabled: ['glow', 'grain', 'vignette'],
      glow: { enabled: true, color: '#ff2fb3', amount: 0.3 },
      grain: { enabled: true, amount: 0.1 },
      vignette: { enabled: true, amount: 0.34, color: 'rgba(0,0,0,0.9)' },
    },
    visualizer: {
      // V2: hard neon bars, magenta to cyan.
      preset: 'mirrored',
      geometry: 'mirror',
      renderStyle: 'bar',
      motionStyle: 'groovy',
      palette: 'cosmic',
      colorMode: 'gradient',
      gradientStops: ['#ff2fb3', '#b04dff', '#22e6ff'],
      color1: '#ff2fb3',
      color2: '#22e6ff',
      glow: 0.95,
      glowColor: '#ff2fb3',
      barWidth: 0.46,
      barSpacing: 0.18,
      barCount: 72,
      direction: 'both',
      intensity: 1.05,
      speed: 1.05,
      trail: 0.3,
      layerCount: 2,
      gradientAngle: 0,
    },
    text: { size: 50, weight: 700, letterSpacing: 5, uppercase: true, color: '#ffffff', shadow: true },
    lyrics: { size: 29, color: '#8f6f9d', activeColor: '#22e6ff' },
  },
  {
    id: 'kyrr',
    name: 'KYRR',
    note: '정적 · LRC 가사 중심 · 타이포그래피',
    swatches: ['#e6e1d7', '#b8b1a4', '#1b1a18'],
    seed: 606,
    layout: 'lyrics-focus',
    intro: 'fade',
    background: { gradient: { from: '#efebe3', to: '#c9c2b5', angle: 160 }, dim: 0, blur: 0 },
    effects: { enabled: ['grain'], grain: { enabled: true, amount: 0.06 } },
    visualizer: {
      // V2: the quietest line the engine can draw — KYRR stays about the words.
      preset: 'progress',
      geometry: 'linear',
      renderStyle: 'line',
      motionStyle: 'serene',
      palette: 'sunset',
      colorMode: 'solid',
      color1: '#2a2723',
      color2: '#2a2723',
      glow: 0,
      barWidth: 0.4,
      barCount: 128,
      lineThickness: 0.22,
      intensity: 0.55,
      speed: 0.4,
      trail: 0.15,
      layerCount: 1,
    },
    text: { size: 26, weight: 500, letterSpacing: 6, uppercase: true, color: '#3c3831', shadow: false },
    lyrics: {
      size: 52,
      weight: 500,
      color: '#a39c90',
      activeColor: '#151412',
      contextLines: 2,
      shadow: false,
      transition: 'fade',
      crossfade: 0.4,
    },
  },
  {
    id: 'moda',
    name: 'MÓÐA',
    note: '안개 · 필름 그레인 · 빈티지 Ken Burns',
    swatches: ['#2a211b', '#8a6a4f', '#e2c9a8'],
    seed: 707,
    layout: 'minimal',
    intro: 'fade',
    background: { gradient: { from: '#3a2d24', to: '#0f0b08', angle: 140 }, dim: 0.2, blur: 0 },
    effects: {
      enabled: ['grain', 'vignette', 'kenBurns', 'glow'],
      grain: { enabled: true, amount: 0.34 },
      vignette: { enabled: true, amount: 0.52, color: 'rgba(12,6,2,0.92)' },
      kenBurns: { enabled: true, zoomFrom: 1.02, zoomTo: 1.14, panX: 0.05, panY: -0.02 },
      glow: { enabled: true, color: '#c9a27a', amount: 0.18 },
    },
    visualizer: {
      // V2: warm, slow silk.
      preset: 'linear',
      geometry: 'ribbon',
      renderStyle: 'filled-wave',
      motionStyle: 'serene',
      palette: 'sunset',
      colorMode: 'gradient',
      gradientStops: ['#f3e6d5', '#e2c9a8', '#8a6a4f'],
      color1: '#e2c9a8',
      color2: '#8a6a4f',
      glow: 0.1,
      barWidth: 0.4,
      barSpacing: 0.5,
      barCount: 128,
      intensity: 0.85,
      speed: 0.5,
      trail: 0.4,
      layerCount: 2,
    },
    text: { size: 44, weight: 400, letterSpacing: 3.4, uppercase: true, color: '#f3e6d5', shadow: false },
    lyrics: { size: 26, color: '#b3a08c', activeColor: '#fbf1e3', crossfade: 0.6 },
  },
  {
    id: 'stjarna',
    name: 'STJARNA',
    note: '밤하늘 · 별빛 스노우 · 글로우',
    swatches: ['#070b1f', '#4a5fae', '#cfe0ff'],
    seed: 808,
    layout: 'orb',
    intro: 'fade',
    background: { gradient: { from: '#0d1430', to: '#010205', angle: 175 }, dim: 0.14, blur: 0 },
    effects: {
      enabled: ['snow', 'particles', 'glow', 'vignette'],
      snow: { enabled: true, density: 110, speed: 0.55, size: 1.7, opacity: 0.85, color: '#eaf1ff', drift: 18 },
      particles: { enabled: true, count: 170, size: 1.4, speed: 0.4, color: '#cfe0ff', reactive: 0.95 },
      glow: { enabled: true, color: '#7f9dff', amount: 0.45 },
      vignette: { enabled: true, amount: 0.4, color: 'rgba(0,2,10,0.9)' },
    },
    visualizer: {
      // V2: stardust — dots on a ring, cycling through the night palette.
      preset: 'orbit',
      geometry: 'elliptical',
      renderStyle: 'dot',
      motionStyle: 'dreamy',
      palette: 'cosmic',
      colorMode: 'cycle',
      cycleSpeed: 0.1,
      color1: '#cfe0ff',
      color2: '#7f9dff',
      glow: 0.7,
      glowColor: '#cfe0ff',
      barWidth: 0.4,
      barCount: 96,
      radius: 0.52,
      direction: 'both',
      intensity: 0.95,
      speed: 0.6,
      trail: 0.5,
      layerCount: 3,
    },
    text: { size: 48, weight: 300, letterSpacing: 4.5, uppercase: true, color: '#f2f6ff' },
    lyrics: { size: 27, color: '#8b9cc9', activeColor: '#ffffff' },
  },
];

export function templateById(id: string): SceneTemplate | null {
  return TEMPLATES.find((template) => template.id === id) ?? null;
}

interface LayoutTarget {
  transform: Partial<LayerTransform>;
  z?: number;
  visible?: boolean;
  hidden?: boolean;
}

function layoutFor(layout: TemplateLayout, aspect: AspectId, comp: { width: number; height: number }): Partial<Record<Layer['type'], LayoutTarget>> {
  const portrait = aspect === '9:16';
  switch (layout) {
    case 'minimal':
      return {
        'background-image': { transform: { x: 0.5, y: 0.5, w: 1, h: 1 } },
        'album-artwork': { transform: { x: portrait ? 0.32 : 0.23, y: portrait ? 0.33 : 0.4, w: portrait ? 0.44 : 0.24, h: portrait ? (0.44 * comp.width) / comp.height : (0.24 * comp.width) / comp.height } },
        visualizer: { transform: { x: 0.5, y: portrait ? 0.88 : 0.9, w: 0.72, h: 0.045 } },
        text: { transform: { x: portrait ? 0.5 : 0.58, y: portrait ? 0.12 : 0.18, w: portrait ? 0.8 : 0.46, h: 0.12 } },
        lyrics: { transform: { x: 0.5, y: portrait ? 0.74 : 0.78, w: 0.72, h: 0.14 } },
      };
    case 'fullbleed':
      return {
        'background-image': { transform: { x: 0.5, y: 0.5, w: 1, h: 1 } },
        'album-artwork': { transform: { x: 0.5, y: 0.5, w: 1, h: 1 } },
        visualizer: { transform: { x: 0.5, y: portrait ? 0.86 : 0.88, w: 0.9, h: 0.12 } },
        text: { transform: { x: 0.5, y: portrait ? 0.84 : 0.8, w: 0.86, h: 0.09 } },
        lyrics: { transform: { x: 0.5, y: portrait ? 0.75 : 0.72, w: 0.82, h: 0.11 } },
      };
    case 'lyrics-focus':
      return {
        'background-image': { transform: { x: 0.5, y: 0.5, w: 1, h: 1 } },
        'album-artwork': { transform: { x: portrait ? 0.5 : 0.14, y: portrait ? 0.12 : 0.16, w: portrait ? 0.24 : 0.11, h: portrait ? (0.24 * comp.width) / comp.height : (0.11 * comp.width) / comp.height } },
        visualizer: { transform: { x: 0.5, y: portrait ? 0.94 : 0.95, w: 0.56, h: 0.03 } },
        text: { transform: { x: portrait ? 0.5 : 0.3, y: portrait ? 0.07 : 0.13, w: portrait ? 0.8 : 0.34, h: 0.06 } },
        lyrics: { transform: { x: 0.5, y: portrait ? 0.52 : 0.54, w: 0.84, h: portrait ? 0.4 : 0.46 } },
      };
    case 'vinyl':
      // The disc was larger than the title's band and the two overlapped
      // (D-03). A slightly smaller disc keeps the vinyl look and a clean top line.
      return {
        'background-image': { transform: { x: 0.5, y: 0.5, w: 1, h: 1 } },
        'album-artwork': { transform: { x: 0.5, y: portrait ? 0.42 : 0.46, w: portrait ? 0.68 : 0.32, h: portrait ? (0.68 * comp.width) / comp.height : (0.32 * comp.width) / comp.height } },
        visualizer: { transform: { x: 0.5, y: portrait ? 0.78 : 0.82, w: portrait ? 0.84 : 0.62, h: 0.1 } },
        text: { transform: { x: 0.5, y: portrait ? 0.08 : 0.09, w: 0.84, h: 0.09 } },
        lyrics: { transform: { x: 0.5, y: portrait ? 0.92 : 0.93, w: 0.82, h: 0.09 } },
      };
    case 'orb':
      // The ring reached the title band (D-03); it now sits inside the middle
      // 80% of the frame, with the cover centred in it.
      return {
        'background-image': { transform: { x: 0.5, y: 0.5, w: 1, h: 1 } },
        'album-artwork': { transform: { x: 0.5, y: portrait ? 0.4 : 0.4, w: portrait ? 0.5 : 0.24, h: portrait ? (0.5 * comp.width) / comp.height : (0.24 * comp.width) / comp.height } },
        visualizer: { transform: { x: 0.5, y: portrait ? 0.4 : 0.4, w: portrait ? 0.72 : 0.42, h: portrait ? (0.72 * comp.width) / comp.height : (0.42 * comp.width) / comp.height }, z: 5 },
        text: { transform: { x: 0.5, y: portrait ? 0.78 : 0.83, w: 0.84, h: 0.1 } },
        lyrics: { transform: { x: 0.5, y: portrait ? 0.9 : 0.93, w: 0.82, h: 0.09 } },
      };
    case 'centered':
    default:
      return {
        'background-image': { transform: { x: 0.5, y: 0.5, w: 1, h: 1 } },
        'album-artwork': { transform: { x: 0.5, y: portrait ? 0.44 : 0.43, w: portrait ? 0.72 : 0.3, h: portrait ? (0.72 * comp.width) / comp.height : (0.3 * comp.width) / comp.height } },
        // The bar band used to end where the lyric block starts, so the top
        // context line sat on the visualizer's tail (D-03). Lifted a little.
        visualizer: { transform: { x: 0.5, y: portrait ? 0.74 : 0.76, w: 0.84, h: portrait ? 0.16 : 0.16 } },
        text: { transform: { x: 0.5, y: portrait ? 0.08 : 0.09, w: 0.84, h: 0.1 } },
        lyrics: { transform: { x: 0.5, y: portrait ? 0.91 : 0.92, w: 0.82, h: 0.1 } },
      };
  }
}

/**
 * Moves authored `y` keyframes by a layout change.
 *
 * Applying a template moves the text layer; a keyframe animation holds absolute
 * positions, so without this the title stays where the previous template put it
 * (D-03: a DRAUMR title rendered at the NEON position).
 */
function rebaseY(animation: LayerAnimation | undefined, delta: number): LayerAnimation | undefined {
  if (!animation?.y || !animation.y.length || Math.abs(delta) < 1e-9) return animation;
  return { ...animation, y: animation.y.map((frame) => ({ ...frame, value: frame.value + delta })) };
}

/** Adds the template's intro without discarding animation the user authored. */
function mergeIntro(existing: LayerAnimation | undefined, intro: LayerAnimation | undefined): LayerAnimation | undefined {
  if (!intro) return existing;
  const next: LayerAnimation = { ...(existing ?? {}) };
  for (const key of Object.keys(intro) as Array<keyof LayerAnimation>) {
    const frames = intro[key];
    if (frames && frames.length && !(next[key]?.length)) next[key] = frames;
  }
  return next;
}

function introAnimation(template: SceneTemplate, baseY: number, time = 0.15): LayerAnimation | undefined {
  if (template.intro === 'none') return undefined;
  const opacity = [
    { id: newKeyframeId('in'), time, value: 0, easing: 'ease-in-out' as const },
    { id: newKeyframeId('in'), time: time + 1.1, value: 1, easing: 'ease-in-out' as const },
  ];
  if (template.intro === 'rise') {
    return {
      opacity,
      y: [
        { id: newKeyframeId('in'), time, value: baseY + 0.035, easing: 'ease-in-out' },
        { id: newKeyframeId('in'), time: time + 1.1, value: baseY, easing: 'ease-in-out' },
      ],
    };
  }
  return { opacity };
}

/** One-click template application: layers, effects and intro animation at once. */
export function applyTemplate(project: {
  aspect: AspectId;
  layers: Layer[];
  effects?: EffectsConfig;
}, template: SceneTemplate): { layers: Layer[]; effects: EffectsConfig; templateId: string } {
  const comp = compOf(project.aspect);
  const source = project.layers.length ? project.layers : createDefaultLayers(project.aspect);
  const targets = layoutFor(template.layout, project.aspect, comp);
  const portrait = project.aspect === '9:16';
  const layers = source.map((layer): Layer => {
    const target = targets[layer.type];
    const transform = target ? { ...layer.transform, ...target.transform } : layer.transform;
    let next: Layer = { ...layer, transform, z: target?.z ?? layer.z, animation: layer.animation };
    if (target?.visible !== undefined) next = { ...next, visible: target.visible };
    if (layer.type === 'background-image') {
      next = {
        ...layer,
        transform,
        data: {
          ...layer.data,
          kind: layer.data.imageUrl ? layer.data.kind : 'gradient',
          gradient: { ...template.background.gradient },
          dim: template.background.dim,
          blur: template.background.blur,
        },
      } as Layer;
    } else if (layer.type === 'background-video') {
      next = {
        ...next,
        data: {
          ...layer.data,
          // A video needs more dimming than a gradient to keep type readable.
          dim: Math.max(template.background.dim, 0.34),
          blur: template.background.blur,
        },
      } as Layer;
    } else if (layer.type === 'album-artwork') {
      next = {
        ...next,
        data: {
          ...layer.data,
          shadow: template.layout !== 'lyrics-focus',
          radius: template.layout === 'vinyl' ? 999 : template.layout === 'minimal' ? 8 : 18,
          frame: template.layout === 'vinyl' ? 'vinyl' : template.layout === 'fullbleed' ? 'none' : 'card',
        },
      } as Layer;
    } else if (layer.type === 'visualizer') {
      next = {
        ...next,
        data: { ...DEFAULT_VISUALIZER, ...template.visualizer },
        // The orb layout puts the ring behind the cover.
        z: targets.visualizer?.z ?? layer.z,
      } as Layer;
    } else if (layer.type === 'text') {
      next = {
        ...next,
        data: {
          ...DEFAULT_TEXT,
          ...template.text,
          size: Math.round((template.text.size ?? 54) * (portrait ? 1.15 : 1)),
        },
        animation: mergeIntro(rebaseY(layer.animation, transform.y - layer.transform.y), introAnimation(template, transform.y)),
      } as Layer;
    } else if (layer.type === 'lyrics') {
      next = {
        ...next,
        data: {
          ...DEFAULT_LYRICS,
          ...template.lyrics,
          size: Math.round((template.lyrics.size ?? 30) * (portrait ? 1.12 : 1)),
        },
      } as Layer;
    }
    return next;
  });
  return { layers, effects: effectsFor(template), templateId: template.id };
}

// ── user templates ─────────────────────────────────────────────────────────

export const CUSTOM_TEMPLATE_KEY = 'ljoma.templates.v1';

export interface CustomTemplate {
  schemaVersion: 1;
  id: string;
  name: string;
  createdAt: number;
  aspect: AspectId;
  layers: Layer[];
  effects: EffectsConfig;
}

export function customTemplateFromProject(
  name: string,
  project: { aspect: AspectId; layers: Layer[]; effects: EffectsConfig },
): CustomTemplate {
  return {
    schemaVersion: 1,
    id: `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim() || '내 템플릿',
    createdAt: Date.now(),
    aspect: project.aspect,
    layers: JSON.parse(JSON.stringify(project.layers)) as Layer[],
    effects: JSON.parse(JSON.stringify(project.effects)) as EffectsConfig,
  };
}

export function applyCustomTemplate(
  _project: { layers: Layer[]; effects: EffectsConfig },
  template: CustomTemplate,
): { layers: Layer[]; effects: EffectsConfig } {
  return {
    layers: JSON.parse(JSON.stringify(template.layers)) as Layer[],
    effects: JSON.parse(JSON.stringify(template.effects)) as EffectsConfig,
  };
}

export function loadCustomTemplates(storage: Storage | null = typeof localStorage === 'undefined' ? null : localStorage): CustomTemplate[] {
  if (!storage) return [];
  try {
    return normalizeCustomTemplates(JSON.parse(storage.getItem(CUSTOM_TEMPLATE_KEY) ?? '[]'));
  } catch {
    return [];
  }
}

export function saveCustomTemplates(templates: CustomTemplate[], storage: Storage | null = typeof localStorage === 'undefined' ? null : localStorage): boolean {
  if (!storage) return false;
  try {
    storage.setItem(CUSTOM_TEMPLATE_KEY, JSON.stringify(templates));
    return true;
  } catch {
    return false;
  }
}

export function exportCustomTemplates(templates: CustomTemplate[]): string {
  return JSON.stringify({ kind: 'ljoma.templates', schemaVersion: 1, templates }, null, 2);
}

export function importCustomTemplates(json: string): { templates: CustomTemplate[]; error?: string } {
  try {
    const parsed = JSON.parse(json) as unknown;
    const list = Array.isArray(parsed) ? parsed : (parsed as { templates?: unknown })?.templates;
    const templates = normalizeCustomTemplates(list);
    if (!templates.length) return { templates: [], error: '템플릿이 없습니다' };
    return { templates };
  } catch {
    return { templates: [], error: 'JSON을 읽지 못했습니다' };
  }
}

function normalizeCustomTemplates(value: unknown): CustomTemplate[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is CustomTemplate => {
      if (!item || typeof item !== 'object') return false;
      const template = item as CustomTemplate;
      return template.schemaVersion === 1 && typeof template.name === 'string' && Array.isArray(template.layers);
    })
    .map((template) => ({
      ...template,
      effects: { ...defaultEffects(), ...template.effects },
      layers: template.layers.filter((layer) => layer && typeof layer.type === 'string' && layer.transform),
    }));
}
