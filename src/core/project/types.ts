import type { TrackClip } from '../audio/types';
import { clampClipNumbers } from '../audio/types';
import { createDefaultLayers, defaultEffects } from '../scene/defaults';
import { ASPECT_IDS, FRAME_RATES, BLEND_MODES, type AspectId, type EffectsConfig, type FrameRate, type Layer } from '../scene/types';
import { CURRENT_SCHEMA_VERSION, migrateProject, repairEffects, repairLayer } from './migrations';

export const PROJECT_SCHEMA_VERSION = CURRENT_SCHEMA_VERSION;

/**
 * The build channel, read from the Vite base path.
 *
 * The beta preview is deployed under `/beta/` beside the production Studio, and
 * the two must never read each other's autosave: a project opened in a preview
 * build must not overwrite the one the user is working on in production. The
 * channel prefix is the same one `beta/build-info.json` records at deploy time
 * (`storagePrefix: "ljoma.beta."`), so the deployed artefact and the running app
 * agree about where the data lives.
 */
export function buildChannelPrefix(): string {
  try {
    const base = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
    return /\/beta\/?$/.test(base) ? 'ljoma.beta.' : 'ljoma.';
  } catch {
    return 'ljoma.';
  }
}

/** Production key: `ljoma.project.v1`; beta preview: `ljoma.beta.project.v1`. */
export const PROJECT_STORAGE_KEY = `${buildChannelPrefix()}project.v1`;

export interface ProjectState {
  schemaVersion: number;
  id: string;
  name: string;
  aspect: AspectId;
  fps: FrameRate;
  /** Peak-normalise every clip's gain. */
  normalize: boolean;
  tracks: TrackClip[];
  layers: Layer[];
  /** Scene-wide deterministic effects (Phase B). */
  effects: EffectsConfig;
  /** Applied built-in template, when one was used. */
  templateId: string | null;
  createdAt: number;
  updatedAt: number;
  /** The upstream this project was authored against. */
  upstream?: { repo: string; sha: string };
}

export const UPSTREAM_SOURCE = { repo: 'HyangDan2/PKPilot0016', sha: 'fe9d58ac277dfba2960fcca109ff8f3fcea19f71' };

export function newProjectId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `sonalux-${Date.now().toString(36)}-${rand}`;
}

export function createProject(name = 'Untitled Playlist', aspect: AspectId = '16:9'): ProjectState {
  const now = Date.now();
  return {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    id: newProjectId(),
    name,
    aspect,
    fps: 30,
    normalize: false,
    tracks: [],
    layers: createDefaultLayers(aspect),
    effects: defaultEffects(),
    templateId: null,
    createdAt: now,
    updatedAt: now,
    upstream: UPSTREAM_SOURCE,
  };
}

/** JSON-safe copy: no File, no AudioBuffer, no blob URL ever enters a project. */
export function serializeProject(project: ProjectState): string {
  const clean: ProjectState = {
    ...project,
    schemaVersion: PROJECT_SCHEMA_VERSION,
    updatedAt: Date.now(),
    tracks: project.tracks.map((track) => ({ ...track })),
    layers: project.layers.map((layer) => cloneJson(layer)),
    effects: cloneJson(project.effects),
  };
  return JSON.stringify(clean);
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export interface ParseReport {
  project: ProjectState | null;
  error?: string;
  droppedTracks?: number;
  migratedFrom?: number;
  migrations?: string[];
}

export function parseProject(raw: string | null | undefined): ParseReport {
  if (!raw) return { project: null, error: 'empty project' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { project: null, error: 'not valid JSON' };
  }
  if (!parsed || typeof parsed !== 'object') return { project: null, error: 'not a project object' };

  const { project: data, report } = migrateProject(parsed);
  if (!data) {
    return {
      project: null,
      error: report.future
        ? `unsupported schema version: ${report.from} (this build reads up to ${PROJECT_SCHEMA_VERSION})`
        : 'not a project object',
    };
  }

  const aspect: AspectId = ASPECT_IDS.includes(data.aspect as AspectId) ? (data.aspect as AspectId) : '16:9';
  const fps: FrameRate = FRAME_RATES.includes(data.fps as FrameRate) ? (data.fps as FrameRate) : 30;
  const now = Date.now();
  const rawTracks = Array.isArray(data.tracks) ? data.tracks : [];
  const tracks = rawTracks.filter(isTrackLike).map((track) => repairTrack(track)).filter(Boolean) as TrackClip[];
  const rawLayers = Array.isArray(data.layers) ? data.layers : [];
  const layers = rawLayers.map(repairLayer).filter(Boolean) as Layer[];
  return {
    project: {
      schemaVersion: PROJECT_SCHEMA_VERSION,
      id: typeof data.id === 'string' && data.id ? data.id : newProjectId(),
      name: typeof data.name === 'string' && data.name.trim() ? data.name : 'Untitled Playlist',
      aspect,
      fps,
      normalize: Boolean(data.normalize),
      tracks,
      layers: layers.length ? layers : createDefaultLayers(aspect),
      effects: repairEffects(data.effects),
      templateId: typeof data.templateId === 'string' ? data.templateId : null,
      createdAt: typeof data.createdAt === 'number' ? data.createdAt : now,
      updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : now,
      upstream: data.upstream && typeof data.upstream === 'object' ? (data.upstream as ProjectState['upstream']) : UPSTREAM_SOURCE,
    },
    droppedTracks: Math.max(0, rawTracks.length - tracks.length),
    migratedFrom: report.from,
    migrations: report.steps,
  };
}

function isTrackLike(value: unknown): value is TrackClip {
  if (!value || typeof value !== 'object') return false;
  const track = value as TrackClip;
  return typeof track.id === 'string' && typeof track.fileName === 'string' && typeof track.duration === 'number';
}

function repairTrack(track: TrackClip): TrackClip | null {
  if (!Number.isFinite(track.duration) || track.duration <= 0) return null;
  const start = Number.isFinite(track.trimStart) ? Math.max(0, Math.min(track.trimStart, track.duration)) : 0;
  const end = Number.isFinite(track.trimEnd) ? Math.max(start + 0.2, Math.min(track.trimEnd, track.duration)) : track.duration;
  return clampClipNumbers({
    ...track,
    trimStart: start,
    trimEnd: end,
    volume: Number.isFinite(track.volume) ? track.volume : 1,
    fadeIn: Number.isFinite(track.fadeIn) ? track.fadeIn : 0,
    fadeOut: Number.isFinite(track.fadeOut) ? track.fadeOut : 0,
    crossfade: Number.isFinite(track.crossfade) ? track.crossfade : 0,
    lyrics: typeof track.lyrics === 'string' ? track.lyrics : null,
    missing: true,
  });
}

export { BLEND_MODES };
