import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { constants, createReadStream, readFileSync } from 'node:fs';
import { mkdir, open, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { companionPublicDir, defaultConfig } from '../../companion/src/config';
import { buildEnvironment, RenderRunner } from '../../companion/src/render';
import type { ProjectState } from '../../src/core/project/types';
import type { Asset, Source } from './sona';
import { openStore, paths, transaction } from './store';

const rssLimitKiB = 1400 * 1024;

function processTreeRss(pid: number): number {
  try {
    const status = readFileSync(`/proc/${pid}/status`, 'utf8');
    const rss = Number(/^VmRSS:\s+(\d+) /m.exec(status)?.[1] ?? 0);
    const children = readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').trim();
    return rss + (children ? children.split(/\s+/).reduce((total, child) => total + processTreeRss(Number(child)), 0) : 0);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 0;
    throw error;
  }
}

const inProgress = "'PREPARING','RENDERING','ENCODING'";

async function checksum(file: string) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function storedAsset(asset: Asset) {
  const filename = join(paths.assets, asset.hash);
  if (!/^[a-f0-9]{64}$/.test(asset.hash)) throw new Error('Invalid asset reference');
  const handle = await open(filename, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size !== asset.size) throw new Error('SONA snapshot is missing or changed');
    const hash = createHash('sha256');
    for await (const chunk of handle.createReadStream({ autoClose: false })) hash.update(chunk);
    if (hash.digest('hex') !== asset.hash) throw new Error('SONA snapshot checksum mismatch');
  } finally {
    await handle.close();
  }
  return filename;
}

export async function render(id: string) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('Invalid job ID');
  const db = openStore();
  try {
    const row = db.prepare(`SELECT j.cancel,r.document,r.sources FROM jobs j JOIN revisions r
      ON r.project_id=j.project_id AND r.revision=j.revision WHERE j.id=? AND j.state='PREPARING'`).get(id);
    if (!row || row.cancel) return;
    const started = Date.now();
    const project = JSON.parse(String(row.document)) as ProjectState;
    const sources = JSON.parse(String(row.sources)) as Source[];
    for (const layer of project.layers) {
      if (layer.type !== 'background-image' || !layer.data.imageUrl || layer.data.imageUrl.startsWith('data:')) continue;
      const relative = /(?:^|\/)(samples\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:png|jpe?g|webp))$/i.exec(layer.data.imageUrl)?.[1];
      if (!relative) throw new Error('Invalid bundled image reference');
      layer.data.imageUrl = companionPublicDir(relative);
    }
    const directory = join(paths.renders, id);
    await mkdir(directory, { mode: 0o750 });
    const mediaFiles: Record<string, string> = Object.create(null);
    const artworkFiles: Record<string, string> = Object.create(null);
    for (const clip of project.tracks) {
      const source = sources.find((item) => item.clipId === clip.id);
      if (!source) throw new Error('Missing frozen SONA source');
      mediaFiles[clip.id] = await storedAsset(source.audio);
      if (source.cover) artworkFiles[clip.id] = await storedAsset(source.cover);
    }
    const env = await buildEnvironment(defaultConfig({ outputRoots: [paths.renders], tempDir: paths.temp }));
    const runner = new RenderRunner(env);
    let lastUpdate = 0;
    const result = await runner.run({
      project, mediaDirectory: paths.assets, mediaFiles, artworkFiles,
      settings: {
        width: 1920, height: 1080, fps: 30, outputDirectory: directory, fileName: 'sonalux',
        preset: 'youtube-standard', encoder: 'libx264', quality: 'standard', aspectPolicy: 'fit',
        youtubePackage: false, thumbnailTime: null, description: '', copyright: '',
      },
    }, {
      jobId: id,
      onProgress(progress) {
        const now = Date.now();
        if (now - lastUpdate < 750) return;
        lastUpdate = now;
        const state = progress.phase === 'preparing' ? 'PREPARING' :
          ['encoding', 'finalizing'].includes(progress.phase) ? 'ENCODING' : 'RENDERING';
        db.prepare('UPDATE jobs SET state=?,progress=?,updated=? WHERE id=?').run(state, JSON.stringify(progress), now, id);
      },
    });
    if (result.phase !== 'completed' || !result.verify?.ok || result.outputPath !== join(directory, 'sonalux.mp4')) {
      throw new Error(result.error ?? 'Output did not pass FFprobe verification');
    }
    const info = await stat(result.outputPath);
    const artifact = {
      size: info.size, type: 'video/mp4', hash: await checksum(result.outputPath),
      duration: result.durationSeconds, frames: result.frames, elapsedMs: Date.now() - started,
      peakMemoryMb: result.peakMemoryMb, cpuMs: result.cpuMs, encoder: result.encoder,
    };
    db.prepare(`UPDATE jobs SET state='COMPLETED', result=?, updated=? WHERE id=? AND cancel=0`)
      .run(JSON.stringify(artifact), Date.now(), id);
  } finally {
    db.close();
  }
}

async function cleanJob(id: string) {
  await rm(join(paths.temp, id), { recursive: true, force: true });
  await rm(join(paths.renders, id), { recursive: true, force: true });
}

export async function worker() {
  const db = openStore();
  let stopping = false;
  let stopChild: (() => void) | undefined;
  const stop = () => { stopping = true; stopChild?.(); };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  try {
    const interrupted = transaction(db, () => {
      const rows = db.prepare(`SELECT id FROM jobs WHERE state IN (${inProgress})`).all();
      db.prepare(`UPDATE jobs SET state=CASE WHEN cancel=1 THEN 'CANCELLED' ELSE 'FAILED' END,
        error=CASE WHEN cancel=1 THEN NULL ELSE 'Worker restarted during rendering. Retry to start again.' END,updated=?
        WHERE state IN (${inProgress})`).run(Date.now());
      return rows;
    });
    for (const job of interrupted) await cleanJob(String(job.id));
    while (!stopping) {
      const job = db.prepare(`UPDATE jobs SET state='PREPARING',updated=? WHERE id=(
        SELECT id FROM jobs WHERE state='QUEUED' ORDER BY created,id LIMIT 1)
        AND NOT EXISTS(SELECT 1 FROM jobs WHERE state IN (${inProgress})) RETURNING id`).get(Date.now());
      if (!job) {
        await sleep(500);
        continue;
      }
      const id = String(job.id);
      const child = spawn(process.execPath, [process.argv[1], 'render', id], { detached: true, stdio: 'inherit' });
      let kill: NodeJS.Timeout | undefined;
      stopChild = () => {
        if (!child.pid || kill) return;
        const signal = (name: NodeJS.Signals) => {
          try { process.kill(-child.pid!, name); } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ESRCH') console.error(error);
          }
        };
        signal('SIGTERM');
        kill = setTimeout(() => signal('SIGKILL'), 3000);
      };
      let memoryExceeded = false;
      const cancelCheck = setInterval(() => {
        if (db.prepare('SELECT cancel FROM jobs WHERE id=?').get(id)?.cancel) stopChild?.();
      }, 300);
      const memoryCheck = process.platform === 'linux' && child.pid ? setInterval(() => {
        if (processTreeRss(child.pid!) > rssLimitKiB) {
          memoryExceeded = true;
          stopChild?.();
        }
      }, 1000) : null;
      await new Promise<void>((resolve) => {
        child.once('error', (error) => console.error(error));
        child.once('close', () => resolve());
      });
      clearInterval(cancelCheck);
      if (memoryCheck) clearInterval(memoryCheck);
      if (kill) {
        clearTimeout(kill);
        try { process.kill(-child.pid!, 'SIGKILL'); } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ESRCH') console.error(error);
        }
      }
      stopChild = undefined;
      db.prepare(`UPDATE jobs SET state=CASE WHEN cancel=1 THEN 'CANCELLED' ELSE 'FAILED' END,
        error=CASE WHEN cancel=1 THEN NULL ELSE ? END,updated=? WHERE id=? AND state IN (${inProgress})`)
        .run(stopping ? 'Worker stopped during rendering. Retry to start again.' :
          memoryExceeded ? 'Render exceeded the 1400 MiB memory limit. Shorten the project or simplify the scene.' :
            'Render failed. See the worker log.', Date.now(), id);
      if (db.prepare('SELECT state FROM jobs WHERE id=?').get(id)?.state !== 'COMPLETED') await cleanJob(id);
    }
  } finally {
    db.close();
  }
}
