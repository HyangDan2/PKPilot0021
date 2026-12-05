import { gainCurve, type GainSpec } from './gains';
import { analyzeAnalyser, type AnalysisSource } from '../visualizer/fft';

export interface EngineClip {
  id: string;
  buffer: AudioBuffer;
  /** Master-timeline seconds. */
  start: number;
  end: number;
  trimStart: number;
  span: number;
  gain: GainSpec;
}

/**
 * The transport has one state at any moment (FIX-05).
 *
 *   idle    nothing loaded, or a project with no audio
 *   loading a play request is being prepared (context resume, buffers)
 *   ready   loaded, stopped at a position
 *   playing the clock is running
 *   paused  stopped by the person, keeps the position
 *   ended   the last sample of the timeline was played to its end
 *   error   playback could not start/continue; `error` says why
 *
 * The previous engine only knew playing/not-playing, so a suspended
 * AudioContext, a missing buffer and the end of the timeline were all reported
 * as "paused" — the Play button silently did nothing and the stage went black
 * at the end. Every transition below is explicit and observable.
 */
export type EngineState = 'idle' | 'loading' | 'ready' | 'playing' | 'paused' | 'ended' | 'error';

/** Why a play request failed, in the words the transport shows. */
export type EngineErrorCode = 'empty' | 'unsupported' | 'suspended' | 'schedule';

export const ENGINE_ERROR_TEXT: Record<EngineErrorCode, string> = {
  empty: '재생할 음원이 없습니다. Media에서 음원을 추가하세요.',
  unsupported: '이 브라우저에서는 오디오 재생을 사용할 수 없습니다.',
  suspended: '브라우저가 소리를 잠갔습니다. 화면을 한 번 누른 뒤 다시 시도하세요.',
  schedule: '오디오 출력을 준비하지 못했습니다. 다시 시도하세요.',
};

export interface EngineStatus {
  state: EngineState;
  /** Human-readable reason when `state` is `error`. */
  error: string | null;
  /** Seconds of the timeline; 0 when the project has no audio. */
  duration: number;
}

/**
 * Web Audio playback of the project timeline.
 *
 * The audio clock is the master clock: the transport reads `time()` from
 * `AudioContext.currentTime`, so the preview, the timeline playhead and the
 * visualizer never drift apart. All clips from the seek point are scheduled up
 * front with their own gain curves; a seek rebuilds that schedule.
 */
export class PlaybackEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private clips: EngineClip[] = [];
  private total = 0;
  private nodes: Array<{ source: AudioBufferSourceNode; gain: GainNode }> = [];
  private playing = false;
  private anchorTimeline = 0;
  private anchorCtx = 0;
  private volume = 1;
  private muted = false;
  private fftSize = 2048;
  private smoothing = 0.72;
  private endTimer: ReturnType<typeof setTimeout> | null = null;
  private freqBytes = new Uint8Array(0);
  private timeBytes = new Uint8Array(0);
  private factory: () => AudioContext;
  /** Guards async resumes: a pause/unload during `resume()` wins. */
  private token = 0;
  private stateValue: EngineState = 'idle';
  private errorValue: string | null = null;

  onEnded: (() => void) | null = null;
  onState: ((status: EngineStatus) => void) | null = null;

  constructor(factory?: () => AudioContext) {
    this.factory =
      factory ??
      (() =>
        new AudioContext({
          latencyHint: 'playback',
        }));
  }

  get context(): AudioContext | null {
    return this.ctx;
  }

  get state(): EngineState {
    return this.stateValue;
  }

  get error(): string | null {
    return this.errorValue;
  }

  get isPlaying(): boolean {
    return this.stateValue === 'playing';
  }

  get duration(): number {
    return this.total;
  }

  status(): EngineStatus {
    return { state: this.stateValue, error: this.errorValue, duration: this.total };
  }

  private setState(state: EngineState, error: string | null = null): void {
    if (state === this.stateValue && error === this.errorValue) return;
    this.stateValue = state;
    this.errorValue = error;
    this.onState?.(this.status());
  }

  private fail(code: EngineErrorCode): false {
    this.playing = false;
    this.stopNodes();
    if (this.endTimer) {
      clearTimeout(this.endTimer);
      this.endTimer = null;
    }
    this.setState('error', ENGINE_ERROR_TEXT[code]);
    return false;
  }

  /** Creates the context on first use; must be reached from a user gesture. */
  ensure(): AudioContext | null {
    if (this.ctx) return this.ctx;
    if (typeof AudioContext === 'undefined') return null;
    try {
      this.ctx = this.factory();
    } catch {
      return null;
    }
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : this.volume;
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = this.fftSize;
    this.analyser.smoothingTimeConstant = this.smoothing;
    this.master.connect(this.analyser);
    this.analyser.connect(this.ctx.destination);
    this.resizeAnalyserBuffers();
    return this.ctx;
  }

  private resizeAnalyserBuffers(): void {
    if (!this.analyser) return;
    this.freqBytes = new Uint8Array(this.analyser.frequencyBinCount);
    this.timeBytes = new Uint8Array(this.analyser.fftSize);
  }

  /**
   * Installs a new timeline. The caller decides what happens to the transport
   * (a playlist edit pauses and resumes); this only guarantees that no node
   * from the previous timeline survives and that the state reflects the clips.
   */
  load(clips: EngineClip[], total: number): void {
    this.token += 1;
    this.stopNodes();
    if (this.endTimer) {
      clearTimeout(this.endTimer);
      this.endTimer = null;
    }
    this.playing = false;
    this.clips = clips.filter((clip) => clip.end > clip.start + 0.001 && clip.buffer.duration > 0);
    this.total = Math.max(0, total);
    if (this.anchorTimeline > this.total) this.anchorTimeline = this.total;
    this.setState(this.total > 0 ? (this.anchorTimeline > 0 ? 'paused' : 'ready') : 'idle');
  }

  /**
   * Starts (or resumes) playback. Returns false when the transport could not
   * start, and leaves `state`/`error` describing why — the Play button is never
   * silently dead (FIX-10).
   */
  async play(from?: number): Promise<boolean> {
    if (this.total <= 0 || !this.clips.length) return this.fail('empty');
    this.token += 1;
    const token = this.token;
    this.setState('loading');

    const ctx = this.ensure();
    if (!ctx) return this.fail('unsupported');
    try {
      // iOS also reports 'interrupted' (a call, Siri) which resume() clears.
      if (ctx.state !== 'running') await ctx.resume();
    } catch {
      return this.fail('suspended');
    }
    if (token !== this.token) return false;
    if (ctx.state !== 'running') return this.fail('suspended');

    let start = Math.max(0, Math.min(this.total, from ?? this.anchorTimeline));
    // At the very end, Play means "from the top" on every player people know.
    if (start >= this.total - 0.02) start = 0;

    this.stopNodes();
    this.playing = true;
    try {
      this.scheduleFrom(start);
    } catch {
      this.playing = false;
      return this.fail('schedule');
    }
    this.setState('playing');
    this.armEndTimer();
    return true;
  }

  pause(): void {
    this.token += 1;
    if (this.stateValue === 'playing') this.anchorTimeline = this.time();
    this.playing = false;
    this.stopNodes();
    if (this.endTimer) {
      clearTimeout(this.endTimer);
      this.endTimer = null;
    }
    if (this.stateValue === 'idle' || this.stateValue === 'error') return;
    this.setState(this.anchorTimeline > 0 ? 'paused' : 'ready');
  }

  toggle(): Promise<boolean> {
    if (this.playing) {
      this.pause();
      return Promise.resolve(false);
    }
    return this.play();
  }

  seek(time: number): void {
    const target = Math.max(0, Math.min(this.total, Number.isFinite(time) ? time : 0));
    if (this.playing) {
      this.stopNodes();
      this.anchorTimeline = target;
      this.scheduleFrom(target);
      this.armEndTimer();
      return;
    }
    this.anchorTimeline = target;
    if (this.stateValue === 'ended' || this.stateValue === 'error') {
      this.setState(this.total > 0 ? 'ready' : 'idle');
    }
  }

  stop(): void {
    this.pause();
    this.anchorTimeline = 0;
    if (this.total > 0) this.setState('ready');
  }

  time(): number {
    if (!this.playing || !this.ctx) return this.anchorTimeline;
    const elapsed = this.ctx.currentTime - this.anchorCtx;
    return Math.max(0, Math.min(this.total, this.anchorTimeline + Math.max(0, elapsed)));
  }

  setVolume(value: number): void {
    this.volume = Math.min(1, Math.max(0, value));
    if (this.master) this.master.gain.value = this.muted ? 0 : this.volume;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.master) this.master.gain.value = muted ? 0 : this.volume;
  }

  setFftSize(size: number): void {
    this.fftSize = size;
    if (this.analyser) {
      this.analyser.fftSize = size;
      this.resizeAnalyserBuffers();
    }
  }

  setSmoothing(value: number): void {
    this.smoothing = Math.min(0.95, Math.max(0, value));
    if (this.analyser) this.analyser.smoothingTimeConstant = this.smoothing;
  }

  /** Live analyser data, or null before the context exists. */
  frameSource(): AnalysisSource | null {
    if (!this.analyser || !this.ctx) return null;
    if (this.freqBytes.length !== this.analyser.frequencyBinCount) this.resizeAnalyserBuffers();
    if (this.ctx.state !== 'running') return null;
    return analyzeAnalyser(this.analyser, this.freqBytes, this.timeBytes);
  }

  private scheduleFrom(from: number): void {
    if (!this.ctx || !this.master) return;
    const at = this.ctx.currentTime + 0.04;
    this.anchorCtx = at;
    this.anchorTimeline = from;

    for (const clip of this.clips) {
      if (clip.end <= from + 0.001) continue;
      const clipStart = Math.max(from, clip.start);
      const duration = clip.end - clipStart;
      if (duration <= 0.001) continue;
      const when = at + Math.max(0, clip.start - from);
      const localStart = Math.max(0, clipStart - clip.start);
      const offsetInBuffer = clip.trimStart + localStart;
      const maxDuration = Math.max(0.001, clip.buffer.duration - offsetInBuffer);
      const playDuration = Math.min(duration, maxDuration);

      const source = this.ctx.createBufferSource();
      source.buffer = clip.buffer;
      const gain = this.ctx.createGain();
      const curve = gainCurve(clip.gain, localStart, playDuration, 96);
      gain.gain.setValueCurveAtTime(curve, when, playDuration);
      source.connect(gain);
      gain.connect(this.master);
      try {
        source.start(when, offsetInBuffer, playDuration);
      } catch {
        continue;
      }
      const entry = { source, gain };
      this.nodes.push(entry);
      source.onended = () => {
        try {
          gain.disconnect();
        } catch {
          /* already gone */
        }
        this.nodes = this.nodes.filter((node) => node !== entry);
      };
    }
  }

  private stopNodes(): void {
    for (const { source, gain } of this.nodes) {
      try {
        source.onended = null;
        source.stop();
        source.disconnect();
        gain.disconnect();
      } catch {
        /* already stopped */
      }
    }
    this.nodes = [];
  }

  private armEndTimer(): void {
    if (this.endTimer) clearTimeout(this.endTimer);
    const remaining = Math.max(0, this.total - this.anchorTimeline);
    const token = this.token;
    this.endTimer = setTimeout(() => {
      this.endTimer = null;
      if (token !== this.token) return;
      this.anchorTimeline = this.total;
      this.playing = false;
      this.stopNodes();
      this.setState('ended');
      this.onEnded?.();
    }, remaining * 1000 + 120);
  }

  dispose(): void {
    this.token += 1;
    this.pause();
    this.stopNodes();
    try {
      this.analyser?.disconnect();
      this.master?.disconnect();
      void this.ctx?.close();
    } catch {
      /* context already closed */
    }
    this.ctx = null;
    this.master = null;
    this.analyser = null;
    this.stateValue = 'idle';
    this.errorValue = null;
  }
}
