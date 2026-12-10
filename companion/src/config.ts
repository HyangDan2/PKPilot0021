/**
 * Companion configuration. Everything the local rendering server needs to know
 * about its environment lives here and nowhere else.
 */

import { homedir } from 'node:os';
import { dirname, delimiter, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface CompanionConfig {
  host: string;
  port: number;
  /** Shared secret the Studio must send; generated on first start. */
  token: string;
  /** Browser origins allowed to call the server. */
  allowedOrigins: string[];
  ffmpegPath: string | null;
  ffprobePath: string | null;
  /** Roots an export may write into. Anything else is refused. */
  outputRoots: string[];
  /** Scratch space for decoded audio, frames and partial renders. */
  tempDir: string;
  /** Font files registered before the first frame. */
  fontDirs: string[];
  maxConcurrentJobs: number;
}

/**
 * A folder inside the app's `public/`.
 *
 * The companion is bundled to `companion/dist/companion.mjs`, so two levels up
 * from the module is the repository root both in a checkout and in the packaged
 * release; `LJOMA_APP_ROOT` overrides it for an unusual layout.
 */
export function companionPublicDir(child = ''): string {
  const override = configEnv('APP_ROOT');
  if (override) return join(resolve(override), 'public', child);
  try {
    return join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', child);
  } catch {
    return join(process.cwd(), 'public', child);
  }
}

export function configEnv(name: string): string | undefined {
  return process.env[`SONALUX_${name}`] ?? process.env[`LJOMA_${name}`];
}

function envList(name: string, fallback: string[]): string[] {
  const raw = configEnv(name);
  if (!raw) return fallback;
  return raw.split(delimiter).map((entry) => entry.trim()).filter(Boolean);
}

/**
 * A list of origins, split on commas or whitespace.
 *
 * `:` is the path separator here, so it cannot also separate entries: an origin
 * is `http://host:port`, and splitting on `:` would cut every one of them in
 * half. A trailing slash is dropped so `http://127.0.0.1:4177/` still matches
 * the browser's `Origin` header, which never has one.
 */
function envOrigins(name: string, fallback: string[]): string[] {
  const raw = configEnv(name);
  if (!raw) return fallback;
  return raw
    .split(/[\s,]+/)
    .map((entry) => entry.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

export function defaultTempDir(): string {
  return configEnv('TEMP_DIR') ?? join(process.cwd(), '.ljoma-tmp');
}

/** A concurrent job count a person can set: whole numbers, 1..4. */
export function clampMaxJobs(value: unknown, fallback = 1): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(4, Math.max(1, Math.round(parsed)));
}

export function defaultConfig(overrides: Partial<CompanionConfig> = {}): CompanionConfig {
  const home = homedir();
  return {
    host: configEnv('HOST') ?? '127.0.0.1',
    port: Number(configEnv('PORT') ?? 8765),
    token: configEnv('TOKEN') ?? '',
    allowedOrigins: envOrigins('ORIGINS', [
      'http://127.0.0.1:5177',
      'http://localhost:5177',
      'http://127.0.0.1:4177',
      'http://localhost:4177',
      'http://127.0.0.1:5173',
      'http://localhost:5173',
      'https://hyangdan2.github.io',
    ]),
    ffmpegPath: process.env.FFMPEG ?? null,
    ffprobePath: process.env.FFPROBE ?? null,
    outputRoots: envList('OUTPUT_ROOTS', [
      join(home, 'Movies'),
      join(home, 'Videos'),
      join(home, 'Downloads'),
      join(home, 'downloads'),
      join(home, 'Desktop'),
      process.cwd(),
    ]),
    tempDir: defaultTempDir(),
    // FIX-09 — the app's own Pretendard files come first, so a title or lyric
    // renders in the same face the Studio shows (the preview loads the WOFF2,
    // Skia needs the OTF, both live in public/fonts of this repository).
    fontDirs: envList('FONT_DIRS', [
      companionPublicDir('fonts'),
      join(home, 'Library/Fonts'),
      '/Library/Fonts',
      '/System/Library/Fonts',
      '/usr/share/fonts',
      join(home, '.fonts'),
    ]),
    maxConcurrentJobs: clampMaxJobs(configEnv('MAX_JOBS') ?? 1),
    ...overrides,
  };
}

/**
 * Path check for a requested export directory.
 *
 * The companion only writes where a person could have chosen a folder from a
 * save dialog: below one of the configured roots, absolute, and never a system
 * directory. This is the "no arbitrary path/command" half of C-01.
 */
export function isWritableOutputPath(requested: string, config: CompanionConfig): { ok: boolean; reason?: string; path?: string } {
  if (typeof requested !== 'string' || !requested.trim()) return { ok: false, reason: 'output directory is empty' };
  if (requested.includes('\0')) return { ok: false, reason: 'output directory contains a null byte' };
  if (!isAbsolute(requested)) return { ok: false, reason: 'output directory must be an absolute path' };
  const target = resolve(requested);
  const forbidden = ['/etc', '/bin', '/sbin', '/usr', '/var', '/boot', '/dev', '/proc', '/sys'];
  if (forbidden.some((prefix) => target === prefix || target.startsWith(`${prefix}/`))) {
    return { ok: false, reason: `refusing to write into ${target}` };
  }
  const root = config.outputRoots.map((entry) => resolve(entry));
  const allowed = root.some((entry) => target === entry || target.startsWith(`${entry}/`));
  if (!allowed) {
    return {
      ok: false,
      reason: `output directory ${target} is outside the allowed roots (${root.join(', ') || 'none'}). Set LJOMA_OUTPUT_ROOTS to add one.`,
    };
  }
  return { ok: true, path: target };
}

/** A file name the render may create: no separators, no traversal, no NUL. */
export function isSafeFileName(name: string): boolean {
  if (typeof name !== 'string' || !name.trim()) return false;
  if (name.length > 120) return false;
  if (name.includes('/') || name.includes('\\') || name.includes('\0')) return false;
  if (name === '.' || name === '..') return false;
  return !/[\u0000-\u001f]/.test(name);
}

/**
 * Path check for a file the request asks the companion to READ (a reused
 * segment mix). A browser may only point at scratch space or an export root —
 * never at an arbitrary absolute path on the machine. The local CLI does not
 * go through this: whoever runs the CLI already has their own shell.
 */
export function isAllowedReadPath(requested: string, config: CompanionConfig): { ok: boolean; reason?: string; path?: string } {
  if (typeof requested !== 'string' || !requested.trim()) return { ok: false, reason: 'path is empty' };
  if (requested.includes('\0')) return { ok: false, reason: 'path contains a null byte' };
  if (!isAbsolute(requested)) return { ok: false, reason: 'path must be absolute' };
  const target = resolve(requested);
  const roots = [config.tempDir, ...config.outputRoots].map((entry) => resolve(entry));
  const allowed = roots.some((entry) => target === entry || target.startsWith(`${entry}/`));
  if (!allowed) return { ok: false, reason: `read path ${target} is outside the companion's scratch and export roots` };
  return { ok: true, path: target };
}

/**
 * A track's file name, reduced to a name the companion may open inside the
 * media folder. A project file can carry anything, so `../../secret.flac`
 * becomes `secret.flac` (and simply fails to match) instead of escaping.
 */
export function safeMediaName(name: string): string | null {
  if (typeof name !== 'string' || !name.trim()) return null;
  const base = name.split(/[\\/]/).pop() ?? '';
  if (!isSafeFileName(base)) return null;
  return base;
}
