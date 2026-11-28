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

export type EngineState = 'idle' | 'playing' | 'paused';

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
  onEnded: (() => void) | null = null;
  onState: ((state: EngineState) => void) | null = null;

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
    if (!this.playing) return this.anchorTimeline > 0 ? 'paused' : 'idle';
    return 'playing';
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  get duration(): number {
    return this.total;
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

  load(clips: EngineClip[], total: number): void {
    this.stopNodes();
    this.clips = clips.filter((clip) => clip.end > clip.start + 0.001 && clip.buffer.duration > 0);
    this.total = Math.max(0, total);
    if (this.anchorTimeline > this.total) this.anchorTimeline = this.total;
  }

  async play(from?: number): Promise<boolean> {
    const ctx = this.ensure();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        return false;
      }
    }
    const start = Math.max(0, Math.min(this.total, from ?? this.anchorTimeline));
    if (this.total <= 0) return false;
    if (start >= this.total - 0.01) this.anchorTimeline = 0;
    this.stopNodes();
    this.playing = true;
    this.scheduleFrom(this.anchorTimeline === this.total ? 0 : start);
    this.onState?.('playing');
    this.armEndTimer();
    return true;
  }

  pause(): void {
    if (this.playing) this.anchorTimeline = this.time();
    this.playing = false;
    this.stopNodes();
    if (this.endTimer) {
      clearTimeout(this.endTimer);
      this.endTimer = null;
    }
    this.onState?.('paused');
  }

  toggle(): Promise<boolean> {
    if (this.playing) {
      this.pause();
      return Promise.resolve(false);
    }
    return this.play();
  }

  seek(time: number): void {
    const target = Math.max(0, Math.min(this.total, time));
    if (this.playing) {
      this.stopNodes();
      this.anchorTimeline = target;
      this.scheduleFrom(target);
      this.armEndTimer();
    } else {
      this.anchorTimeline = target;
    }
  }

  stop(): void {
    this.pause();
    this.anchorTimeline = 0;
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
    this.endTimer = setTimeout(() => {
      this.anchorTimeline = this.total;
      this.playing = false;
      this.stopNodes();
      this.onState?.('idle');
      this.onEnded?.();
    }, remaining * 1000 + 120);
  }

  dispose(): void {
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
  }
}
