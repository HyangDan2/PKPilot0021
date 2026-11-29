/**
 * Companion configuration. Everything the local rendering server needs to know
 * about its environment lives here and nowhere else.
 */

import { homedir } from 'node:os';
import { delimiter, isAbsolute, join, resolve } from 'node:path';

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

function envList(name: string, fallback: string[]): string[] {
  const raw = process.env[name];
  if (!raw) return fallback;
  return raw.split(delimiter).map((entry) => entry.trim()).filter(Boolean);
}

export function defaultTempDir(): string {
  return process.env.LJOMA_TEMP_DIR ?? join(process.cwd(), '.ljoma-tmp');
}

export function defaultConfig(overrides: Partial<CompanionConfig> = {}): CompanionConfig {
  const home = homedir();
  return {
    host: process.env.LJOMA_HOST ?? '127.0.0.1',
    port: Number(process.env.LJOMA_PORT ?? 8765),
    token: process.env.LJOMA_TOKEN ?? '',
    allowedOrigins: envList('LJOMA_ORIGINS', [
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
    outputRoots: envList('LJOMA_OUTPUT_ROOTS', [
      join(home, 'Movies'),
      join(home, 'Videos'),
      join(home, 'Downloads'),
      join(home, 'downloads'),
      join(home, 'Desktop'),
      process.cwd(),
    ]),
    tempDir: defaultTempDir(),
    fontDirs: envList('LJOMA_FONT_DIRS', [
      join(home, 'Library/Fonts'),
      '/Library/Fonts',
      '/System/Library/Fonts',
      '/usr/share/fonts',
      join(home, '.fonts'),
    ]),
    maxConcurrentJobs: Number(process.env.LJOMA_MAX_JOBS ?? 1),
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
