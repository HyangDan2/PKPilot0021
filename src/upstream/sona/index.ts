/**
 * SONA upstream adapter.
 *
 * The vendored modules under this folder are byte-identical copies of
 * `HyangDan2/PKPilot0016` at the commit pinned in `UPSTREAM_LOCK.json`. Nothing
 * here changes their behaviour: this file only adapts their plain-TypeScript
 * API to LJÓMA's own data model (clips, projects) so the two repositories never
 * depend on each other at build time.
 *
 * Dependency direction is one-way: LJÓMA → vendored SONA code. The upstream
 * repository is never imported from, and never imports LJÓMA.
 */

export { parseFileMetadata, parseMetadataBytes } from './MetadataParser';
export { parseLrc, activeLineIndex, formatClock, lrcFromPlainText } from './LrcParser';
export { PlaylistController, queueFrom } from './PlaylistController';
export { CodecRouter } from './CodecRouter';
export { FfmpegDecoder } from './FfmpegDecoder';
export { parseSnapshot, createSnapshot, snapshotToTrack, trackToSnapshot } from './LibrarySnapshot';
export { CODECS, CODEC_BY_ID, codecLabel, extensionOf, formatBytes, isAudioFile } from './codecs';
export type { TrackMeta, QueueItem, CodecId, RouteDecision, DecodedAudio, PlaybackState } from './types';
export type { LrcLine, ParsedLrc } from './LrcParser';
export type { LibrarySnapshot, SnapshotTrack } from './LibrarySnapshot';
export type { ArtworkData, ParsedMeta } from './MetadataParser';

import type { ArtworkData, ParsedMeta } from './MetadataParser';
import { parseFileMetadata } from './MetadataParser';
import { CodecRouter } from './CodecRouter';
import type { TrackMeta, RouteDecision, CodecId } from './types';

export interface LoadedMedia {
  meta: TrackMeta;
  buffer: AudioBuffer;
  artworkUrl: string | null;
  decision: RouteDecision;
  decodeMs: number;
  fellBack: boolean;
}

/** Stable id for a file; LJÓMA keeps its own ids (projects are separate data). */
export function clipId(file: { name: string; size: number; lastModified?: number }): string {
  const seed = `${file.name}:${file.size}:${file.lastModified ?? 0}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `trk-${hash.toString(36)}`;
}

/** Small cover art as a data URL, chunked so large JPEGs do not blow the stack. */
export function artworkDataUrl(artwork: ArtworkData | undefined, limit = 240_000): string | null {
  if (!artwork || artwork.bytes.length === 0 || artwork.bytes.length > limit) return null;
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < artwork.bytes.length; i += chunk) {
    binary += String.fromCharCode(...artwork.bytes.subarray(i, i + chunk));
  }
  const mime = artwork.mime || 'image/jpeg';
  return `data:${mime};base64,${btoa(binary)}`;
}

export function toTrackMeta(
  file: File,
  parsed: ParsedMeta,
  decision: RouteDecision,
  artworkUrl: string | null,
): TrackMeta {
  return {
    id: clipId(file),
    fileName: file.name,
    title: parsed.title || file.name.replace(/\.[^.]+$/, ''),
    artist: parsed.artist || '',
    album: parsed.album || '',
    trackNo: parsed.trackNo ?? null,
    year: parsed.year ?? null,
    codec: decision.codec as CodecId,
    container: parsed.container,
    duration: parsed.duration ?? 0,
    sampleRate: parsed.sampleRate ?? null,
    channels: parsed.channels ?? null,
    bitrate: parsed.bitrate ?? null,
    artworkUrl,
    size: file.size,
    addedAt: Date.now(),
    lastPlayedAt: null,
    playCount: 0,
    favorite: false,
    lyrics: null,
    folder: null,
  };
}

export interface DecodeStatus {
  stage: 'reading' | 'native' | 'ffmpeg' | 'done';
  fileName: string;
}

/**
 * One decoded file, via SONA's codec router: extension → signature sniff →
 * native `decodeAudioData`, with ffmpeg.wasm as the fallback for containers the
 * browser refuses (WMA/APE/AC3/ALAC, Safari + Opus/FLAC).
 */
export class SonaAudioSource {
  readonly router: CodecRouter;
  private target: BaseAudioContext;

  constructor(target: BaseAudioContext) {
    this.target = target;
    this.router = new CodecRouter({
      decodeAudioData: (data: ArrayBuffer) => this.target.decodeAudioData(data),
    });
  }

  get ffmpegState() {
    return this.router.decoder.state;
  }

  async load(file: File, onStatus?: (status: DecodeStatus) => void): Promise<LoadedMedia> {
    const parsed = await parseFileMetadata(file);
    const decoded = await this.router.decode({
      file,
      name: file.name,
      type: file.type,
      onStatus: (stage) => onStatus?.({ stage, fileName: file.name }),
    });
    const artworkUrl = artworkDataUrl(parsed.artwork);
    const meta = toTrackMeta(file, parsed, decoded.decision, artworkUrl);
    if (!meta.duration) meta.duration = decoded.buffer.duration;
    if (!meta.sampleRate) meta.sampleRate = decoded.buffer.sampleRate;
    if (!meta.channels) meta.channels = decoded.buffer.numberOfChannels;
    return {
      meta,
      buffer: decoded.buffer,
      artworkUrl,
      decision: decoded.decision,
      decodeMs: decoded.decodeMs,
      fellBack: decoded.fellBack,
    };
  }

  dispose() {
    this.router.dispose();
  }
}

/** A SONA snapshot row matched to a local file by its stored file name. */
export interface SnapshotMatch<T> {
  matched: Array<{ track: T; fileName: string }>;
  unmatched: string[];
}

/**
 * SONA's `LibrarySnapshot` stores library rows but never the audio bytes, so an
 * imported snapshot can only restore metadata. Matching by file name is the
 * honest bridge: rows whose file is present get real tags, the rest are listed
 * as unmatched instead of being invented.
 */
export function matchSnapshotToFiles<T extends { fileName: string }>(rows: T[], files: Array<{ name: string }>): SnapshotMatch<T> {
  const byName = new Map<string, { name: string }>();
  for (const file of files) byName.set(file.name.toLowerCase(), file);
  const matched: Array<{ track: T; fileName: string }> = [];
  const unmatched: string[] = [];
  for (const row of rows) {
    const hit = byName.get(row.fileName.toLowerCase());
    if (hit) matched.push({ track: row, fileName: hit.name });
    else unmatched.push(row.fileName);
  }
  return { matched, unmatched };
}
