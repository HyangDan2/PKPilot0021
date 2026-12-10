import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { link, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { paths } from './store';
import type { TrackClip } from '../../src/core/audio/types';

export class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export type SonaTrack = {
  id: string; fileName: string; title: string; artist: string; album: string;
  duration: number; audio: string; cover: string | null; lyrics: string | null; access?: 'private';
};
export type Catalog = { workspaces: { id: string; path: string; tracks: SonaTrack[] }[] };
export type Asset = { hash: string; size: number; type: string };
export type Source = { clipId: string; trackId: string; revision: string; audio: Asset; cover: Asset | null; access?: 'private' };
export const trackIdPattern = /^[a-f0-9]{24}$/;
const assetPath = /^\/sona\/api\/v1\/(?:tracks\/[a-f0-9]{24}\/(?:audio|cover|lyrics)|covers\/[a-f0-9]{24}|catalog)$/;
const origin = new URL(process.env.SONALUX_SONA_ORIGIN ?? 'https://hd2lab.duckdns.org').origin;

const privateAssetPath = /^\/admin\/sona\/api\/(?:config|files\/download\?path=[^&]+)$/;
const privateCookie = '__Secure-hd2lab_admin';
const requestOrigin = new URL(process.env.SONALUX_ORIGIN ?? origin).origin;

export function sonaSession(cookie: string | undefined) {
  return cookie?.split(';').map((part) => part.trim())
    .find((part) => part.startsWith(`${privateCookie}=`));
}

async function fetchAsset(path: string, session?: string) {
  const privateRequest = privateAssetPath.test(path);
  if (privateRequest && (!session || origin !== requestOrigin || !origin.startsWith('https://'))) {
    throw new HttpError(403, 'SONA Admiral access is required for private tracks');
  }
  if (!privateRequest && !assetPath.test(path)) throw new HttpError(502, 'Invalid SONA asset reference');
  const response = await fetch(origin + path, { redirect: 'manual', signal: AbortSignal.timeout(90_000),
    headers: privateRequest ? { Cookie: session! } : undefined })
    .catch(() => { throw new HttpError(502, 'SONA is unavailable'); });
  if (!response.ok) {
    await response.body?.cancel();
    if (privateRequest && [302, 303, 401, 403].includes(response.status)) {
      throw new HttpError(403, 'SONA Admiral access is required for private tracks');
    }
    if ([403, 404, 410].includes(response.status)) throw new HttpError(409, 'SONA asset is no longer published or accessible');
    throw new HttpError(502, 'SONA asset fetch failed');
  }
  return response;
}

async function boundedBody(response: Response, limit: number) {
  const chunks = [];
  let size = 0;
  for await (const chunk of Readable.fromWeb(response.body! as import('node:stream/web').ReadableStream)) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'SONA response exceeds size limit');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function catalog(): Promise<Catalog> {
  const response = await fetchAsset('/sona/api/v1/catalog');
  return JSON.parse((await boundedBody(response, 4 * 1024 * 1024)).toString('utf8')) as Catalog;
}

async function snapshot(path: string, kind: 'audio' | 'cover', session?: string): Promise<Asset> {
  const response = await fetchAsset(path, session);
  const type = response.headers.get('content-type')?.split(';')[0] ?? '';
  const accepted = kind === 'audio'
    ? /^(audio\/[a-z0-9.+-]+|application\/octet-stream)$/
    : /^image\/(jpeg|png|webp|gif)$/;
  const limit = kind === 'audio' ? 256 * 1024 * 1024 : 12 * 1024 * 1024;
  if (!accepted.test(type) || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    throw new HttpError(413, 'Unsupported SONA asset format or size');
  }
  const scratch = join(paths.temp, `asset-${randomUUID()}`);
  const hash = createHash('sha256');
  let size = 0;
  try {
    await pipeline(
      Readable.fromWeb(response.body! as import('node:stream/web').ReadableStream),
      new Transform({ transform(chunk: Buffer, _encoding, done) {
        size += chunk.length;
        if (size > limit) return done(new HttpError(413, 'SONA asset exceeds size limit'));
        hash.update(chunk);
        done(null, chunk);
      } }),
      createWriteStream(scratch, { flags: 'wx', mode: 0o640 }),
    );
    if (!size) throw new HttpError(502, 'Empty SONA asset');
    const digest = hash.digest('hex');
    await link(scratch, join(paths.assets, digest)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error;
    });
    return { hash: digest, size, type };
  } finally {
    await rm(scratch, { force: true });
  }
}

type Inventory = {
  audio: string[]; covers: string[]; lyrics: string[];
  config: { tracks: Record<string, { title: string; artist: string; album: string; duration: number; cover?: string; published: boolean }> };
};

async function privateInventory(session?: string) {
  return fetchAsset('/admin/sona/api/config', session);
}

export async function checkPrivateAccess(session?: string) {
  const response = await privateInventory(session);
  await response.body?.cancel();
}

export async function privateCatalog(session?: string): Promise<Catalog> {
  const response = await privateInventory(session);
  const inventory = JSON.parse((await boundedBody(response, 4 * 1024 * 1024)).toString('utf8')) as Inventory;
  const audio = new Set(inventory.audio);
  const covers = new Set(inventory.covers);
  const lyrics = new Set(inventory.lyrics);
  const byFolder = new Map<string, SonaTrack[]>();
  const id = (name: string) => createHash('sha256').update(name).digest('hex').slice(0, 24);
  const download = (name: string) => '/admin/sona/api/files/download?path=' + encodeURIComponent(name);
  for (const [name, item] of Object.entries(inventory.config.tracks)) {
    if (item.published || !audio.has(name) || !item.duration) continue;
    const slash = name.lastIndexOf('/');
    const folder = slash === -1 ? '.' : name.slice(0, slash);
    const fileName = name.slice(slash + 1);
    const lrc = name.replace(/\.[^.]+$/, '.lrc');
    const tracks = byFolder.get(folder) ?? [];
    tracks.push({ id: id(name), fileName, title: item.title || fileName, artist: item.artist, album: item.album,
      duration: item.duration, audio: download(name), cover: item.cover && covers.has(item.cover) ? download(item.cover) : null,
      lyrics: lyrics.has(lrc) ? download(lrc) : null, access: 'private' });
    byFolder.set(folder, tracks);
  }
  return { workspaces: [...byFolder].map(([folder, tracks]) => ({ id: id(folder), path: `/music/${folder}/`, tracks })) };
}

export async function importTrack(track: SonaTrack, session?: string): Promise<{ source: Source; clip: TrackClip }> {
  if (!trackIdPattern.test(track.id) || !Number.isFinite(track.duration) || track.duration < 0.2 || track.duration > 900) {
    throw new HttpError(422, 'SONA track duration is missing or exceeds the 15-minute track limit');
  }
  const audio = await snapshot(track.audio, 'audio', session);
  const cover = track.cover ? await snapshot(track.cover, 'cover', session) : null;
  const lyrics = track.lyrics ? (await boundedBody(await fetchAsset(track.lyrics, session), 256 * 1024)).toString('utf8') : null;
  const revision = createHash('sha256').update(JSON.stringify([track, audio.hash, cover?.hash, lyrics])).digest('hex');
  const clipId = randomUUID();
  return {
    source: { clipId, trackId: track.id, revision, audio, cover, access: track.access },
    clip: {
      id: clipId, fileName: track.fileName, title: track.title, artist: track.artist, album: track.album,
      duration: track.duration, trimStart: 0, trimEnd: track.duration, lyrics,
      trackNo: null, year: null, codec: '', container: '', sampleRate: null, channels: null, bitrate: null,
      volume: 1, fadeIn: 0, fadeOut: 0, crossfade: 0, missing: false,
    },
  };
}
