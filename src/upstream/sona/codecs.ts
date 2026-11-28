import type { CodecId } from './types';

export interface CodecSpec {
  id: CodecId;
  label: string;
  extensions: string[];
  mime: string;
  /** True when the codec is normally handled by the browser's own decoder. */
  native: boolean;
  /** What the user gets in the support table. */
  note: string;
}

/**
 * The all-codec table. `native` is the routing *default*: a native codec still
 * falls back to ffmpeg.wasm when `decodeAudioData` rejects, and a "non-native"
 * codec never touches the browser decoder.
 */
export const CODECS: CodecSpec[] = [
  { id: 'mp3', label: 'MP3', extensions: ['mp3', 'mpga'], mime: 'audio/mpeg', native: true, note: 'Every browser, hardware decoded where available.' },
  { id: 'aac', label: 'AAC', extensions: ['aac', 'adts'], mime: 'audio/aac', native: true, note: 'Raw AAC stream.' },
  { id: 'm4a', label: 'AAC / M4A', extensions: ['m4a', 'mp4', 'm4b'], mime: 'audio/mp4', native: true, note: 'MP4 container with AAC. ALAC inside MP4 is routed to ffmpeg.' },
  { id: 'wav', label: 'WAV', extensions: ['wav', 'wave'], mime: 'audio/wav', native: true, note: 'PCM up to 32-bit float.' },
  { id: 'flac', label: 'FLAC', extensions: ['flac'], mime: 'audio/flac', native: true, note: 'Lossless; browsers that cannot decode it fall back to ffmpeg.' },
  { id: 'ogg', label: 'OGG Vorbis', extensions: ['ogg', 'oga'], mime: 'audio/ogg', native: true, note: 'Vorbis in an Ogg container.' },
  { id: 'opus', label: 'Opus', extensions: ['opus'], mime: 'audio/ogg; codecs="opus"', native: true, note: 'Opus in Ogg; Safari falls back to ffmpeg.' },
  { id: 'webm', label: 'WebM', extensions: ['webm'], mime: 'audio/webm', native: true, note: 'Opus or Vorbis in WebM.' },
  { id: 'wma', label: 'WMA', extensions: ['wma', 'asf'], mime: 'audio/x-ms-wma', native: false, note: 'Windows Media Audio — decoded by ffmpeg.wasm.' },
  { id: 'ape', label: 'APE', extensions: ['ape'], mime: 'audio/x-ape', native: false, note: "Monkey's Audio lossless — decoded by ffmpeg.wasm." },
  { id: 'ac3', label: 'AC-3', extensions: ['ac3', 'eac3'], mime: 'audio/ac3', native: false, note: 'Dolby Digital, downmixed to stereo by ffmpeg.wasm.' },
  { id: 'dts', label: 'DTS', extensions: ['dts', 'dtshd'], mime: 'audio/vnd.dts', native: false, note: 'DTS core stream, downmixed by ffmpeg.wasm.' },
  { id: 'aiff', label: 'AIFF', extensions: ['aiff', 'aif', 'aifc'], mime: 'audio/aiff', native: false, note: 'Chrome and Firefox hand AIFF to ffmpeg.wasm; Safari plays it natively.' },
  { id: 'alac', label: 'ALAC', extensions: ['alac'], mime: 'audio/mp4; codecs="alac"', native: false, note: 'Apple Lossless, decoded by ffmpeg.wasm.' },
  { id: 'mka', label: 'MKA', extensions: ['mka', 'mkv'], mime: 'audio/x-matroska', native: false, note: 'Matroska audio container — ffmpeg.wasm remuxes the first audio stream.' },
  { id: 'mpc', label: 'Musepack', extensions: ['mpc'], mime: 'audio/x-musepack', native: false, note: 'Musepack SV7/SV8 — decoded by ffmpeg.wasm.' },
  { id: 'wavpack', label: 'WavPack', extensions: ['wv'], mime: 'audio/x-wavpack', native: false, note: 'WavPack lossless — decoded by ffmpeg.wasm.' },
  { id: 'tta', label: 'TTA', extensions: ['tta'], mime: 'audio/x-tta', native: false, note: 'True Audio lossless — decoded by ffmpeg.wasm.' },
  { id: 'dsd', label: 'DSD', extensions: ['dsf', 'dff'], mime: 'audio/x-dsf', native: false, note: 'DSD64/DSD128 converted to PCM by ffmpeg.wasm.' },
  { id: 'midi', label: 'MIDI', extensions: ['mid', 'midi'], mime: 'audio/midi', native: false, note: 'Listed only: MIDI has no samples to play, so the player skips it.' },
];

export const CODEC_BY_ID: Record<string, CodecSpec> = Object.fromEntries(
  CODECS.map((spec) => [spec.id, spec]),
);

export const EXT_TO_CODEC: Record<string, CodecId> = Object.fromEntries(
  CODECS.flatMap((spec) => spec.extensions.map((ext) => [ext, spec.id])),
);

/** Codecs the player will actually attempt (MIDI is listed, never routed). */
export const PLAYABLE_CODECS = new Set<CodecId>(CODECS.filter((c) => c.id !== 'midi').map((c) => c.id));

export function extensionOf(name: string): string {
  const clean = name.split(/[?#]/)[0];
  const dot = clean.lastIndexOf('.');
  if (dot < 0 || dot === clean.length - 1) return '';
  return clean.slice(dot + 1).toLowerCase();
}

export function codecForExtension(ext: string): CodecId {
  return EXT_TO_CODEC[ext] ?? 'unknown';
}

export function isAudioFile(name: string): boolean {
  return codecForExtension(extensionOf(name)) !== 'unknown';
}

export function codecLabel(id: CodecId): string {
  return CODEC_BY_ID[id]?.label ?? 'Unknown';
}

/** Human file size for the library rows. */
export function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}
