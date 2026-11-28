import type { TrackClip } from '../audio/types';
import { clampClipNumbers } from '../audio/types';
import { createDefaultLayers } from '../scene/defaults';
import { ASPECT_IDS, FRAME_RATES, BLEND_MODES, type AspectId, type FrameRate, type Layer } from '../scene/types';

export const PROJECT_SCHEMA_VERSION = 1;
export const PROJECT_STORAGE_KEY = 'ljoma.project.v1';

export interface ProjectState {
  schemaVersion: typeof PROJECT_SCHEMA_VERSION;
  id: string;
  name: string;
  aspect: AspectId;
  fps: FrameRate;
  /** Peak-normalise every clip's gain. */
  normalize: boolean;
  tracks: TrackClip[];
  layers: Layer[];
  createdAt: number;
  updatedAt: number;
  /** The upstream this project was authored against. */
  upstream?: { repo: string; sha: string };
}

export const UPSTREAM_SOURCE = { repo: 'HyangDan2/PKPilot0016', sha: 'fe9d58ac277dfba2960fcca109ff8f3fcea19f71' };

export function newProjectId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `ljoma-${Date.now().toString(36)}-${rand}`;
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
    createdAt: now,
    updatedAt: now,
    upstream: UPSTREAM_SOURCE,
  };
}

/** JSON-safe copy: no File, no AudioBuffer, no blob URL ever enters a project. */
export function serializeProject(project: ProjectState): string {
  const clean: ProjectState = {
    ...project,
    updatedAt: Date.now(),
    tracks: project.tracks.map((track) => ({ ...track })),
    layers: project.layers.map((layer) => structuredCloneLayer(layer)),
  };
  return JSON.stringify(clean);
}

function structuredCloneLayer(layer: Layer): Layer {
  return JSON.parse(JSON.stringify(layer)) as Layer;
}

export interface ParseReport {
  project: ProjectState | null;
  error?: string;
  droppedTracks?: number;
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
  const data = parsed as Partial<ProjectState>;
  if (data.schemaVersion !== PROJECT_SCHEMA_VERSION) {
    return { project: null, error: `unsupported schema version: ${String(data.schemaVersion)}` };
  }
  const aspect: AspectId = ASPECT_IDS.includes(data.aspect as AspectId) ? (data.aspect as AspectId) : '16:9';
  const fps: FrameRate = FRAME_RATES.includes(data.fps as FrameRate) ? (data.fps as FrameRate) : 30;
  const now = Date.now();
  const tracks = Array.isArray(data.tracks)
    ? data.tracks.filter(isTrackLike).map((track) => repairTrack(track)).filter(Boolean) as TrackClip[]
    : [];
  const layers = Array.isArray(data.layers)
    ? data.layers.filter(isLayerLike).map((layer) => ({ ...layer }))
    : createDefaultLayers(aspect);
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
      createdAt: typeof data.createdAt === 'number' ? data.createdAt : now,
      updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : now,
      upstream: data.upstream && typeof data.upstream === 'object' ? data.upstream : UPSTREAM_SOURCE,
    },
  };
}

function isTrackLike(value: unknown): value is TrackClip {
  if (!value || typeof value !== 'object') return false;
  const track = value as TrackClip;
  return typeof track.id === 'string' && typeof track.fileName === 'string' && typeof track.duration === 'number';
}

function isLayerLike(value: unknown): value is Layer {
  if (!value || typeof value !== 'object') return false;
  const layer = value as Layer;
  return (
    typeof layer.id === 'string' &&
    typeof layer.type === 'string' &&
    layer.transform != null &&
    BLEND_MODES.includes(layer.blend)
  );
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
