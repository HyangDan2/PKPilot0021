/**
 * Render job management (C-05).
 *
 * The Studio sees a job through its whole life: Pending → Preparing → Rendering
 * → Encoding → Finalizing → Completed | Failed | Cancelled, with the numbers a
 * person needs while waiting (frames, speed, ETA, output size) and two controls
 * (cancel, retry). A job's state only moves here, next to the process it
 * describes, so "Cancelled" always means the FFmpeg child is gone.
 */

import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { normalizeSettings, RenderRunner, type ExportRequest, type RenderProgress, type RenderResult, RenderError, type RendererEnvironment } from './render';

export interface JobLogLine {
  at: number;
  level: 'info' | 'warn' | 'error';
  message: string;
}

export interface JobRecord {
  id: string;
  state: RenderProgress['phase'];
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  request: ExportRequest;
  progress: RenderProgress;
  result: RenderResult | null;
  log: JobLogLine[];
  attempts: number;
  retryOf: string | null;
  outputPath: string | null;
  error: string | null;
}

export interface JobSummary {
  id: string;
  state: JobRecord['state'];
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  name: string;
  fileName: string;
  preset: string;
  progress: RenderProgress;
  outputPath: string | null;
  error: string | null;
  warnings: string[];
  attempts: number;
  retryOf: string | null;
  encoder: string | null;
  frames: number;
  durationSeconds: number;
  totalMs: number;
  peakMemoryMb: number;
  cpuMs: number;
  fallbacks: RenderResult['fallbacks'];
}

const initialProgress = (): RenderProgress => ({
  phase: 'pending',
  message: 'Queued',
  framesDone: 0,
  framesTotal: 0,
  fps: 0,
  elapsedMs: 0,
  remainingMs: null,
  outputBytes: 0,
  speed: 0,
  peakMemoryMb: 0,
});

export class JobManager extends EventEmitter {
  private jobs = new Map<string, JobRecord>();
  private queue: string[] = [];
  private running: string | null = null;
  private runner: RenderRunner | null = null;

  constructor(
    private readonly env: RendererEnvironment,
    private readonly maxConcurrent = 1,
  ) {
    super();
  }

  create(request: ExportRequest, options: { retryOf?: string; attempts?: number } = {}): JobRecord {
    const settings = normalizeSettings(request.settings);
    const id = `job_${Date.now().toString(36)}_${randomUUID().slice(0, 6)}`;
    const record: JobRecord = {
      id,
      state: 'pending',
      createdAt: Date.now(),
      startedAt: null,
      finishedAt: null,
      request: { ...request, settings },
      progress: initialProgress(),
      result: null,
      log: [],
      attempts: options.attempts ?? 0,
      retryOf: options.retryOf ?? null,
      outputPath: null,
      error: null,
    };
    this.jobs.set(id, record);
    this.queue.push(id);
    this.log(id, 'info', `job queued (${request.project.tracks.length} tracks, ${settings.width}x${settings.height}@${settings.fps})`);
    this.emitChange(record);
    void this.pump();
    return record;
  }

  private async pump(): Promise<void> {
    if (this.running) return;
    if ((this.running ? 1 : 0) >= this.maxConcurrent) return;
    const next = this.queue.shift();
    if (!next) return;
    const record = this.jobs.get(next);
    if (!record) {
      void this.pump();
      return;
    }
    this.running = next;
    record.state = 'preparing';
    record.startedAt = Date.now();
    record.progress = { ...record.progress, phase: 'preparing', message: 'Starting' };
    this.emitChange(record);
    try {
      this.runner = new RenderRunner(this.env);
      const result = await this.runner.run(record.request, {
        jobId: record.id,
        onProgress: (progress) => {
          record.progress = progress;
          this.emitChange(record);
        },
        onWarning: (message) => this.log(record.id, 'warn', message),
        isCancelled: () => record.state === 'cancelled',
      });
      record.result = result;
      record.outputPath = result.outputPath;
      record.state = result.phase;
      record.error = result.error;
      for (const warning of result.warnings) this.log(record.id, 'warn', warning);
      if (result.video) {
        this.log(
          record.id,
          'info',
          `background video: ${result.video.codec ?? 'unknown'} ${result.video.duration.toFixed(2)}s decoded at ${result.video.decodeWidth}x${result.video.decodeHeight}; ${result.video.restarts} decoder start(s), ${result.video.framesRead} frame(s) read, ${result.video.framesReused} reused, peak buffer ${(result.video.peakBufferedBytes / 1048576).toFixed(1)} MB`,
        );
      }
      for (const fallback of result.fallbacks) this.log(record.id, 'warn', `encoder fallback ${fallback.from} → ${fallback.to}: ${fallback.reason}`);
      if (result.phase === 'failed') this.log(record.id, 'error', result.error ?? 'render failed');
      else this.log(record.id, 'info', `job ${result.phase} in ${(result.totalMs / 1000).toFixed(1)}s`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      record.state = 'failed';
      record.error = message;
      this.log(record.id, 'error', message);
      if (error instanceof RenderError) record.progress = { ...record.progress, phase: 'failed', message };
    } finally {
      record.finishedAt = Date.now();
      this.running = null;
      this.runner = null;
      this.emitChange(record);
      void this.pump();
    }
  }

  cancel(id: string): JobRecord | null {
    const record = this.jobs.get(id);
    if (!record) return null;
    if (record.state === 'completed' || record.state === 'failed' || record.state === 'cancelled') return record;
    record.state = 'cancelled';
    record.progress = { ...record.progress, phase: 'cancelled', message: 'Cancelling' };
    this.log(id, 'warn', 'cancel requested');
    if (this.running === id) this.runner?.abort();
    else this.queue = this.queue.filter((entry) => entry !== id);
    this.emitChange(record);
    return record;
  }

  retry(id: string): JobRecord | null {
    const record = this.jobs.get(id);
    if (!record) return null;
    if (record.state !== 'failed' && record.state !== 'cancelled') return null;
    return this.create(record.request, { retryOf: id, attempts: record.attempts + 1 });
  }

  get(id: string): JobRecord | null {
    return this.jobs.get(id) ?? null;
  }

  list(): JobRecord[] {
    return [...this.jobs.values()].sort((a, b) => b.createdAt - a.createdAt);
  }

  summary(record: JobRecord): JobSummary {
    const result = record.result;
    return {
      id: record.id,
      state: record.state,
      createdAt: record.createdAt,
      startedAt: record.startedAt,
      finishedAt: record.finishedAt,
      name: record.request.project.name,
      fileName: record.request.settings.fileName,
      preset: record.request.settings.preset,
      progress: record.progress,
      outputPath: record.outputPath,
      error: record.error,
      warnings: result?.warnings ?? [],
      attempts: record.attempts,
      retryOf: record.retryOf,
      encoder: result?.encoder ?? null,
      frames: result?.frames ?? record.progress.framesDone,
      durationSeconds: result?.durationSeconds ?? 0,
      totalMs: result?.totalMs ?? 0,
      peakMemoryMb: result?.peakMemoryMb ?? record.progress.peakMemoryMb,
      cpuMs: result?.cpuMs ?? 0,
      fallbacks: result?.fallbacks ?? [],
    };
  }

  log(id: string, level: JobLogLine['level'], message: string): void {
    const record = this.jobs.get(id);
    if (!record) return;
    record.log.push({ at: Date.now(), level, message });
    if (record.log.length > 400) record.log.splice(0, record.log.length - 400);
    this.emit('log', { jobId: id, level, message });
  }

  private emitChange(record: JobRecord): void {
    this.emit('job', this.summary(record));
  }
}
