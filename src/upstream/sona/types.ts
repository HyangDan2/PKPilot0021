/**
 * Hlýja Hljóm — shared core types.
 *
 * Everything here is browser-safe: no Node, no framework. The audio core
 * (CodecRouter, AudioEngine, LibraryStore) is usable from a worker, a test,
 * or a fresh page without the React shell.
 */

/** Every codec the player knows how to name, whether or not it can decode it. */
export type CodecId =
  | 'mp3'
  | 'aac'
  | 'm4a'
  | 'wav'
  | 'flac'
  | 'ogg'
  | 'opus'
  | 'webm'
  | 'wma'
  | 'ape'
  | 'ac3'
  | 'dts'
  | 'aiff'
  | 'alac'
  | 'mka'
  | 'mpc'
  | 'wavpack'
  | 'tta'
  | 'dsd'
  | 'midi'
  | 'unknown';

/** Which engine decoded a track. */
export type DecoderPath = 'native' | 'ffmpeg';

/** Why the router picked a path — surfaced in the UI and the API docs. */
export type RouteReason =
  | 'native-codec'
  | 'unsupported-codec'
  | 'sniffed'
  | 'forced'
  | 'native-failed-fallback';

export interface RouteDecision {
  codec: CodecId;
  /** The MIME string handed to the browser for this codec. */
  mime: string;
  path: DecoderPath;
  reason: RouteReason;
  /** Short human label shown on the now-playing chip, e.g. "FLAC · native". */
  label: string;
  /** File extension that produced the decision, lower-case, no dot. */
  ext: string;
}

export interface DecodedAudio {
  buffer: AudioBuffer;
  decision: RouteDecision;
  /** Wall-clock milliseconds the decode took. */
  decodeMs: number;
  /** True when the native decoder failed and ffmpeg.wasm rescued the track. */
  fellBack: boolean;
}

/** Parsed file metadata, as much as the container gave us. */
export interface TrackMeta {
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
  artworkUrl: string | null;
  size: number;
  addedAt: number;
  lastPlayedAt: number | null;
  playCount: number;
  favorite: boolean;
  /** LRC lyrics text when a same-named .lrc came in with the track. */
  lyrics: string | null;
  /** Last known folder, for the library's folder grouping. */
  folder: string | null;
  /** The built-in sample file this row came from, when it did (restore re-fetches it). */
  sampleFile?: string | null;
}

export type SortKey = 'title' | 'artist' | 'album' | 'codec' | 'added' | 'recent';
export type SortDir = 'asc' | 'desc';

export interface LibraryQuery {
  text?: string;
  sort?: SortKey;
  dir?: SortDir;
  favoriteOnly?: boolean;
  codec?: CodecId | 'all';
}

/** A candidate row in the queue: metadata plus the File when it is in memory. */
export interface QueueItem {
  meta: TrackMeta;
  file: File | null;
}

export type PlaybackState = 'idle' | 'loading' | 'playing' | 'paused' | 'ended';

export interface EqPreset {
  id: string;
  name: string;
  /** Ten gains in dB, low → high: 32, 64, 125, 250, 500, 1k, 2k, 4k, 8k, 16k. */
  gains: number[];
}

export const EQ_BANDS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;
export const EQ_BAND_LABELS = ['32', '64', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'] as const;
