import { CODEC_BY_ID, codecForExtension, extensionOf } from './codecs';
import { abortError, isAbortError, FfmpegDecoder } from './FfmpegDecoder';
import { sniffCodec } from './sniff';
import type { CodecId, DecodedAudio, DecoderPath, RouteDecision, RouteReason } from './types';

/** Codecs that can describe the same bytes under two names. */
const FAMILY: Partial<Record<CodecId, string>> = {
  aac: 'mp4',
  m4a: 'mp4',
  ogg: 'ogg',
  opus: 'ogg',
  webm: 'matroska',
  mka: 'matroska',
};

/** The slice of AudioContext the router needs — easy to fake in tests. */
export interface DecodeTarget {
  decodeAudioData(data: ArrayBuffer): Promise<AudioBuffer>;
}

export interface CodecRouterOptions {
  ffmpeg?: FfmpegDecoder;
  /** Force every track down one engine (used by the API and by tests). */
  forcePath?: DecoderPath;
  /** `document.createElement('audio').canPlayType`, injectable for tests. */
  probe?: (mime: string) => boolean;
  /** Bytes read for signature sniffing; 64 KiB sees every practical moov atom. */
  probeBytes?: number;
}

export interface DecodeRequest {
  file: Blob;
  name?: string;
  type?: string;
  signal?: AbortSignal;
  onStatus?: (status: 'reading' | 'native' | 'ffmpeg' | 'done') => void;
}

export type RouterEvent =
  | { type: 'route'; decision: RouteDecision }
  | { type: 'fallback'; codec: CodecId; error: string }
  | { type: 'done'; decision: RouteDecision; decodeMs: number };

/**
 * Chooses the decoder for a file and returns a decoded AudioBuffer.
 *
 *   1. name the codec from the extension, then confirm/repair it by signature;
 *   2. native codecs go straight to `decodeAudioData`;
 *   3. when that rejects (Safari + Opus, Chrome + ALAC, odd FLAC) or the codec
 *      is one browsers never ship (WMA/APE/AC3/DTS/AIFF…), ffmpeg.wasm turns
 *      the file into WAV in the browser and the same AudioBuffer path resumes.
 *
 * Every step is abortable: an AbortSignal during the native decode rejects
 * with AbortError, and during ffmpeg it terminates the worker.
 */
export class CodecRouter {
  private ffmpeg: FfmpegDecoder;
  private listeners = new Set<(event: RouterEvent) => void>();
  readonly decodeTarget: DecodeTarget;
  private options: CodecRouterOptions;

  constructor(decodeTarget: DecodeTarget, options: CodecRouterOptions = {}) {
    this.decodeTarget = decodeTarget;
    this.options = options;
    this.ffmpeg = options.ffmpeg ?? new FfmpegDecoder();
  }

  get decoder(): FfmpegDecoder {
    return this.ffmpeg;
  }

  on(handler: (event: RouterEvent) => void): () => void {
    this.listeners.add(handler);
    return () => this.listeners.delete(handler);
  }

  private emit(event: RouterEvent) {
    this.listeners.forEach((handler) => {
      try {
        handler(event);
      } catch {
        /* listeners cannot break routing */
      }
    });
  }

  /**
   * Pure decision step. `head` is optional; without it the extension alone
   * decides, which is what the UI uses when a file is merely listed.
   */
  decide(name: string, type?: string, head?: Uint8Array): RouteDecision {
    const ext = extensionOf(name);
    let codec = codecForExtension(ext);
    let reason: RouteReason = codec === 'unknown' ? 'unsupported-codec' : 'native-codec';
    let sniffed: CodecId | null = null;

    if (head && head.length >= 12) sniffed = sniffCodec(head);

    if (sniffed && sniffed !== codec) {
      // A missing or misleading extension: trust the container signature,
      // except inside one container family where both names are true
      // (an .ogg that holds Opus, an .m4a that holds AAC).
      const sameFamily = FAMILY[codec] != null && FAMILY[codec] === FAMILY[sniffed];
      if (codec === 'unknown' || !sameFamily) {
        codec = sniffed;
        reason = 'sniffed';
      }
    }

    if (codec === 'unknown' && type) {
      const byMime = Object.values(CODEC_BY_ID).find((spec) => type.startsWith(spec.mime.split(';')[0]));
      if (byMime) {
        codec = byMime.id as CodecId;
        reason = 'sniffed';
      }
    }

    const spec = CODEC_BY_ID[codec];
    let path: DecoderPath = spec?.native ? 'native' : 'ffmpeg';
    if (this.options.forcePath) {
      path = this.options.forcePath;
      reason = 'forced';
    } else if (reason === 'native-codec' && !spec?.native) {
      reason = 'unsupported-codec';
    }
    if (this.options.probe && path === 'native' && spec && !this.options.probe(spec.mime)) {
      // The browser says no; keep the native attempt only for codecs whose
      // canPlayType answer is unreliable (FLAC/Opus return "maybe" at best).
      if (codec !== 'flac' && codec !== 'opus' && codec !== 'ogg') {
        path = 'ffmpeg';
        reason = 'unsupported-codec';
      }
    }

    const label = `${spec?.label ?? 'Unknown'} · ${path === 'native' ? 'Native' : 'FFmpeg'}`;
    return { codec, mime: spec?.mime ?? type ?? 'application/octet-stream', path, reason, label, ext };
  }

  /** Reads, decides, decodes. The returned buffer is ready for AudioEngine. */
  async decode(request: DecodeRequest): Promise<DecodedAudio> {
    const started = performance.now();
    const { file, signal } = request;
    const name = request.name ?? (file as File).name ?? 'audio.bin';
    const depth = this.options.probeBytes ?? 65536;

    request.onStatus?.('reading');
    const head = new Uint8Array(await file.slice(0, depth).arrayBuffer());
    if (signal?.aborted) throw abortError();
    const decision = this.decide(name, request.type ?? file.type, head);
    this.emit({ type: 'route', decision });

    // A full copy: decodeAudioData detaches its input, and ffmpeg may still
    // need the original bytes after a native failure.
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (signal?.aborted) throw abortError();

    let fellBack = false;

    if (decision.path === 'native') {
      request.onStatus?.('native');
      try {
        const buffer = await raceAbort(this.decodeTarget.decodeAudioData(bytes.slice().buffer), signal);
        const done: DecodedAudio = {
          buffer,
          decision,
          decodeMs: Math.round(performance.now() - started),
          fellBack,
        };
        request.onStatus?.('done');
        this.emit({ type: 'done', decision, decodeMs: done.decodeMs });
        return done;
      } catch (error) {
        if (isAbortError(error)) throw abortError();
        this.emit({ type: 'fallback', codec: decision.codec, error: String((error as Error)?.message ?? error) });
        fellBack = true;
        decision.path = 'ffmpeg';
        decision.reason = 'native-failed-fallback';
        decision.label = `${CODEC_BY_ID[decision.codec]?.label ?? 'Unknown'} · FFmpeg`;
      }
    }

    request.onStatus?.('ffmpeg');
    const wav = await this.ffmpeg.toWav(name, bytes, signal);
    if (signal?.aborted) throw abortError();
    const buffer = await raceAbort(this.decodeTarget.decodeAudioData(wav.buffer as ArrayBuffer), signal);
    const result: DecodedAudio = {
      buffer,
      decision,
      decodeMs: Math.round(performance.now() - started),
      fellBack,
    };
    request.onStatus?.('done');
    this.emit({ type: 'done', decision, decodeMs: result.decodeMs });
    return result;
  }

  /** Warms ffmpeg.wasm without decoding anything (the UI does this on demand). */
  async preload(signal?: AbortSignal): Promise<void> {
    await this.ffmpeg.load(signal);
  }

  dispose() {
    this.ffmpeg.dispose();
    this.listeners.clear();
  }
}

function raceAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}
