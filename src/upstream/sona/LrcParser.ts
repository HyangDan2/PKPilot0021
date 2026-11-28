/**
 * `.lrc` sync-lyrics parser.
 *
 * Handles the tags real files carry — `[mm:ss]`, `[\d:mm:ss.xx]`, several
 * timestamps on one line, `[ti:]…[offset:]` metadata, and the enhanced
 * `<\d+:\d+\.\d+>` word timings (stripped, since the panel scrolls by line).
 */

export interface LrcLine {
  /** Seconds from the start of the track. */
  time: number;
  text: string;
}

export interface LrcMeta {
  title?: string;
  artist?: string;
  album?: string;
  author?: string;
  offsetMs?: number;
}

export interface ParsedLrc {
  lines: LrcLine[];
  meta: LrcMeta;
}

const STAMP = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const WORD_TAG = /<\d{1,3}:\d{1,2}(?:\.\d{1,3})?>/g;
const META = /^\[(ti|ar|al|by|offset|length|re|ve):(.*)\]$/i;

export function parseLrc(source: string): ParsedLrc {
  const lines: LrcLine[] = [];
  const meta: LrcMeta = {};
  if (!source) return { lines, meta };

  const text = source.replace(/^\uFEFF/, '');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const metaMatch = line.match(META);
    if (metaMatch) {
      const key = metaMatch[1].toLowerCase();
      const value = metaMatch[2].trim();
      if (key === 'ti') meta.title = value;
      else if (key === 'ar') meta.artist = value;
      else if (key === 'al') meta.album = value;
      else if (key === 'by') meta.author = value;
      else if (key === 'offset') meta.offsetMs = parseInt(value, 10) || 0;
      continue;
    }

    STAMP.lastIndex = 0;
    const stamps: number[] = [];
    let match: RegExpExecArray | null;
    let lastEnd = 0;
    while ((match = STAMP.exec(line)) !== null) {
      if (match.index !== lastEnd && stamps.length === 0) {
        // Text before the first stamp: not a timed line.
        break;
      }
      const minutes = Number(match[1]);
      const seconds = Number(match[2]);
      const fractionText = match[3] ?? '0';
      const fraction = Number(fractionText) / 10 ** fractionText.length;
      stamps.push(minutes * 60 + seconds + fraction);
      lastEnd = match.index + match[0].length;
    }
    if (!stamps.length) continue;

    const lyricText = line.slice(lastEnd).replace(WORD_TAG, '').trim();
    for (const time of stamps) lines.push({ time, text: lyricText });
  }

  lines.sort((a, b) => a.time - b.time);
  const offset = meta.offsetMs ?? 0;
  if (offset) {
    const shifted = lines.map((line) => ({ ...line, time: Math.max(0, line.time + offset / 1000) }));
    return { lines: shifted, meta };
  }
  return { lines, meta };
}

/**
 * Index of the line that should be highlighted at `position` (seconds).
 * Returns -1 before the first line starts.
 */
export function activeLineIndex(lines: LrcLine[], position: number): number {
  if (!lines.length) return -1;
  let low = 0;
  let high = lines.length - 1;
  let result = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (lines[mid].time <= position + 0.001) {
      result = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return result;
}

/** `3:07` — the player clock. */
export function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${rest.toString().padStart(2, '0')}`;
}

/** A tiny `.lrc` built from plain lines, used when a track has no lyrics file. */
export function lrcFromPlainText(title: string, body: string): string {
  const lines = body.split(/\r?\n/).filter((line) => line.trim());
  const step = 4;
  return [`[ti:${title}]`, ...lines.map((line, index) => `[${String(Math.floor((index * step) / 60)).padStart(2, '0')}:${String((index * step) % 60).padStart(2, '0')}.00]${line}`)].join('\n');
}
