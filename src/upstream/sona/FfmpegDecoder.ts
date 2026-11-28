/**
 * ffmpeg.wasm loader — the escape hatch for codecs the browser refuses.
 *
 * The core (~32 MB wasm) is loaded lazily, only when a track actually needs it,
 * and the loader prefers a copy shipped beside the app (`/ffmpeg-core/`) before
 * the public CDN. Aborting a decode terminates the worker outright, which is the
 * only reliable way to interrupt ffmpeg.wasm, and the next decode boots a fresh
 * instance so a terminated worker never poisons later playback.
 */

export interface FfmpegOptions {
  /** Folder that may contain ffmpeg-core.js / ffmpeg-core.wasm (ESM build). */
  localCoreBase?: string;
  /** CDN fallback, version-pinned. */
  cdnCoreBase?: string;
  /** Extra CLI arguments inserted before the output file. */
  sampleRate?: number;
  channels?: number;
}

export type FfmpegStatus = 'idle' | 'loading' | 'ready' | 'failed';

interface FFmpegLike {
  loaded: boolean;
  load(config: Record<string, unknown>): Promise<void>;
  writeFile(name: string, data: Uint8Array): Promise<boolean>;
  readFile(name: string): Promise<Uint8Array | string>;
  deleteFile(name: string): Promise<boolean>;
  exec(args: string[]): Promise<number>;
  terminate(): void;
  on(event: string, handler: (payload: unknown) => void): void;
}

export class FfmpegDecoder {
  private instance: FFmpegLike | null = null;
  private loading: Promise<FFmpegLike> | null = null;
  private status: FfmpegStatus = 'idle';
  private errorText: string | null = null;
  private listeners = new Map<string, Set<(payload: unknown) => void>>();
  private options: FfmpegOptions;

  constructor(options: FfmpegOptions = {}) {
    this.options = options;
  }

  get state(): FfmpegStatus {
    return this.status;
  }

  get lastError(): string | null {
    return this.errorText;
  }

  get ready(): boolean {
    return this.status === 'ready' && this.instance != null;
  }

  on(event: 'status' | 'log', handler: (payload: unknown) => void): () => void {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(handler);
    return () => this.listeners.get(event)?.delete(handler);
  }

  private emit(event: string, payload: unknown) {
    this.listeners.get(event)?.forEach((handler) => {
      try {
        handler(payload);
      } catch {
        /* a listener must never break the decoder */
      }
    });
  }

  private setStatus(next: FfmpegStatus, error: string | null = null) {
    this.status = next;
    this.errorText = error;
    this.emit('status', { status: next, error });
  }

  /**
   * Where the core comes from. A host that ships its own copy declares it with
   * `window.__HLJOM_FFMPEG_CORE__ = '/PKPilot0016/ffmpeg-core/'` (or the
   * `localCoreBase` option); otherwise the pinned ESM build on unpkg is used.
   * We do not probe for a local copy: a missing probe would put a 404 in the
   * console on every first ffmpeg track.
   */
  private coreCandidates(): string[] {
    const declared =
      this.options.localCoreBase ??
      (window as unknown as { __HLJOM_FFMPEG_CORE__?: string }).__HLJOM_FFMPEG_CORE__;
    const cdn = this.options.cdnCoreBase ?? 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm/';
    const bases = declared ? [declared.endsWith('/') ? declared : `${declared}/`] : [];
    bases.push(cdn.endsWith('/') ? cdn : `${cdn}/`);
    return bases;
  }

  /** Boots ffmpeg.wasm once; concurrent callers share the same promise. */
  async load(signal?: AbortSignal): Promise<FFmpegLike> {
    if (this.instance && this.ready) return this.instance;
    if (this.loading) return this.loading;

    this.setStatus('loading');
    const attempt = (async () => {
      const { FFmpeg } = await import('@ffmpeg/ffmpeg');
      const { toBlobURL } = await import('@ffmpeg/util');
      let lastError: unknown = null;

      for (const base of this.coreCandidates()) {
        if (signal?.aborted) throw abortError();
        const ffmpeg = new FFmpeg() as unknown as FFmpegLike;
        ffmpeg.on('log', (payload) => this.emit('log', (payload as { message: string }).message));
        try {
          const coreURL = await withTimeout(
            toBlobURL(`${base}ffmpeg-core.js`, 'text/javascript'),
            90000,
            'ffmpeg core script',
          );
          const wasmURL = await withTimeout(
            toBlobURL(`${base}ffmpeg-core.wasm`, 'application/wasm', undefined),
            180000,
            'ffmpeg core wasm',
          );
          await withTimeout(ffmpeg.load({ coreURL, wasmURL }), 60000, 'ffmpeg boot');
          if (signal?.aborted) {
            ffmpeg.terminate();
            throw abortError();
          }
          this.instance = ffmpeg;
          this.setStatus('ready');
          return ffmpeg;
        } catch (error) {
          lastError = error;
          try {
            ffmpeg.terminate();
          } catch {
            /* already gone */
          }
          if (signal?.aborted) throw abortError();
        }
      }
      const reason = String((lastError as Error)?.message ?? lastError);
      this.setStatus('failed', reason);
      console.warn('[hljom] ffmpeg.wasm could not start:', reason);
      throw lastError instanceof Error ? lastError : new Error('ffmpeg.wasm could not be loaded');
    })();

    this.loading = attempt;
    try {
      return await attempt;
    } finally {
      this.loading = null;
    }
  }

  /**
   * Decodes any input to 16-bit stereo WAV bytes with ffmpeg.wasm.
   * Cancellation terminates the worker (the only real interrupt) and resets
   * the instance so the next call boots clean.
   */
  async toWav(fileName: string, data: Uint8Array, signal?: AbortSignal): Promise<Uint8Array> {
    const ffmpeg = await this.load(signal);
    const input = `in_${Date.now()}.${fileName.split('.').pop() || 'bin'}`;
    const output = `out_${Date.now()}.wav`;
    const onAbort = () => {
      try {
        ffmpeg.terminate();
      } catch {
        /* ignore */
      }
      this.instance = null;
      this.setStatus('idle');
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      await ffmpeg.writeFile(input, data);
      const args = ['-hide_banner', '-y', '-i', input, '-vn'];
      if (this.options.sampleRate) args.push('-ar', String(this.options.sampleRate));
      if (this.options.channels) args.push('-ac', String(this.options.channels));
      args.push('-c:a', 'pcm_s16le', output);
      const code = await ffmpeg.exec(args);
      if (code !== 0) throw new Error(`ffmpeg exited with code ${code}`);
      if (signal?.aborted) throw abortError();
      const result = await ffmpeg.readFile(output);
      const bytes = typeof result === 'string' ? new TextEncoder().encode(result) : result;
      // Free the wasm FS entries immediately; the big wasm heap stays warm.
      await ffmpeg.deleteFile(input).catch(() => false);
      await ffmpeg.deleteFile(output).catch(() => false);
      return bytes;
    } finally {
      signal?.removeEventListener('abort', onAbort);
      if (signal?.aborted) {
        try {
          ffmpeg.terminate();
        } catch {
          /* ignore */
        }
        this.instance = null;
        this.setStatus('idle');
      }
    }
  }

  /** Releases the worker and the wasm heap. */
  dispose() {
    try {
      this.instance?.terminate();
    } catch {
      /* ignore */
    }
    this.instance = null;
    this.setStatus('idle');
  }
}

export function abortError(): DOMException {
  return new DOMException('Aborted', 'AbortError');
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException ? error.name === 'AbortError' : (error as Error)?.name === 'AbortError';
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
