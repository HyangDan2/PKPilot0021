/**
 * Studio ⇄ Rendering Companion client (C-06).
 *
 * The Studio stays a web page: it prepares the project JSON, the settings and
 * the media folder path, and the companion on 127.0.0.1 does the FILE work
 * (FFmpeg, files, package). Pairing is one POST from an allowlisted origin, so a
 * person never copies a token by hand; every later call carries it.
 */

import type { ProjectState } from '../core/project/types';

export type CompanionPhase = 'pending' | 'preparing' | 'rendering' | 'encoding' | 'finalizing' | 'completed' | 'failed' | 'cancelled';

export interface CompanionProgress {
  phase: CompanionPhase;
  message: string;
  framesDone: number;
  framesTotal: number;
  fps: number;
  elapsedMs: number;
  remainingMs: number | null;
  outputBytes: number;
  speed: number;
  peakMemoryMb: number;
}

export interface CompanionJob {
  id: string;
  state: CompanionPhase;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  name: string;
  fileName: string;
  preset: string;
  progress: CompanionProgress;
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
  fallbacks: Array<{ from: string; to: string; reason: string }>;
}

export interface CompanionCapabilities {
  ok: boolean;
  version: string;
  platform: string;
  arch: string;
  node: string;
  tools: { ffmpeg: string | null; ffprobe: string | null; version: string; source: string };
  encoders: Array<{ id: string; label: string; kind: 'hardware' | 'software'; compiled: boolean; verified: boolean; error?: string; testDetail?: string }>;
  preferredEncoder: string | null;
  hwaccels: string[];
  presets: Array<{ id: string; label: string; width: number; height: number; fps: number; note: string }>;
  fonts: { registered: Array<{ family: string; files: number }>; count: number };
  outputRoots: string[];
}

export interface ExportSettings {
  outputDirectory: string;
  fileName: string;
  preset: string;
  width: number;
  height: number;
  fps: number;
  quality: 'high' | 'standard' | 'small';
  encoder: string;
  aspectPolicy: 'fit' | 'fill' | 'crop';
  youtubePackage: boolean;
  thumbnailTime: number | null;
  description: string;
  copyright: string;
}

export class CompanionClient {
  constructor(public baseUrl: string) {}

  private token: string | null = null;

  get connected(): boolean {
    return Boolean(this.token);
  }

  /** The paired token, for remembering the pairing across reloads. */
  get tokenValue(): string | null {
    return this.token;
  }

  setBase(url: string): void {
    this.baseUrl = url.replace(/\/$/, '');
  }

  async pair(): Promise<CompanionCapabilities> {
    const response = await fetch(`${this.baseUrl}/api/pair`, { method: 'POST', headers: { 'content-type': 'application/json' } });
    if (!response.ok) throw new Error(`companion refused pairing (${response.status})`);
    const body = (await response.json()) as { token: string };
    this.token = body.token;
    return this.capabilities();
  }

  /** Restores a token the page already paired with (stored per browser). */
  adoptToken(token: string): void {
    this.token = token;
  }

  private headers(): Record<string, string> {
    return { 'content-type': 'application/json', ...(this.token ? { 'x-ljoma-token': this.token } : {}) };
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await fetch(`${this.baseUrl}${path}`, { ...init, headers: { ...this.headers(), ...(init.headers ?? {}) } });
    const text = await response.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = { error: text };
    }
    if (!response.ok) {
      const message = (body as { error?: string })?.error ?? `companion error ${response.status}`;
      throw new Error(message);
    }
    return body as T;
  }

  capabilities(): Promise<CompanionCapabilities> {
    return this.request<CompanionCapabilities>('/api/capabilities');
  }

  health(): Promise<{ ok: boolean; version: string }> {
    return this.request('/api/health');
  }

  directories(path?: string): Promise<{ path: string; ok: boolean; reason?: string; roots: string[]; entries: Array<{ name: string; path: string }> }> {
    const query = path ? `?path=${encodeURIComponent(path)}` : '';
    return this.request(`/api/dirs${query}`);
  }

  mediaCheck(project: ProjectState, mediaDirectory: string): Promise<{ matched: number; missing: string[]; total: number }> {
    return this.request('/api/media-check', {
      method: 'POST',
      body: JSON.stringify({ project, mediaDirectory }),
    });
  }

  estimate(duration: number, settings: ExportSettings): Promise<{ bytes: number }> {
    return this.request('/api/estimate', {
      method: 'POST',
      body: JSON.stringify({ duration, width: settings.width, height: settings.height, fps: settings.fps, quality: settings.quality }),
    });
  }

  createJob(project: ProjectState, mediaDirectory: string, settings: ExportSettings): Promise<{ job: CompanionJob }> {
    return this.request('/api/jobs', {
      method: 'POST',
      body: JSON.stringify({ project, mediaDirectory, settings }),
    });
  }

  listJobs(): Promise<{ jobs: CompanionJob[] }> {
    return this.request('/api/jobs');
  }

  job(id: string): Promise<{ job: CompanionJob; log: Array<{ at: number; level: string; message: string }> }> {
    return this.request(`/api/jobs/${id}`);
  }

  cancel(id: string): Promise<{ job: CompanionJob }> {
    return this.request(`/api/jobs/${id}/cancel`, { method: 'POST' });
  }

  retry(id: string): Promise<{ job: CompanionJob }> {
    return this.request(`/api/jobs/${id}/retry`, { method: 'POST' });
  }

  fileUrl(jobId: string, name: string): string {
    return `${this.baseUrl}/api/jobs/${jobId}/file/${encodeURIComponent(name)}${this.token ? `?token=${encodeURIComponent(this.token)}` : ''}`;
  }

  /** Live job events; the callback returns nothing and the socket reconnects. */
  openEvents(onJob: (job: CompanionJob) => void, onLog: (entry: { jobId: string; level: string; message: string }) => void): () => void {
    if (!this.token) return () => undefined;
    const url = new URL(`${this.baseUrl.replace(/^http/, 'ws')}/ws`);
    url.searchParams.set('token', this.token);
    let socket: WebSocket | null = null;
    let closed = false;
    let retry = 0;
    const connect = () => {
      if (closed) return;
      socket = new WebSocket(url.toString());
      socket.onmessage = (event) => {
        try {
          const message = JSON.parse(String(event.data)) as { type: string; job?: CompanionJob; jobId?: string; level?: string; message?: string };
          if (message.type === 'job' && message.job) onJob(message.job);
          if (message.type === 'log' && message.jobId) onLog({ jobId: message.jobId, level: message.level ?? 'info', message: message.message ?? '' });
        } catch {
          /* ignore malformed frames */
        }
      };
      socket.onclose = () => {
        if (closed) return;
        retry = Math.min(10_000, 500 * 2 ** Math.min(5, retry++));
        setTimeout(connect, retry);
      };
      socket.onerror = () => socket?.close();
    };
    connect();
    return () => {
      closed = true;
      socket?.close();
    };
  }
}

export const COMPANION_STORAGE = { url: 'ljoma.companion.url', token: 'ljoma.companion.token' };

export function defaultCompanionUrl(): string {
  const fromQuery = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('companion') : null;
  if (fromQuery) return fromQuery.replace(/\/$/, '');
  try {
    const stored = localStorage.getItem(COMPANION_STORAGE.url);
    if (stored) return stored.replace(/\/$/, '');
  } catch {
    /* private mode */
  }
  return 'http://127.0.0.1:8765';
}
