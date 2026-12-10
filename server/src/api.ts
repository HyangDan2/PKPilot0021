import { randomUUID } from 'node:crypto';
import { constants, statfsSync } from 'node:fs';
import { chmod, lstat, open, unlink } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createProject, parseProject, type ProjectState } from '../../src/core/project/types';
import { buildTimeline } from '../../src/core/audio/timeline';
import { catalog, checkPrivateAccess, HttpError, importTrack, privateCatalog, sonaSession, trackIdPattern, type Asset, type Source } from './sona';
import { openStore, paths, transaction } from './store';

type ProjectRow = { id: string; name: string; revision: number; updated: number; document: string; sources: string };
type JobRow = { id: string; project_id: string; revision: number; name: string; state: string; created: number;
  updated: number; cancel: number; retry_of: string | null; progress: string | null; result: string | null; error: string | null };
const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const maxBody = 8 * 1024 * 1024;
const origin = new URL(process.env.SONALUX_ORIGIN ?? 'https://hd2lab.duckdns.org').origin;
const active = ['QUEUED', 'PREPARING', 'RENDERING', 'ENCODING'];
const minimumFree = Number(process.env.SONALUX_MIN_FREE_BYTES ?? 2 * 1024 ** 3);

function reply(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(body));
}

async function body(req: IncomingMessage) {
  const size = Number(req.headers['content-length']);
  if (!Number.isSafeInteger(size) || size < 2 || size > maxBody) throw new HttpError(413, 'Invalid request size');
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new HttpError(415, 'Expected JSON');
  const chunks = [];
  let received = 0;
  for await (const chunk of req) {
    received += chunk.length;
    if (received > maxBody) throw new HttpError(413, 'Request is too large');
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch { /* Report invalid JSON below. */ }
  throw new HttpError(400, 'Invalid JSON object');
}

function checkSpace(required = 0) {
  const info = statfsSync(paths.renders);
  if (info.bavail * info.bsize < minimumFree + required) throw new HttpError(507, 'Insufficient render storage');
}

function projectView(row: ProjectRow) {
  return { id: row.id, name: row.name, revision: row.revision, updated: row.updated,
    document: JSON.parse(row.document), sources: JSON.parse(row.sources) as Source[] };
}

function readDocument(raw: unknown, id: string) {
  if (!raw || typeof raw !== 'object' || !('schemaVersion' in raw) || !('tracks' in raw) || !Array.isArray(raw.tracks)) {
    throw new HttpError(422, 'Invalid project document');
  }
  const report = parseProject(JSON.stringify(raw));
  if (!report.project || report.droppedTracks) throw new HttpError(422, 'Invalid project or tracks');
  const project = report.project;
  if (project.name.length > 180 || project.layers.length > 40 || project.tracks.length > 12) {
    throw new HttpError(422, 'Project exceeds the title, layer or track limit');
  }
  const ids = project.tracks.map((track) => track.id);
  if (ids.some((id) => !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) || new Set(ids).size !== ids.length) {
    throw new HttpError(422, 'Invalid or duplicate clip IDs');
  }
  for (const layer of project.layers) {
    if (layer.type === 'background-image' && layer.data.imageUrl &&
        !/^(?:data:image\/(?:png|jpe?g|webp|gif);base64,[a-zA-Z0-9+/=]+|\/?(?:PKPilot0021\/|sonalux\/|admin\/sonalux\/)?samples\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:png|jpe?g|webp))$/i.test(layer.data.imageUrl)) {
      throw new HttpError(422, 'Server projects require bundled or embedded raster background images');
    }
    if (layer.type === 'background-video' && layer.data.videoUrl &&
        !/^\/?(?:PKPilot0021\/|sonalux\/|admin\/sonalux\/)?samples\/videos\/[a-zA-Z0-9_-]+\.(?:mp4|webm)$/i.test(layer.data.videoUrl)) {
      throw new HttpError(422, 'Server rendering supports bundled background videos');
    }
  }
  return { ...project, id };
}

async function file(req: IncomingMessage, res: ServerResponse, path: string, asset: { size: number; type: string }, download = false) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW).catch(() => {
    throw new HttpError(410, 'Stored file is unavailable');
  });
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size !== asset.size) throw new HttpError(410, 'Stored file has changed');
    const range = req.headers.range;
    let start = 0;
    let end = asset.size - 1;
    if (range) {
      const match = /^bytes=(\d+)-(\d*)$/.exec(range);
      if (match) {
        start = Number(match[1]);
        if (match[2]) end = Math.min(end, Number(match[2]));
      }
      if (!match || !Number.isSafeInteger(start) || start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${asset.size}` }).end();
        return;
      }
      res.setHeader('Content-Range', `bytes ${start}-${end}/${asset.size}`);
    }
    if (download) res.setHeader('Content-Disposition', 'attachment; filename="sonalux.mp4"');
    res.writeHead(range ? 206 : 200, {
      'Accept-Ranges': 'bytes', 'Content-Type': asset.type, 'Content-Length': end - start + 1,
    });
    if (req.method === 'HEAD') res.end();
    else await pipeline(handle.createReadStream({ start, end, autoClose: false }), res);
  } finally {
    await handle.close();
  }
}

export async function serve() {
  const db = openStore();
  let importing = false;
  const getProject = (id: string, owner: string, revision?: number) => {
    const row = db.prepare(`SELECT p.id, p.name, p.updated, r.revision, r.document, r.sources
      FROM projects p JOIN revisions r ON p.id=r.project_id AND r.revision=COALESCE(?,p.revision)
      WHERE p.id=? AND p.owner=? AND p.deleted=0`).get(revision ?? null, id, owner) as ProjectRow | undefined;
    if (!row) throw new HttpError(404, 'Project or revision unavailable');
    return row;
  };
  const getJob = (id: string, owner: string) => {
    const row = db.prepare(`SELECT j.* FROM jobs j JOIN projects p ON p.id=j.project_id
      WHERE j.id=? AND p.owner=? AND p.deleted=0`).get(id, owner) as JobRow | undefined;
    if (!row) throw new HttpError(404, 'Render job unavailable');
    return row;
  };
  const insert = (owner: string, project: ProjectState, sources: Source[]) => {
    const count = db.prepare('SELECT count(*) AS total FROM projects WHERE owner=? AND deleted=0').get(owner);
    if (Number(count?.total) >= 200) throw new HttpError(429, 'Project storage limit reached');
    const now = Date.now();
    db.prepare('INSERT INTO projects (id, owner, name, revision, created, updated) VALUES (?, ?, ?, 1, ?, ?)')
      .run(project.id, owner, project.name, now, now);
    db.prepare('INSERT INTO revisions VALUES (?, 1, ?, ?)').run(project.id, JSON.stringify(project), JSON.stringify(sources));
    return projectView(getProject(project.id, owner));
  };

  function enqueue(project: ProjectRow, owner: string, retry: string | null = null) {
    const view = projectView(project);
    const duration = buildTimeline(view.document.tracks).total;
    if (!duration || duration > 1800 || view.document.tracks.some((track: { id: string }) =>
      !view.sources.some((source) => source.clipId === track.id))) {
      throw new HttpError(422, 'Render requires SONA assets for every clip and at most 30 minutes');
    }
    checkSpace(Math.ceil(duration * 2_000_000));
    return transaction(db, () => {
      const current = getProject(project.id, owner, retry ? project.revision : undefined);
      if (current.revision !== project.revision) throw new HttpError(409, 'Project was updated in another session');
      const existing = db.prepare(`SELECT id FROM jobs WHERE project_id=? AND revision=?
        AND state IN ('QUEUED','PREPARING','RENDERING','ENCODING')`).get(project.id, project.revision);
      if (existing) return existing;
      const pending = db.prepare(`SELECT count(*) AS total FROM jobs WHERE state='QUEUED'`).get();
      if (Number(pending?.total) >= 12) throw new HttpError(429, 'Render queue is full');
      const id = randomUUID();
      const now = Date.now();
      db.prepare(`INSERT INTO jobs (id, project_id, revision, name, state, created, updated, retry_of)
        VALUES (?, ?, ?, ?, 'QUEUED', ?, ?, ?)`).run(id, project.id, project.revision, view.document.name, now, now, retry);
      return { id };
    });
  }

  async function route(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const url = new URL(req.url ?? '/', origin);
    const path = url.pathname;
    const method = req.method;
    if (path === '/health' && method === 'GET') {
      db.prepare('SELECT 1').get();
      return reply(res, 200, { status: 'ok', service: 'sonalux' });
    }
    // Only the trusted SSO reverse proxy can connect to this Unix socket.
    const owner = req.headers['x-hd2lab-user'];
    const role = req.headers['x-hd2lab-role'];
    if (typeof owner !== 'string' || !owner || !['crew', 'admiral', 'chairman'].includes(String(role))) {
      throw new HttpError(401, 'HD2Lab sign-in required');
    }
    if (!['GET', 'HEAD'].includes(method ?? '') &&
        (req.headers.origin !== origin || typeof req.headers['x-csrf-token'] !== 'string' || !req.headers['x-csrf-token'])) {
      throw new HttpError(403, 'SSO request verification required');
    }
    const session = sonaSession(req.headers.cookie);
    const privateSources = (sources: Source[]) => sources.some((source) => source.access === 'private');
    async function canSeePrivate() {
      try { await checkPrivateAccess(session); return true; }
      catch (error) { if (error instanceof HttpError && error.status === 403) return false; throw error; }
    }
    if (path === '/catalog' && method === 'GET') {
      return reply(res, 200, await (url.searchParams.get('visibility') === 'private' ? privateCatalog(session) : catalog()));
    }
    if (path === '/projects' && method === 'GET') {
      const rows = db.prepare(`SELECT p.id,p.name,p.revision,p.updated,r.sources FROM projects p
        JOIN revisions r ON r.project_id=p.id AND r.revision=p.revision
        WHERE p.owner=? AND p.deleted=0 ORDER BY p.updated DESC LIMIT 200`).all(owner);
      const needsPrivate = rows.some((row) => privateSources(JSON.parse(String(row.sources))));
      const allowPrivate = needsPrivate && await canSeePrivate();
      return reply(res, 200, rows.filter((row) => allowPrivate || !privateSources(JSON.parse(String(row.sources))))
        .map(({ sources, ...row }) => row));
    }
    if (path === '/projects' && method === 'POST') {
      checkSpace();
      const input = await body(req);
      const id = randomUUID();
      let project = input.document ? readDocument(input.document, id) : { ...createProject(), id };
      let sources: Source[] = [];
      if (input.trackIds !== undefined || input.workspaceId !== undefined) {
        if (importing) throw new HttpError(429, 'Another SONA import is running');
        importing = true;
        try {
          const library = await (input.visibility === 'private' ? privateCatalog(session) : catalog());
          const workspace = library.workspaces.find((entry) => entry.id === input.workspaceId);
          const ids = input.workspaceId === undefined ? input.trackIds : workspace?.tracks.map((track) => track.id);
          if (!Array.isArray(ids) || !ids.length || ids.length > 12 || ids.some((id) => !trackIdPattern.test(id))) {
            throw new HttpError(422, 'Select 1–12 published SONA tracks');
          }
          const tracks = new Map(library.workspaces.flatMap((entry) => entry.tracks).map((track) => [track.id, track]));
          const selected = ids.map((id) => tracks.get(id));
          if (selected.some((track) => !track)) throw new HttpError(409, 'SONA track is no longer published or accessible');
          if (selected.reduce((total, track) => total + track!.duration, 0) > 1800) throw new HttpError(422, 'SONA selection exceeds 30 minutes');
          checkSpace(256 * 1024 * 1024 * ids.length);
          const clips = [];
          for (const track of selected) {
            const imported = await importTrack(track!, session);
            sources.push(imported.source);
            clips.push(imported.clip);
          }
          project = { ...project, name: clips.length === 1 ? clips[0].title : clips[0].album || 'SONA Playlist', tracks: clips };
        } finally {
          importing = false;
        }
      }
      return reply(res, 201, transaction(db, () => insert(owner, project, sources)));
    }
    const pm = new RegExp(`^/projects/(${uuid})(?:/(duplicate|render|restore|revisions|assets)(?:/(\\d+|[a-f0-9-]+)(?:/(audio|cover))?)?)?$`).exec(path);
    if (pm) {
      const [, id, action, selector, kind] = pm;
      const row = getProject(id, owner);
      const view = projectView(row);
      if (privateSources(view.sources)) await checkPrivateAccess(session);
      if (!action && method === 'GET') return reply(res, 200, view);
      if (action === 'revisions' && method === 'GET') {
        return reply(res, 200, db.prepare('SELECT revision FROM revisions WHERE project_id=? ORDER BY revision DESC LIMIT 200').all(id));
      }
      if (action === 'assets' && selector && kind && ['GET', 'HEAD'].includes(method ?? '')) {
        const revision = Number(url.searchParams.get('revision') ?? row.revision);
        if (!Number.isSafeInteger(revision) || revision < 1) throw new HttpError(400, 'Invalid revision');
        const frozen = projectView(getProject(id, owner, revision));
        if (!privateSources(view.sources) && privateSources(frozen.sources)) await checkPrivateAccess(session);
        const asset = frozen.sources.find((source) => source.clipId === selector)?.[kind as 'audio' | 'cover'];
        if (!asset) throw new HttpError(404, 'SONA asset unavailable');
        return file(req, res, join(paths.assets, asset.hash), asset);
      }
      if (action === 'duplicate' && method === 'POST') {
        checkSpace();
        return reply(res, 201, transaction(db, () => insert(owner,
          { ...view.document, id: randomUUID(), name: `${view.name.slice(0, 170)} (copy)` }, view.sources)));
      }
      if (action === 'render' && method === 'POST') {
        const input = await body(req);
        if (input.revision !== row.revision) throw new HttpError(409, 'Project was updated in another session');
        return reply(res, 202, enqueue(row, owner));
      }
      if ((!action && method === 'PUT') || (action === 'restore' && method === 'POST')) {
        const input = await body(req);
        if (input.revision !== row.revision) throw new HttpError(409, 'Project was updated in another session');
        const previous = action === 'restore' ? projectView(getProject(id, owner, Number(input.restoreRevision))) : view;
        const project = action === 'restore' ? previous.document : readDocument(input.document, id);
        const normalize = (document: ProjectState) => JSON.stringify({
          ...document, updatedAt: 0, tracks: document.tracks.map((track) => ({ ...track, missing: false })),
        });
        if (!action && normalize(project) === normalize(view.document)) return reply(res, 200, view);
        checkSpace();
        if (row.revision >= 500) throw new HttpError(429, 'Project revision limit reached. Duplicate this project to continue.');
        const revision = row.revision + 1;
        transaction(db, () => {
          const update = db.prepare('UPDATE projects SET revision=?,name=?,updated=? WHERE id=? AND revision=? AND deleted=0')
            .run(revision, project.name, Date.now(), id, row.revision);
          if (!update.changes) throw new HttpError(409, 'Project was updated in another session');
          db.prepare('INSERT INTO revisions VALUES (?, ?, ?, ?)').run(id, revision, JSON.stringify(project), JSON.stringify(previous.sources));
        });
        return reply(res, 200, projectView(getProject(id, owner)));
      }
      if (!action && method === 'DELETE') {
        transaction(db, () => {
          const running = db.prepare(`SELECT 1 FROM jobs WHERE project_id=? AND state IN ('QUEUED','PREPARING','RENDERING','ENCODING')`).get(id);
          if (running) throw new HttpError(409, 'Cancel active jobs before deleting this project');
          db.prepare('UPDATE projects SET deleted=1,updated=? WHERE id=?').run(Date.now(), id);
        });
        return reply(res, 200, { deleted: true });
      }
    }
    if (path === '/jobs' && method === 'GET') {
      const rows = db.prepare(`SELECT j.*, r.sources FROM jobs j JOIN projects p ON p.id=j.project_id
        JOIN revisions r ON r.project_id=j.project_id AND r.revision=j.revision
        WHERE p.owner=? AND p.deleted=0 ORDER BY j.created DESC LIMIT 200`).all(owner) as unknown as (JobRow & { sources: string })[];
      const allowPrivate = rows.some((row) => privateSources(JSON.parse(row.sources))) && await canSeePrivate();
      return reply(res, 200, rows.filter((row) => allowPrivate || !privateSources(JSON.parse(row.sources))).map(({ sources, ...row }) => ({
        ...row, progress: JSON.parse(row.progress ?? 'null'), result: JSON.parse(row.result ?? 'null'),
        coverClip: (JSON.parse(sources) as Source[]).find((source) => source.cover)?.clipId ?? null,
      })));
    }
    const jm = new RegExp(`^/jobs/(${uuid})/(cancel|retry|download)$`).exec(path);
    if (jm) {
      const [, id, action] = jm;
      const job = getJob(id, owner);
      const frozen = getProject(job.project_id, owner, job.revision);
      if (privateSources(projectView(frozen).sources)) await checkPrivateAccess(session);
      if (action === 'download' && ['GET', 'HEAD'].includes(method ?? '')) {
        if (job.state !== 'COMPLETED' || !job.result) throw new HttpError(409, 'Render is not complete');
        const artifact = JSON.parse(job.result) as Asset;
        return file(req, res, join(paths.renders, id, 'sonalux.mp4'), artifact, true);
      }
      if (action === 'retry' && method === 'POST') {
        if (!['FAILED', 'CANCELLED'].includes(job.state)) throw new HttpError(409, 'Only failed or cancelled jobs can be retried');
        return reply(res, 202, enqueue(frozen, owner, id));
      }
      if (action === 'cancel' && method === 'POST') {
        if (!active.includes(job.state)) throw new HttpError(409, 'Render is already finished');
        db.prepare(`UPDATE jobs SET cancel=1,updated=?,state=CASE WHEN state='QUEUED' THEN 'CANCELLED' ELSE state END
          WHERE id=? AND state IN ('QUEUED','PREPARING','RENDERING','ENCODING')`).run(Date.now(), id);
        return reply(res, 202, { id });
      }
    }
    throw new HttpError(404, 'SONALUX route unavailable');
  }
  const socket = process.env.SONALUX_SOCKET ?? '/run/hd2lab-sonalux/http.sock';
  const prior = await lstat(socket).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (prior) {
    if (!prior.isSocket()) throw new Error('SONALUX socket path is occupied');
    await unlink(socket);
  }
  const server = createServer((req, res) => {
    void route(req, res).catch((error) => {
      if (res.headersSent) return res.destroy();
      if (!(error instanceof HttpError)) console.error(error);
      reply(res, error instanceof HttpError ? error.status : 500, { error: error instanceof HttpError ? error.message : 'SONALUX request failed' });
    });
  });
  server.requestTimeout = 120_000;
  server.on('error', (error) => { console.error(error); process.exit(1); });
  server.listen(socket, () => void chmod(socket, 0o660).catch((error) => { console.error(error); process.exit(1); }));
}
