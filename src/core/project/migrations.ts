/**
 * Project schema versioning (B-07).
 *
 * A project file is a long-lived artefact: it is written today, opened after a
 * later release, and may be inspected by hand. Every schema change therefore
 * gets a numbered migration that upgrades older files in memory; unknown newer
 * files are refused instead of being half-read.
 *
 *   v1  Phase A: tracks + five layers (no effects, no animation).
 *   v2  Phase B: effect stack, keyframes, richer type/lyrics styling,
 *       background-video layer, template id.
 *   v3  RC2: background-video trim window and playback rate.
 *   v4  V3 Creative: VFX layers (Stardust / Lens Flare / Aurora Mist) and the
 *       colour rendering settings. Both are additive — a v3 file draws the same
 *       picture after the upgrade.
 */

import {
  DEFAULT_LYRICS,
  DEFAULT_TEXT,
  DEFAULT_VISUALIZER,
  defaultEffects,
} from '../scene/defaults';
import type { BackgroundData, EffectsConfig, Layer, MediaFit, VisualizerConfig } from '../scene/types';
import { MEDIA_FITS } from '../scene/types';
import { isSpectrumMap } from '../visualizer/v2/mapping';
import { isSupportedShader } from '../visualizer/v2/shader';
import { isColorRenderMode } from '../visualizer/v3/colorRender';
import { repairVfxData } from '../vfx/types';
import { COVER_BACKGROUND_MODES } from '../cover/types';
import {
  clampDirection,
  clampGeometry,
  clampMotion,
  clampPalette,
  clampRenderStyle,
  type VisualizerGeometryId,
} from '../visualizer/v2/types';

/**
 * V2.3 shader ids this build no longer ships (V2.4 / FIX-05).
 *
 * The WebGL2 engines behind them were removed with V2.4; a project that still
 * names one is opened on the supported renderer instead of being repaired back
 * into a dead engine.
 */
export const DEPRECATED_SHADER_IDS = ['opal-fluid', 'prism-caustics', 'eclipse-corona', 'monolith'] as const;

/**
 * The geometry that keeps a layer visible when its shader is gone.
 *
 * The geometry renderer is the fallback: it draws the layer's own geometry,
 * render style, palette and stops, so the layer keeps its colour and transform
 * instead of disappearing.
 */
export function fallbackGeometryForShader(shader: unknown): VisualizerGeometryId {
  switch (shader) {
    case 'ae-ring':
      return 'circular';
    case 'ae-eclipse':
    case 'eclipse-corona':
      return 'elliptical';
    case 'ae-wave':
      return 'ribbon';
    case 'opal-fluid':
    case 'prism-caustics':
      return 'arc';
    default:
      return 'mirror';
  }
}

export const CURRENT_SCHEMA_VERSION = 4;

export const SCHEMA_CHANGELOG: Array<{ version: number; note: string }> = [
  { version: 1, note: 'Phase A foundation: playlist tracks + five scene layers' },
  { version: 2, note: 'Phase B Creative Studio: effects stack, keyframes, background video, richer type' },
  { version: 3, note: 'RC2: background video trim window, playback rate and crop fit' },
];

export interface MigrationReport {
  /** Version found in the file (0 = legacy file without a version). */
  from: number;
  /** Version the data was upgraded to. */
  to: number;
  /** Applied step labels, in order. */
  steps: string[];
  /** The file was written by a newer build than this one. */
  future: boolean;
}

type Dict = Record<string, unknown>;

const isDict = (value: unknown): value is Dict => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** Deep-merges a stored effect stack over the current defaults. */
export function repairEffects(raw: unknown): EffectsConfig {
  const base = defaultEffects();
  if (!isDict(raw)) return base;
  const out = { ...base } as unknown as Dict;
  for (const key of Object.keys(base) as Array<keyof EffectsConfig>) {
    const group = base[key];
    if (typeof group === 'object' && group !== null) {
      const stored = raw[key as string];
      out[key as string] = { ...(group as object), ...(isDict(stored) ? stored : {}) };
    } else if (typeof raw[key as string] === typeof group) {
      out[key as string] = raw[key as string];
    }
  }
  return out as unknown as EffectsConfig;
}

const clampNumber = (value: unknown, min: number, max: number, fallback: number): number => {
  const number = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.min(max, Math.max(min, number));
};

/**
 * Visualizer data with defaults filled in and the V2 fields clamped.
 *
 * V2 added only optional keys, so a project file written before it (or by a
 * build without it) keeps rendering exactly as before: `geometry` is the switch.
 * When it is present, every other V2 value is brought into range so a hand-edited
 * or half-written file cannot make the renderer throw.
 */
export function repairVisualizer(raw: unknown): VisualizerConfig {
  const data = { ...DEFAULT_VISUALIZER, ...(isDict(raw) ? raw : {}) } as VisualizerConfig;
  // FIX-05 — only a shader this build renders survives. A deprecated or unknown
  // id is dropped (never restored to its old engine), and when the layer has no
  // geometry either, the shader's own shape becomes the fallback so the
  // visualizer keeps drawing instead of vanishing.
  const shader = isSupportedShader(data.shader) ? data.shader : undefined;
  const storedGeometry = clampGeometry(data.geometry);
  const geometry = storedGeometry ?? (data.shader ? fallbackGeometryForShader(data.shader) : null);
  if (!geometry) {
    const {
      geometry: _geometry,
      renderStyle: _renderStyle,
      spectrumMap: _spectrumMap,
      shader: _shader,
      ...rest
    } = data;
    return rest as VisualizerConfig;
  }
  const hex = (value: unknown, fallback: string) => (typeof value === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value) ? value : fallback);
  const stops = Array.isArray(data.gradientStops)
    ? data.gradientStops.filter((stop): stop is string => typeof stop === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(stop)).slice(0, 4)
    : [];
  return {
    ...data,
    shader,
    colorMode: data.colorMode === 'cycle' ? 'cycle' : data.colorMode === 'solid' ? 'solid' : 'gradient',
    color1: hex(data.color1, DEFAULT_VISUALIZER.color1),
    color2: hex(data.color2, DEFAULT_VISUALIZER.color2),
    geometry,
    renderStyle: clampRenderStyle(geometry, data.renderStyle),
    motionStyle: clampMotion(data.motionStyle),
    palette: clampPalette(data.palette),
    direction: clampDirection(data.direction),
    intensity: clampNumber(data.intensity, 0, 3, 1),
    speed: clampNumber(data.speed, 0.05, 4, 1),
    trail: clampNumber(data.trail, 0, 1, 0.35),
    cycleSpeed: clampNumber(data.cycleSpeed, 0, 2, 0.2),
    cornerRadius: clampNumber(data.cornerRadius, 0, 1, 0.5),
    lineThickness: clampNumber(data.lineThickness, 0.02, 1, 0.35),
    layerCount: Math.round(clampNumber(data.layerCount, 1, 4, 2)),
    smoothness: clampNumber(data.smoothness, 0, 1, 0.45),
    // Absent stays absent: the layout then follows the geometry (WO-06).
    spectrumMap: isSpectrumMap(data.spectrumMap) ? data.spectrumMap : undefined,
    gradientStops: stops.length >= 2 ? stops : undefined,
    // V2.4.1 (FIX-03) — an old project carries no core colour and must keep
    // drawing its white centre line; only a real value is kept.
    coreColorMode: data.coreColorMode === 'palette' ? 'palette' : undefined,
    // V3 colour rendering — every field stays absent unless the project carries
    // it, so a pre-V3 file keeps the exact paint it had.
    ...repairColorRender(data),
  };
}

/** The V3 colour fields, clamped, keeping "absent means absent". */
function repairColorRender(data: VisualizerConfig): Partial<VisualizerConfig> {
  const out: Partial<VisualizerConfig> = {};
  if (isColorRenderMode(data.colorRender)) out.colorRender = data.colorRender;
  if (data.colorSaturation !== undefined) out.colorSaturation = clampNumber(data.colorSaturation, 0, 1, 0.82);
  if (data.colorSpread !== undefined) out.colorSpread = clampNumber(data.colorSpread, 0, 2, 0.9);
  if (data.colorSpeed !== undefined) out.colorSpeed = clampNumber(data.colorSpeed, 0, 2, 0.4);
  if (data.colorAudioReactivity !== undefined) {
    out.colorAudioReactivity = clampNumber(data.colorAudioReactivity, 0, 1, 0.55);
  }
  if (data.colorDirection === 'reverse' || data.colorDirection === 'pingpong' || data.colorDirection === 'forward') {
    out.colorDirection = data.colorDirection;
  }
  if (typeof data.coreColor === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(data.coreColor)) {
    out.coreColor = data.coreColor;
  }
  if (data.glowIntensity !== undefined) out.glowIntensity = clampNumber(data.glowIntensity, 0, 2, 1);
  return out;
}

/**
 * Background picture data with the pan/zoom/brightness controls clamped.
 *
 * The three controls were added after the first release, so a project written
 * before them carries no value; the defaults (no pan, no zoom, brightness 1)
 * leave that picture exactly where it was.
 */
export function repairBackgroundImage(raw: unknown): BackgroundData {
  const data = isDict(raw) ? raw : {};
  const gradient = isDict(data.gradient) ? data.gradient : {};
  const hex = (value: unknown, fallback: string) => (typeof value === 'string' && value.trim() ? value : fallback);
  return {
    kind: data.kind === 'image' ? 'image' : 'gradient',
    gradient: {
      from: hex(gradient.from, '#151a3a'),
      to: hex(gradient.to, '#05060d'),
      angle: clampNumber(gradient.angle, -360, 360, 140),
    },
    imageUrl: typeof data.imageUrl === 'string' && data.imageUrl ? data.imageUrl : null,
    fit: MEDIA_FITS.includes(data.fit as MediaFit) ? (data.fit as MediaFit) : 'cover',
    blur: clampNumber(data.blur, 0, 80, 0),
    dim: clampNumber(data.dim, 0, 1, 0),
    brightness: clampNumber(data.brightness, 0.1, 3, 1),
    offsetX: clampNumber(data.offsetX, -1, 1, 0),
    offsetY: clampNumber(data.offsetY, -1, 1, 0),
    zoom: clampNumber(data.zoom, 0.1, 8, 1),
    ...repairCoverBackdrop(data),
  };
}

/**
 * Cover Layout fields on a backdrop layer. They are optional everywhere, so a
 * project written before the module opens with none of them and draws exactly
 * as it did; a project written after keeps them through save/open.
 */
function repairCoverBackdrop(data: Record<string, unknown>): Partial<BackgroundData> {
  const mode = typeof data.coverMode === 'string' ? data.coverMode : undefined;
  const coverMode = mode && COVER_BACKGROUND_MODES.some((entry) => entry.id === mode) ? (mode as BackgroundData['coverMode']) : undefined;
  return {
    ...(coverMode ? { coverMode } : {}),
    tint: typeof data.tint === 'string' && data.tint ? data.tint : undefined,
    tintOpacity: clampNumber(data.tintOpacity, 0, 1, 0),
    vignette: clampNumber(data.vignette, 0, 1, 0),
    scrim: clampNumber(data.scrim, 0, 1, 0),
    readability: Boolean(data.readability),
    coverSource: data.coverSource === 'artwork' ? 'artwork' : 'own',
  };
}

/** Fills every layer's type-specific data with current defaults. */
export function repairLayer(raw: unknown): Layer | null {
  if (!isDict(raw) || typeof raw.id !== 'string' || typeof raw.type !== 'string') return null;
  const layer = raw as unknown as Layer;
  if (!layer.transform) return null;
  const animation = isDict(raw.animation) ? (raw.animation as Layer['animation']) : {};
  const base = { ...layer, animation };
  if (layer.type === 'visualizer') {
    // Without a geometry the V2 keys are dropped, so the layer is drawn by the
    // legacy engine exactly as it was before V2 existed.
    return { ...base, data: repairVisualizer(layer.data) } as Layer;
  }
  if (layer.type === 'text') {
    return { ...base, data: { ...DEFAULT_TEXT, ...(isDict(layer.data) ? layer.data : {}) } } as Layer;
  }
  if (layer.type === 'lyrics') {
    return { ...base, data: { ...DEFAULT_LYRICS, ...(isDict(layer.data) ? layer.data : {}) } } as Layer;
  }
  if (layer.type === 'background-image') {
    return { ...base, data: repairBackgroundImage(layer.data) } as Layer;
  }
  if (layer.type === 'background-video') {
    const data: Record<string, unknown> = {
      videoUrl: null,
      fileName: null,
      fit: 'cover',
      blur: 0,
      dim: 0.25,
      muted: true,
      loop: true,
      syncOffset: 0,
      trimStart: 0,
      trimEnd: 0,
      playbackRate: 1,
      brightness: 1,
      offsetX: 0,
      offsetY: 0,
      zoom: 1,
      ...(isDict(layer.data) ? layer.data : {}),
    };
    return {
      ...base,
      data: {
        ...data,
        fit: MEDIA_FITS.includes(data.fit as MediaFit) ? data.fit : 'cover',
        blur: clampNumber(data.blur, 0, 80, 0),
        dim: clampNumber(data.dim, 0, 1, 0.25),
        trimStart: clampNumber(data.trimStart, 0, 24 * 3600, 0),
        trimEnd: clampNumber(data.trimEnd, 0, 24 * 3600, 0),
        syncOffset: clampNumber(data.syncOffset, -3600, 3600, 0),
        playbackRate: clampNumber(data.playbackRate, 0.1, 8, 1),
        brightness: clampNumber(data.brightness, 0.1, 3, 1),
        offsetX: clampNumber(data.offsetX, -1, 1, 0),
        offsetY: clampNumber(data.offsetY, -1, 1, 0),
        zoom: clampNumber(data.zoom, 0.1, 8, 1),
        ...repairCoverBackdrop(data),
      },
    } as Layer;
  }
  if (layer.type === 'vfx') {
    // V3 VFX layer — the kind and every control are clamped; a file that only
    // carries a kind (or nothing) opens with that effect's defaults.
    return { ...base, data: repairVfxData(layer.data) } as Layer;
  }
  return base;
}

/** Upgrades raw project JSON to the current schema (never mutates the input). */
export function migrateProject(raw: unknown): { project: Dict | null; report: MigrationReport } {
  if (!isDict(raw)) return { project: null, report: { from: 0, to: 0, steps: [], future: false } };
  const found = typeof raw.schemaVersion === 'number' && Number.isFinite(raw.schemaVersion) ? raw.schemaVersion : 0;
  const report: MigrationReport = { from: found, to: found, steps: [], future: false };
  if (found > CURRENT_SCHEMA_VERSION) {
    report.future = true;
    return { project: null, report };
  }
  let project: Dict = { ...raw };
  if (found < 1) {
    project = { ...project, schemaVersion: 1 };
    report.steps.push('v0 → v1: legacy project (tracks + layers) marked as schema 1');
  }
  if (report.steps.length || found < 1) report.to = 1;
  if ((project.schemaVersion as number) < 2) {
    const layers = Array.isArray(project.layers)
      ? (project.layers.map(repairLayer).filter(Boolean) as Layer[])
      : [];
    project = {
      ...project,
      schemaVersion: 2,
      effects: repairEffects(project.effects),
      layers,
    };
    report.steps.push('v1 → v2: effects stack, keyframe animation, background-video layer and richer typography added');
    report.to = 2;
  }
  if ((project.schemaVersion as number) < 3) {
    // Trim and playback-rate are additive; `repairLayer` fills the defaults for
    // every file, so the step only has to re-run it and record the change.
    const layers = Array.isArray(project.layers)
      ? (project.layers.map(repairLayer).filter(Boolean) as Layer[])
      : [];
    project = { ...project, schemaVersion: 3, layers };
    report.steps.push('v2 → v3: background video trim window (trimStart/trimEnd), playbackRate and crop fit');
    report.to = 3;
  }
  if ((project.schemaVersion as number) < 4) {
    // Both V3 additions are additive layers/settings; `repairLayer` fills in the
    // defaults, so a v3 file opens drawing exactly the picture it drew before.
    const layers = Array.isArray(project.layers)
      ? (project.layers.map(repairLayer).filter(Boolean) as Layer[])
      : [];
    project = { ...project, schemaVersion: 4, layers };
    report.steps.push('v3 → v4: VFX layers (Stardust / Lens Flare / Aurora Mist) and V3 colour rendering added');
    report.to = 4;
  }
  // V2.4 / FIX-05 — a file that is already on the current schema is still
  // repaired. The shader table changed in V2.4 (four WebGL2 looks retired, six
  // AE overlays added), and a project written by a V2.3 build carries a schema
  // number this build considers current — without this pass it would open with
  // a shader id nothing renders, and the visualizer would disappear.
  if (Array.isArray(project.layers)) {
    const layers = project.layers.map(repairLayer).filter(Boolean) as Layer[];
    project = { ...project, layers };
  }
  return { project, report };
}
