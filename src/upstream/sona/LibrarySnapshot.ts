/**
 * The shelf's save file, kept in `localStorage`.
 *
 * The audio itself never goes in here: a browser gives an origin about 5 MB of
 * localStorage and a single FLAC would spend it. What is saved is the light
 * part — track metadata, favourites, lyrics, artwork (while it fits), the
 * queue order and the search/sort state — so the shelf can be rebuilt after a
 * reload or after the library was emptied. Sample tracks are re-fetched from
 * the static `/samples/` folder on restore; other files are rows the user has
 * to reopen, because a browser will not hand a local file back on its own.
 */
import type { CodecId, SortDir, SortKey, TrackMeta } from './types';

export const SNAPSHOT_KEY = 'hljom.library.snapshot.v1';
export const SNAPSHOT_VERSION = 1;
/** localStorage is about 5 MB of UTF-16 per origin; stay well under half. */
export const SNAPSHOT_CHAR_BUDGET = 2_400_000;

export interface SnapshotQuery {
  text: string;
  sort: SortKey;
  dir: SortDir;
  favoriteOnly: boolean;
}

/** A track as it is written to localStorage — metadata only, no audio. */
export interface SnapshotTrack {
  id: string;
  fileName: string;
  title: string;
  artist: string;
  album: string;
  trackNo: number | null;
  year: string | null;
  codec: CodecId;
  container: string;
  duration: number;
  sampleRate: number | null;
  channels: number | null;
  bitrate: number | null;
  size: number;
  addedAt: number;
  lastPlayedAt: number | null;
  playCount: number;
  favorite: boolean;
  lyrics: string | null;
  folder: string | null;
  /** The built-in sample file this row came from, so restore can fetch it again. */
  sampleFile: string | null;
  /** Embedded artwork, dropped first when the snapshot would grow too large. */
  artworkUrl: string | null;
}

export interface LibrarySnapshot {
  version: number;
  savedAt: number;
  tracks: SnapshotTrack[];
  queueIds: string[];
  queueIndex: number;
  currentId: string | null;
  query: SnapshotQuery;
}

export interface SnapshotInput {
  tracks: TrackMeta[];
  queue: { id: string }[];
  queueIndex: number;
  current: TrackMeta | null;
  query: Partial<SnapshotQuery>;
}

export interface SnapshotInfo {
  savedAt: number;
  count: number;
}

export type SnapshotWrite =
  | { ok: true; bytes: number; droppedArtwork: boolean }
  | { ok: false; reason: 'quota' | 'unavailable' | 'error'; message: string };

const SORTS: readonly SortKey[] = ['title', 'artist', 'album', 'codec', 'added', 'recent'];
const DIRS: readonly SortDir[] = ['asc', 'desc'];

function defaultStorage(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    // Safari's private mode and hardened settings can throw on access.
    return null;
  }
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function trackToSnapshot(track: TrackMeta, options: { artwork?: boolean } = {}): SnapshotTrack {
  return {
    id: track.id,
    fileName: track.fileName,
    title: track.title,
    artist: track.artist,
    album: track.album,
    trackNo: track.trackNo,
    year: track.year,
    codec: track.codec,
    container: track.container,
    duration: track.duration,
    sampleRate: track.sampleRate,
    channels: track.channels,
    bitrate: track.bitrate,
    size: track.size,
    addedAt: track.addedAt,
    lastPlayedAt: track.lastPlayedAt,
    playCount: track.playCount,
    favorite: track.favorite,
    lyrics: track.lyrics,
    folder: track.folder,
    sampleFile: track.sampleFile ?? null,
    artworkUrl: options.artwork === false ? null : track.artworkUrl,
  };
}

/** A saved row back into a library track; tolerant of fields an older save lacks. */
export function snapshotToTrack(row: SnapshotTrack): TrackMeta {
  return {
    id: row.id,
    fileName: row.fileName,
    title: row.title,
    artist: row.artist,
    album: row.album,
    trackNo: row.trackNo,
    year: row.year,
    codec: row.codec,
    container: row.container,
    duration: row.duration,
    sampleRate: row.sampleRate,
    channels: row.channels,
    bitrate: row.bitrate,
    artworkUrl: row.artworkUrl,
    size: row.size,
    addedAt: row.addedAt,
    lastPlayedAt: row.lastPlayedAt,
    playCount: row.playCount,
    favorite: row.favorite,
    lyrics: row.lyrics,
    folder: row.folder,
    sampleFile: row.sampleFile,
  };
}

export function snapshotLength(snapshot: LibrarySnapshot): number {
  try {
    return JSON.stringify(snapshot).length;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/**
 * Builds the snapshot the save button writes. Artwork is included while the
 * whole document fits the budget; past that it is dropped so the rows,
 * favourites, lyrics and queue still make it in.
 */
export function createSnapshot(input: SnapshotInput, options: { savedAt?: number; budget?: number } = {}): LibrarySnapshot {
  const budget = options.budget ?? SNAPSHOT_CHAR_BUDGET;
  const snapshot: LibrarySnapshot = {
    version: SNAPSHOT_VERSION,
    savedAt: options.savedAt ?? Date.now(),
    tracks: input.tracks.map((track) => trackToSnapshot(track)),
    queueIds: input.queue.map((item) => item.id),
    queueIndex: Math.max(0, Math.trunc(input.queueIndex) || 0),
    currentId: input.current?.id ?? null,
    query: {
      text: text(input.query.text),
      sort: SORTS.includes(input.query.sort as SortKey) ? (input.query.sort as SortKey) : 'added',
      dir: DIRS.includes(input.query.dir as SortDir) ? (input.query.dir as SortDir) : 'desc',
      favoriteOnly: Boolean(input.query.favoriteOnly),
    },
  };
  if (snapshotLength(snapshot) > budget) {
    snapshot.tracks = snapshot.tracks.map((track) => ({ ...track, artworkUrl: null }));
  }
  return snapshot;
}

function normalizeTrack(value: unknown): SnapshotTrack | null {
  if (!isRecord(value)) return null;
  const id = text(value.id).trim();
  if (!id) return null;
  const fileName = text(value.fileName) || `${id}.audio`;
  const title = text(value.title).trim() || fileName;
  return {
    id,
    fileName,
    title,
    artist: text(value.artist),
    album: text(value.album),
    trackNo: numberOrNull(value.trackNo),
    year: text(value.year) || null,
    codec: (text(value.codec) || 'unknown') as CodecId,
    container: text(value.container) || 'Unknown',
    duration: numberOr(value.duration, 0),
    sampleRate: numberOrNull(value.sampleRate),
    channels: numberOrNull(value.channels),
    bitrate: numberOrNull(value.bitrate),
    size: numberOr(value.size, 0),
    addedAt: numberOr(value.addedAt, 0),
    lastPlayedAt: numberOrNull(value.lastPlayedAt),
    playCount: numberOr(value.playCount, 0),
    favorite: value.favorite === true,
    lyrics: typeof value.lyrics === 'string' && value.lyrics ? value.lyrics : null,
    folder: typeof value.folder === 'string' && value.folder ? value.folder : null,
    sampleFile: typeof value.sampleFile === 'string' && value.sampleFile ? value.sampleFile : null,
    artworkUrl: typeof value.artworkUrl === 'string' && value.artworkUrl ? value.artworkUrl : null,
  };
}

/** Reads a raw localStorage value; anything malformed or from another version is `null`. */
export function parseSnapshot(raw: string | null | undefined): LibrarySnapshot | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed.version !== SNAPSHOT_VERSION) return null;
  if (!Array.isArray(parsed.tracks)) return null;
  const seen = new Set<string>();
  const tracks: SnapshotTrack[] = [];
  for (const row of parsed.tracks) {
    const track = normalizeTrack(row);
    if (!track || seen.has(track.id)) continue;
    seen.add(track.id);
    tracks.push(track);
  }
  const query = isRecord(parsed.query) ? parsed.query : {};
  const queueIds = Array.isArray(parsed.queueIds)
    ? parsed.queueIds.filter((id): id is string => typeof id === 'string' && seen.has(id))
    : [];
  const currentId = typeof parsed.currentId === 'string' && seen.has(parsed.currentId) ? parsed.currentId : null;
  return {
    version: SNAPSHOT_VERSION,
    savedAt: numberOr(parsed.savedAt, 0),
    tracks,
    queueIds,
    queueIndex: Math.max(0, Math.trunc(numberOr(parsed.queueIndex, 0))),
    currentId,
    query: {
      text: text(query.text),
      sort: SORTS.includes(query.sort as SortKey) ? (query.sort as SortKey) : 'added',
      dir: DIRS.includes(query.dir as SortDir) ? (query.dir as SortDir) : 'desc',
      favoriteOnly: query.favoriteOnly === true,
    },
  };
}

function isQuotaError(error: unknown): boolean {
  if (!isRecord(error)) return false;
  const name = text(error.name);
  const code = numberOr(error.code, 0);
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' || code === 22 || code === 1014;
}

/**
 * Writes the snapshot. A document that the browser refuses for size is retried
 * once without artwork, which is the only large field; the shelf survives even
 * when the pictures do not.
 */
export function writeSnapshot(snapshot: LibrarySnapshot, storage: Storage | null = defaultStorage()): SnapshotWrite {
  if (!storage) return { ok: false, reason: 'unavailable', message: 'localStorage is not available' };
  const attempt = (candidate: LibrarySnapshot, droppedArtwork: boolean): SnapshotWrite | null => {
    const json = JSON.stringify(candidate);
    try {
      storage.setItem(SNAPSHOT_KEY, json);
      return { ok: true, bytes: json.length, droppedArtwork };
    } catch (error) {
      return isQuotaError(error) ? null : { ok: false, reason: 'error', message: String((error as Error)?.message ?? error) };
    }
  };

  const first = attempt(snapshot, false);
  if (first) return first;
  if (snapshot.tracks.some((track) => track.artworkUrl)) {
    const lean: LibrarySnapshot = { ...snapshot, tracks: snapshot.tracks.map((track) => ({ ...track, artworkUrl: null })) };
    const second = attempt(lean, true);
    if (second) return second;
  }
  return { ok: false, reason: 'quota', message: 'localStorage is full' };
}

export function readSnapshot(storage: Storage | null = defaultStorage()): LibrarySnapshot | null {
  if (!storage) return null;
  try {
    return parseSnapshot(storage.getItem(SNAPSHOT_KEY));
  } catch {
    return null;
  }
}

/** What the drawer shows without loading the whole snapshot. */
export function snapshotInfo(storage: Storage | null = defaultStorage()): SnapshotInfo | null {
  const snapshot = readSnapshot(storage);
  if (!snapshot) return null;
  return { savedAt: snapshot.savedAt, count: snapshot.tracks.length };
}

export function clearSnapshot(storage: Storage | null = defaultStorage()): void {
  try {
    storage?.removeItem(SNAPSHOT_KEY);
  } catch {
    /* private mode */
  }
}

/** `19:56` for a save from today, `11/20 19:56` for an older one. */
export function formatSnapshotTime(savedAt: number, now = Date.now()): string {
  if (!savedAt) return '—';
  const saved = new Date(savedAt);
  const today = new Date(now);
  const clock = `${String(saved.getHours()).padStart(2, '0')}:${String(saved.getMinutes()).padStart(2, '0')}`;
  const sameDay =
    saved.getFullYear() === today.getFullYear() && saved.getMonth() === today.getMonth() && saved.getDate() === today.getDate();
  return sameDay ? clock : `${saved.getMonth() + 1}/${saved.getDate()} ${clock}`;
}
