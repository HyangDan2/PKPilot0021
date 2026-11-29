/**
 * The local Rendering Companion server (C-01).
 *
 * Rules it enforces, in order:
 *  - it only ever binds to a loopback address;
 *  - a browser request is accepted only from an allowlisted Origin, and must
 *    carry the session token; a request without an Origin (the CLI, curl) must
 *    still carry the token;
 *  - a job request is data (project JSON + enumerated settings), never a command:
 *    every value is validated before it reaches FFmpeg;
 *  - exports are written only inside configured roots.
 */

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { createReadStream, statSync } from 'node:fs';
import { WebSocketServer, type WebSocket } from 'ws';
import { isAllowedReadPath, isSafeFileName, isWritableOutputPath, safeMediaName, type CompanionConfig } from './config';
import { buildEnvironment, estimateOutputBytes, EXPORT_PRESETS, RenderError, type ExportRequest, type RendererEnvironment } from './render';
import { JobManager, type JobSummary } from './jobs';
import { listDirectories } from './ffmpeg';
import { registerFonts } from './canvas';
import { buildChapters } from './ytpackage';
import { buildTimeline } from '../../src/core/audio/timeline';
import { parseProject, PROJECT_SCHEMA_VERSION } from '../../src/core/project/types';
import { APP_INFO } from '../../src/core/appInfo';

export const COMPANION_VERSION = APP_INFO.version;

export interface ServerOptions {
  config: CompanionConfig;
  env?: RendererEnvironment;
  onLog?: (line: string) => void;
}

export interface CompanionServer {
  config: CompanionConfig;
  jobs: JobManager;
  close(): Promise<void>;
  port: number;
}

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

/** Loads the persistent token, creating it on first run (mode 0600). */
export function loadOrCreateToken(path = join(homedir(), '.ljoma', 'companion.json')): string {
  try {
    if (existsSync(path)) {
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as { token?: string };
      if (parsed.token && parsed.token.length >= 32) return parsed.token;
    }
  } catch {
    /* regenerate */
  }
  const token = randomBytes(32).toString('hex');
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, JSON.stringify({ token, createdAt: new Date().toISOString() }, null, 2), { mode: 0o600 });
    chmodSync(path, 0o600);
  } catch {
    /* a read-only home still works, the token just does not survive a restart */
  }
  return token;
}

function tokenMatches(provided: string | undefined, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = createHash('sha256').update(provided).digest();
  const b = createHash('sha256').update(expected).digest();
  return a.length === b.length && timingSafeEqual(a, b);
}

function json(response: ServerResponse, status: number, body: unknown, origin?: string | null): void {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
    ...SAFETY_HEADERS,
    ...(origin ? corsHeaders(origin) : {}),
  });
  response.end(payload);
}

function corsHeaders(origin: string): Record<string, string> {
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-headers': 'content-type, x-ljoma-token',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-max-age': '600',
    vary: 'origin',
  };
}

/** Headers every response carries, so a browser never sniffs or frames it. */
const SAFETY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
};

async function readJson(request: IncomingMessage, limitBytes = 96 * 1024 * 1024): Promise<unknown> {
  return new Promise((resolvePromise, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limitBytes) {
        reject(new Error('request body is too large'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      if (!size) return resolvePromise(null);
      try {
        resolvePromise(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('request body is not valid JSON'));
      }
    });
    request.on('error', reject);
  });
}

/** Validates the request shape before any work starts. */
export function validateExportRequest(payload: unknown, config?: CompanionConfig): ExportRequest {
  if (!payload || typeof payload !== 'object') throw new RenderError('request body must be an object', 'bad-request');
  const body = payload as Partial<ExportRequest> & { project?: unknown; settings?: unknown };
  const projectReport = parseProject(typeof body.project === 'string' ? body.project : JSON.stringify(body.project));
  if (!projectReport.project) throw new RenderError(`project rejected: ${projectReport.error}`, 'bad-project');
  if (!projectReport.project.tracks.length) throw new RenderError('project has no tracks', 'bad-project');
  const settings = body.settings as ExportRequest['settings'];
  if (!settings || typeof settings !== 'object') throw new RenderError('settings are missing', 'bad-request');
  if (typeof body.mediaDirectory !== 'string' || !body.mediaDirectory) throw new RenderError('mediaDirectory is missing', 'bad-request');
  if (!isSafeFileName(settings.fileName ?? '')) throw new RenderError('fileName is not a safe file name', 'bad-file-name');
  // A reused segment mix is a path, so it is only honoured inside the
  // companion's own scratch space or an export root (D-04, arbitrary read).
  if (settings.mixPath) {
    if (!config) throw new RenderError('mixPath cannot be accepted here', 'bad-mix');
    const mix = isAllowedReadPath(settings.mixPath, config);
    if (!mix.ok) throw new RenderError(`mixPath refused: ${mix.reason}`, 'bad-mix');
    settings.mixPath = mix.path!;
  }
  const mediaFiles: Record<string, string> = {};
  if (typeof body.mediaFiles === 'object' && body.mediaFiles) {
    // An explicit path must still sit inside the folder the person chose.
    const directory = resolve(body.mediaDirectory);
    for (const [id, file] of Object.entries(body.mediaFiles as Record<string, string>)) {
      if (typeof file !== 'string' || !isAbsolute(file)) continue;
      const target = resolve(file);
      const rel = relative(directory, target);
      if (rel && !rel.startsWith('..') && !isAbsolute(rel) && safeMediaName(target)) mediaFiles[id] = target;
    }
  }
  return {
    project: projectReport.project,
    mediaDirectory: body.mediaDirectory,
    mediaFiles,
    settings: {
      ...settings,
      description: typeof settings.description === 'string' ? settings.description.slice(0, 4000) : '',
      copyright: typeof settings.copyright === 'string' ? settings.copyright.slice(0, 500) : '',
      thumbnailTime: Number.isFinite(settings.thumbnailTime as number) ? Number(settings.thumbnailTime) : null,
    },
  };
}

export async function startServer(options: ServerOptions): Promise<CompanionServer> {
  const { config } = options;
  const log = options.onLog ?? (() => undefined);
  if (!LOOPBACK.has(config.host)) {
    throw new Error(`refusing to bind ${config.host}: the companion listens on loopback only (127.0.0.1)`);
  }
  if (!config.token) config.token = loadOrCreateToken();

  const env = options.env ?? (await buildEnvironment(config));
  const jobs = new JobManager(env, config.maxConcurrentJobs);
  const fontReport = registerFonts(config.fontDirs);
  const sockets = new Set<WebSocket>();

  const capabilities = () => ({
    ok: true,
    version: COMPANION_VERSION,
    schemaVersion: PROJECT_SCHEMA_VERSION,
    platform: process.platform,
    arch: process.arch,
    node: process.version,
    tools: {
      ffmpeg: env.tools.ffmpeg,
      ffprobe: env.tools.ffprobe,
      version: env.tools.version,
      source: env.tools.source,
    },
    encoders: env.capabilities.encoders,
    preferredEncoder: env.capabilities.preferred,
    hwaccels: env.capabilities.hwaccels,
    probedAt: env.capabilities.probedAt,
    presets: EXPORT_PRESETS,
    fonts: { registered: fontReport.registered, count: fontReport.families.length },
    outputRoots: config.outputRoots,
    tempDir: config.tempDir,
    maxConcurrentJobs: config.maxConcurrentJobs,
  });

  const originAllowed = (origin: string | undefined): boolean => !origin || config.allowedOrigins.includes(origin);

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', `http://${config.host}:${config.port}`);
    const origin = request.headers.origin as string | undefined;
    const token = (request.headers['x-ljoma-token'] as string | undefined) ?? url.searchParams.get('token') ?? undefined;

    if (request.method === 'OPTIONS') {
      if (!originAllowed(origin)) return json(response, 403, { error: 'origin not allowed' }, null);
      response.writeHead(204, { ...(origin ? corsHeaders(origin) : {}), 'access-control-allow-headers': 'content-type, x-ljoma-token' });
      return response.end();
    }
    if (!originAllowed(origin)) return json(response, 403, { error: `origin ${origin} is not allowed` }, null);

    try {
      // Pairing: an allowlisted page may fetch the token once, so a person never
      // copies a secret by hand. Anything else must already know it.
      if (url.pathname === '/api/pair' && request.method === 'POST') {
        if (!origin) return json(response, 403, { error: 'pairing requires an origin' }, null);
        return json(response, 200, { token: config.token, version: COMPANION_VERSION }, origin);
      }

      if (!tokenMatches(token, config.token)) {
        log(`401 ${request.method} ${url.pathname} (bad token)`);
        return json(response, 401, { error: 'invalid companion token' }, origin);
      }

      if (url.pathname === '/api/health') {
        return json(response, 200, { ok: true, version: COMPANION_VERSION, uptime: process.uptime(), jobs: jobs.list().length }, origin);
      }
      if (url.pathname === '/api/capabilities') {
        return json(response, 200, capabilities(), origin);
      }
      if (url.pathname === '/api/presets') {
        return json(response, 200, { presets: EXPORT_PRESETS }, origin);
      }
      if (url.pathname === '/api/dirs') {
        const path = url.searchParams.get('path') ?? config.outputRoots[0] ?? homedir();
        const check = isWritableOutputPath(path, config);
        return json(response, check.ok ? 200 : 400, {
          path: check.path ?? path,
          ok: check.ok,
          reason: check.reason,
          roots: config.outputRoots,
          entries: check.ok ? listDirectories(path) : [],
        }, origin);
      }
      if (url.pathname === '/api/estimate' && request.method === 'POST') {
        const body = (await readJson(request, 4 * 1024 * 1024)) as { duration?: number; width?: number; height?: number; fps?: number; quality?: string };
        const width = Number(body?.width ?? 1920);
        const height = Number(body?.height ?? 1080);
        const fps = Number(body?.fps ?? 30);
        const quality = (body?.quality === 'high' || body?.quality === 'small' ? body.quality : 'standard') as 'high' | 'standard' | 'small';
        return json(response, 200, { bytes: estimateOutputBytes(Number(body?.duration ?? 0), width, height, fps, quality) }, origin);
      }
      if (url.pathname === '/api/media-check' && request.method === 'POST') {
        const body = (await readJson(request, 32 * 1024 * 1024)) as { project?: unknown; mediaDirectory?: string };
        const report = parseProject(JSON.stringify(body?.project));
        if (!report.project) return json(response, 400, { error: report.error }, origin);
        const directory = typeof body?.mediaDirectory === 'string' ? body.mediaDirectory : '';
        if (!directory || !isAbsolute(directory)) return json(response, 400, { error: 'mediaDirectory must be an absolute path' }, origin);
        const { existsSync } = await import('node:fs');
        const { join } = await import('node:path');
        const missing: string[] = [];
        for (const track of report.project.tracks) {
          // The name comes from a project file, so it is reduced to a bare name
          // before it is joined; `../../x` can never leave the folder (D-04).
          const name = safeMediaName(track.fileName);
          if (!name || !existsSync(join(directory, name))) missing.push(track.fileName);
        }
        return json(response, 200, {
          total: report.project.tracks.length,
          matched: report.project.tracks.length - missing.length,
          missing,
          directoryExists: existsSync(directory),
        }, origin);
      }
      if (url.pathname === '/api/jobs' && request.method === 'POST') {
        const payload = await readJson(request);
        const exportRequest = validateExportRequest(payload, config);
        const output = isWritableOutputPath(exportRequest.settings.outputDirectory, config);
        if (!output.ok) return json(response, 400, { error: output.reason }, origin);
        exportRequest.settings.outputDirectory = output.path!;
        const record = jobs.create(exportRequest);
        return json(response, 202, { job: jobs.summary(record) }, origin);
      }
      if (url.pathname === '/api/jobs' && request.method === 'GET') {
        return json(response, 200, { jobs: jobs.list().map((record) => jobs.summary(record)) }, origin);
      }
      const jobMatch = /^\/api\/jobs\/([A-Za-z0-9_]+)$/.exec(url.pathname);
      if (jobMatch && request.method === 'GET') {
        const record = jobs.get(jobMatch[1]);
        if (!record) return json(response, 404, { error: 'job not found' }, origin);
        return json(response, 200, { job: jobs.summary(record), log: record.log }, origin);
      }
      const cancelMatch = /^\/api\/jobs\/([A-Za-z0-9_]+)\/cancel$/.exec(url.pathname);
      if (cancelMatch && request.method === 'POST') {
        const record = jobs.cancel(cancelMatch[1]);
        if (!record) return json(response, 404, { error: 'job not found' }, origin);
        return json(response, 200, { job: jobs.summary(record) }, origin);
      }
      const retryMatch = /^\/api\/jobs\/([A-Za-z0-9_]+)\/retry$/.exec(url.pathname);
      if (retryMatch && request.method === 'POST') {
        const record = jobs.retry(retryMatch[1]);
        if (!record) return json(response, 400, { error: 'job cannot be retried (only failed or cancelled jobs can)' }, origin);
        return json(response, 202, { job: jobs.summary(record) }, origin);
      }
      const chaptersMatch = /^\/api\/chapters$/.exec(url.pathname);
      if (chaptersMatch && request.method === 'POST') {
        const body = (await readJson(request, 16 * 1024 * 1024)) as { project?: unknown };
        const report = parseProject(JSON.stringify(body?.project));
        if (!report.project) return json(response, 400, { error: report.error }, origin);
        const timeline = buildTimeline(report.project.tracks);
        return json(response, 200, buildChapters(timeline), origin);
      }
      const fileMatch = /^\/api\/jobs\/([A-Za-z0-9_]+)\/file\/([^/]+)$/.exec(url.pathname);
      if (fileMatch && request.method === 'GET') {
        const record = jobs.get(fileMatch[1]);
        const name = decodeURIComponent(fileMatch[2]);
        if (!record?.result) return json(response, 404, { error: 'job has no artifacts' }, origin);
        const allowed = new Set<string>([
          ...(record.result.package?.files ?? []),
          ...(record.result.outputPath ? [record.result.outputPath] : []),
        ]);
        const match = [...allowed].find((file) => file.split('/').pop() === name);
        if (!match || !isSafeFileName(name)) return json(response, 404, { error: 'file not found' }, origin);
        const stat = statSync(match);
        response.writeHead(200, {
          'content-type': contentFor(name),
          'content-length': stat.size,
          ...(request.method === 'GET' ? {} : {}),
          ...(origin ? corsHeaders(origin) : {}),
          'content-disposition': `attachment; filename="${name.replace(/["\\\r\n]/g, '')}"`,
        });
        createReadStream(match).pipe(response);
        return undefined;
      }
      return json(response, 404, { error: `unknown route ${url.pathname}` }, origin);
    } catch (error) {
      const status = error instanceof RenderError && error.code === 'bad-request' ? 400 : 400;
      const message = error instanceof Error ? error.message : String(error);
      log(`400 ${request.method} ${url.pathname}: ${message}`);
      return json(response, status, { error: message }, origin);
    }
  });

  // ── websocket: job events ────────────────────────────────────────────────
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request: IncomingMessage, socket, head) => {
    const url = new URL(request.url ?? '/', `http://${config.host}:${config.port}`);
    const origin = request.headers.origin as string | undefined;
    const token = url.searchParams.get('token') ?? (request.headers['x-ljoma-token'] as string | undefined);
    if (url.pathname !== '/ws' || !originAllowed(origin) || !tokenMatches(token ?? undefined, config.token)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', (ws: WebSocket) => {
    sockets.add(ws);
    ws.send(JSON.stringify({ type: 'hello', version: COMPANION_VERSION, jobs: jobs.list().map((record) => jobs.summary(record)) }));
    ws.on('close', () => sockets.delete(ws));
    ws.on('error', () => sockets.delete(ws));
  });

  const broadcast = (message: unknown) => {
    const payload = JSON.stringify(message);
    for (const ws of sockets) {
      if (ws.readyState === 1) ws.send(payload);
    }
  };
  jobs.on('job', (job: JobSummary) => broadcast({ type: 'job', job }));
  jobs.on('log', (entry: { jobId: string; level: string; message: string }) => broadcast({ type: 'log', ...entry }));

  await new Promise<void>((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(config.port, config.host, () => resolvePromise());
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : config.port;
  log(`companion listening on http://${config.host}:${port}`);
  log(`ffmpeg: ${env.tools.ffmpeg} (${env.tools.version})`);
  log(`encoders: ${env.capabilities.encoders.map((entry) => `${entry.id}:${entry.verified ? 'ok' : entry.compiled ? 'failed' : 'absent'}`).join(' ')}`);

  const heartbeat = setInterval(() => {
    for (const ws of sockets) {
      if (ws.readyState === 1) ws.ping();
    }
  }, 30_000);
  heartbeat.unref?.();

  return {
    config,
    jobs,
    port,
    close: async () => {
      clearInterval(heartbeat);
      for (const ws of sockets) ws.close();
      wss.close();
      await new Promise<void>((resolvePromise) => server.close(() => resolvePromise()));
    },
  };
}

function contentFor(name: string): string {
  if (name.endsWith('.mp4')) return 'video/mp4';
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'image/jpeg';
  if (name.endsWith('.png')) return 'image/png';
  if (name.endsWith('.json')) return 'application/json; charset=utf-8';
  return 'text/plain; charset=utf-8';
}
