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
 */

import {
  DEFAULT_LYRICS,
  DEFAULT_TEXT,
  DEFAULT_VISUALIZER,
  defaultEffects,
} from '../scene/defaults';
import type { EffectsConfig, Layer } from '../scene/types';

export const CURRENT_SCHEMA_VERSION = 3;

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

/** Fills every layer's type-specific data with current defaults. */
export function repairLayer(raw: unknown): Layer | null {
  if (!isDict(raw) || typeof raw.id !== 'string' || typeof raw.type !== 'string') return null;
  const layer = raw as unknown as Layer;
  if (!layer.transform) return null;
  const animation = isDict(raw.animation) ? (raw.animation as Layer['animation']) : {};
  const base = { ...layer, animation };
  if (layer.type === 'visualizer') {
    return { ...base, data: { ...DEFAULT_VISUALIZER, ...(isDict(layer.data) ? layer.data : {}) } } as Layer;
  }
  if (layer.type === 'text') {
    return { ...base, data: { ...DEFAULT_TEXT, ...(isDict(layer.data) ? layer.data : {}) } } as Layer;
  }
  if (layer.type === 'lyrics') {
    return { ...base, data: { ...DEFAULT_LYRICS, ...(isDict(layer.data) ? layer.data : {}) } } as Layer;
  }
  if (layer.type === 'background-video') {
    return {
      ...base,
      data: {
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
        ...(isDict(layer.data) ? layer.data : {}),
      },
    } as Layer;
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
  return { project, report };
}
