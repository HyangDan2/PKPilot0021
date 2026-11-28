/**
 * A dependency-free tag reader for the containers a local library meets:
 * ID3v2.2/2.3/2.4 (+ ID3v1 fallback), FLAC Vorbis comments, MP4 `ilst`,
 * Ogg Vorbis/Opus comments and RIFF `LIST/INFO`.
 *
 * It intentionally reads only what the library shelf shows — title, artist,
 * album, track number, year, cover art, sample rate, channels, bitrate and
 * duration where the container states them. Anything missing is filled after
 * decoding, when the AudioBuffer knows the exact length.
 */

export interface ArtworkData {
  mime: string;
  bytes: Uint8Array;
}

export interface ParsedMeta {
  title?: string;
  artist?: string;
  album?: string;
  trackNo?: number | null;
  year?: string | null;
  container: string;
  sampleRate?: number;
  channels?: number;
  bitrate?: number;
  duration?: number;
  artwork?: ArtworkData;
}

const textDecoderCache = new Map<string, TextDecoder>();
function decoder(label: string): TextDecoder {
  if (!textDecoderCache.has(label)) textDecoderCache.set(label, new TextDecoder(label));
  return textDecoderCache.get(label)!;
}

function u32(bytes: Uint8Array, at: number): number {
  return ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
}
function u16(bytes: Uint8Array, at: number): number {
  return (bytes[at] << 8) | bytes[at + 1];
}
/** RIFF lengths and rates are little-endian. */
function le32(bytes: Uint8Array, at: number): number {
  return ((bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8) | ((bytes[at + 2] ?? 0) << 16) | ((bytes[at + 3] ?? 0) << 24)) >>> 0;
}
function u64big(bytes: Uint8Array, at: number): bigint {
  let value = 0n;
  for (let i = 0; i < 8; i += 1) value = (value << 8n) | BigInt(bytes[at + i] ?? 0);
  return value;
}
function u64(bytes: Uint8Array, at: number): number {
  return u32(bytes, at) * 2 ** 32 + u32(bytes, at + 4);
}
function ascii(bytes: Uint8Array, at: number, len: number): string {
  let out = '';
  for (let i = 0; i < len; i += 1) out += String.fromCharCode(bytes[at + i] ?? 0);
  return out;
}
function syncsafe(bytes: Uint8Array, at: number): number {
  return ((bytes[at] & 0x7f) << 21) | ((bytes[at + 1] & 0x7f) << 14) | ((bytes[at + 2] & 0x7f) << 7) | (bytes[at + 3] & 0x7f);
}

function decodeText(bytes: Uint8Array, encoding: number): string {
  if (!bytes.length) return '';
  try {
    if (encoding === 0) return decoder('iso-8859-1').decode(bytes).replace(/\0.*$/s, '').trim();
    if (encoding === 1) {
      if (bytes[0] === 0xff && bytes[1] === 0xfe) return decoder('utf-16le').decode(bytes.subarray(2)).replace(/\0.*$/s, '').trim();
      if (bytes[0] === 0xfe && bytes[1] === 0xff) return decoder('utf-16be').decode(bytes.subarray(2)).replace(/\0.*$/s, '').trim();
      return decoder('utf-16le').decode(bytes).replace(/\0.*$/s, '').trim();
    }
    if (encoding === 2) return decoder('utf-16be').decode(bytes).replace(/\0.*$/s, '').trim();
    return decoder('utf-8').decode(bytes).replace(/\0.*$/s, '').trim();
  } catch {
    return '';
  }
}

/** NUL-terminated latin1 string starting at `at`; returns [text, nextOffset]. */
function cString(bytes: Uint8Array, at: number): [string, number] {
  let end = at;
  while (end < bytes.length && bytes[end] !== 0) end += 1;
  return [ascii(bytes, at, end - at), end + 1];
}

/* ── ID3v2 ──────────────────────────────────────────────────────────────── */

const ID3_FRAME: Record<string, 'title' | 'artist' | 'album' | 'track' | 'year' | 'genre' | 'artwork'> = {
  TIT2: 'title', TT2: 'title',
  TPE1: 'artist', TP1: 'artist', TPE2: 'artist',
  TALB: 'album', TAL: 'album',
  TRCK: 'track', TRK: 'track',
  TYER: 'year', TDRC: 'year', TYE: 'year',
  TCON: 'genre', TCO: 'genre',
  APIC: 'artwork', PIC: 'artwork',
};

function parseId3v2(bytes: Uint8Array, out: ParsedMeta): number {
  const major = bytes[3];
  const flags = bytes[5];
  const size = syncsafe(bytes, 6);
  let at = 10;
  if (flags & 0x40) {
    // Extended header: v2.3 size excludes itself, v2.4 size includes itself.
    const extSize = major >= 4 ? syncsafe(bytes, at) : u32(bytes, at) + 4;
    at += Math.max(4, extSize);
  }
  const end = Math.min(bytes.length, 10 + size);
  while (at < end) {
    let id = '';
    let frameSize = 0;
    let headerSize = 10;
    if (major === 2) {
      id = ascii(bytes, at, 3);
      if (!/^[A-Z0-9]{3}$/.test(id)) break;
      frameSize = (bytes[at + 3] << 16) | (bytes[at + 4] << 8) | bytes[at + 5];
      headerSize = 6;
    } else {
      id = ascii(bytes, at, 4);
      if (!/^[A-Z0-9]{4}$/.test(id)) break;
      frameSize = major >= 4 ? syncsafe(bytes, at + 4) : u32(bytes, at + 4);
      headerSize = 10;
    }
    const body = at + headerSize;
    if (frameSize <= 0 || body + frameSize > bytes.length) break;
    const field = ID3_FRAME[id];
    if (field) {
      const frame = bytes.subarray(body, body + frameSize);
      if (field === 'artwork') {
        if (!out.artwork && frame.length > 12) {
          const enc = frame[0];
          if (major === 2) {
            const [format] = cString(frame, 1);
            const mime = format.toLowerCase() === 'png' ? 'image/png' : 'image/jpeg';
            let cursor = format.length + 2; // format + NUL
            cursor += 1; // picture type
            const [, afterDesc] = cString(frame, cursor);
            out.artwork = { mime, bytes: frame.subarray(afterDesc) };
          } else {
            const [mime, afterMime] = cString(frame, 1);
            let cursor = afterMime + 1; // picture type
            const [, afterDesc] = enc === 1 || enc === 2 ? utf16CString(frame, cursor) : cString(frame, cursor);
            out.artwork = { mime: mime || 'image/jpeg', bytes: frame.subarray(afterDesc) };
          }
        }
      } else {
        const enc = frame[0];
        const text = decodeText(frame.subarray(1), enc);
        if (field === 'track') out.trackNo = parseInt(text.split('/')[0], 10) || null;
        else if (field === 'year') out.year = text.slice(0, 4) || null;
        else if (field !== 'genre' && !out[field]) out[field] = text;
      }
    }
    at = body + frameSize;
  }
  return 10 + size;
}

function utf16CString(bytes: Uint8Array, at: number): [string, number] {
  let end = at;
  while (end + 1 < bytes.length && !(bytes[end] === 0 && bytes[end + 1] === 0)) end += 2;
  return [decodeText(bytes.subarray(at, end), 1), end + 2];
}

function parseId3v1(bytes: Uint8Array, out: ParsedMeta) {
  if (bytes.length < 128) return;
  const at = bytes.length - 128;
  if (ascii(bytes, at, 3) !== 'TAG') return;
  const read = (offset: number, len: number) => {
    let text = ascii(bytes, at + offset, len).replace(/\0.*$/s, '').trim();
    try {
      text = decoder('iso-8859-1').decode(bytes.subarray(at + offset, at + offset + len)).replace(/\0.*$/s, '').trim();
    } catch {
      /* keep ascii */
    }
    return text;
  };
  if (!out.title) out.title = read(3, 30) || undefined;
  if (!out.artist) out.artist = read(33, 30) || undefined;
  if (!out.album) out.album = read(63, 30) || undefined;
  if (!out.year) out.year = read(93, 4) || undefined;
}

/* ── MPEG/ADTS frame header (bitrate, sample rate) ──────────────────────── */

const BITRATES_V1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
const BITRATES_V1_L2 = [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 0];
const BITRATES_V1_L1 = [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448, 0];
const SAMPLE_RATES = [44100, 48000, 32000, 0];

export function parseMpegFrame(bytes: Uint8Array, out: ParsedMeta, from = 0): boolean {
  for (let i = from; i + 4 < Math.min(bytes.length, from + 8192); i += 1) {
    if (bytes[i] !== 0xff || (bytes[i + 1] & 0xe0) !== 0xe0) continue;
    const versionBits = (bytes[i + 1] >> 3) & 0x03; // 3=MPEG1, 2=MPEG2, 0=MPEG2.5
    const layerBits = (bytes[i + 1] >> 1) & 0x03; // 3=L1, 2=L2, 1=L3
    const bitrateIndex = (bytes[i + 2] >> 4) & 0x0f;
    const rateIndex = (bytes[i + 2] >> 2) & 0x03;
    if (versionBits === 1 || layerBits === 0 || bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3) continue;
    const table = layerBits === 3 ? BITRATES_V1_L1 : layerBits === 2 ? BITRATES_V1_L2 : BITRATES_V1_L3;
    const kbps = table[bitrateIndex];
    if (!kbps) continue;
    out.bitrate = kbps * 1000;
    const base = SAMPLE_RATES[rateIndex];
    out.sampleRate = versionBits === 3 ? base : versionBits === 2 ? base / 2 : base / 4;
    out.channels = ((bytes[i + 3] >> 6) & 0x03) === 3 ? 1 : 2;
    return true;
  }
  return false;
}

/* ── FLAC ───────────────────────────────────────────────────────────────── */

function parseFlac(bytes: Uint8Array, out: ParsedMeta): boolean {
  if (ascii(bytes, 0, 4) !== 'fLaC') return false;
  out.container = 'FLAC';
  let at = 4;
  while (at + 4 <= bytes.length) {
    const header = bytes[at];
    const last = (header & 0x80) !== 0;
    const type = header & 0x7f;
    const length = (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3];
    const body = at + 4;
    if (body + length > bytes.length) break;
    if (type === 0 && length >= 34) {
      const packed = u64big(bytes, body + 10);
      out.sampleRate = Number(packed >> 44n);
      out.channels = Number((packed >> 41n) & 0x07n) + 1;
      const totalSamples = Number(packed & 0xfffffffffn);
      if (out.sampleRate) out.duration = totalSamples / out.sampleRate;
    } else if (type === 4) {
      parseVorbisComments(bytes.subarray(body, body + length), out);
    } else if (type === 6 && !out.artwork && length > 32) {
      try {
        let cursor = body;
        const mimeLength = u32(bytes, cursor);
        cursor += 4;
        const mime = ascii(bytes, cursor, mimeLength);
        cursor += mimeLength;
        const descLength = u32(bytes, cursor);
        cursor += 4 + descLength;
        cursor += 16; // width, height, depth, colors
        const dataLength = u32(bytes, cursor);
        cursor += 4;
        if (dataLength > 0 && cursor + dataLength <= body + length) {
          out.artwork = { mime: mime || 'image/jpeg', bytes: bytes.subarray(cursor, cursor + dataLength) };
        }
      } catch {
        /* malformed picture block */
      }
    }
    if (last) break;
    at = body + length;
  }
  if (out.bitrate == null && out.duration && out.sampleRate) {
    out.bitrate = Math.round((bytes.length * 8) / out.duration);
  }
  return true;
}

function parseVorbisComments(bytes: Uint8Array, out: ParsedMeta): boolean {
  let at = 0;
  // Vendor length + vendor string, then the comment count.
  if (bytes.length < 8) return false;
  const vendorLength = bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24);
  at += 4 + vendorLength;
  if (bytes[at] === 0x03 && ascii(bytes, at + 1, 6) === 'vorbis') at += 7;
  if (at + 4 > bytes.length) return false;
  const count = bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24);
  at += 4;
  for (let i = 0; i < count && at + 4 <= bytes.length; i += 1) {
    const len = bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24);
    at += 4;
    if (len < 0 || at + len > bytes.length) break;
    const entry = decoder('utf-8').decode(bytes.subarray(at, at + len));
    at += len;
    const [key, ...rest] = entry.split('=');
    const value = rest.join('=').trim();
    if (!value) continue;
    const k = key.toUpperCase();
    if (k === 'TITLE' && !out.title) out.title = value;
    else if ((k === 'ARTIST' || k === 'ALBUMARTIST') && !out.artist) out.artist = value;
    else if (k === 'ALBUM' && !out.album) out.album = value;
    else if (k === 'TRACKNUMBER' && out.trackNo == null) out.trackNo = parseInt(value, 10) || null;
    else if ((k === 'DATE' || k === 'YEAR') && !out.year) out.year = value.slice(0, 4);
    else if (k === 'METADATA_BLOCK_PICTURE' && !out.artwork) {
      try {
        const binary = atob(value);
        const picture = new Uint8Array(binary.length);
        for (let j = 0; j < binary.length; j += 1) picture[j] = binary.charCodeAt(j);
        // A FLAC picture block is itself a big-endian picture structure.
        const mimeLength = u32(picture, 0);
        const mime = ascii(picture, 4, mimeLength);
        let cursor = 4 + mimeLength;
        const descLength = u32(picture, cursor);
        cursor += 4 + descLength + 16;
        const dataLength = u32(picture, cursor);
        cursor += 4;
        if (dataLength > 0 && cursor + dataLength <= picture.length) {
          out.artwork = { mime: mime || 'image/jpeg', bytes: picture.subarray(cursor, cursor + dataLength) };
        }
      } catch {
        /* ignore */
      }
    }
  }
  return true;
}

/* ── Ogg ────────────────────────────────────────────────────────────────── */

function parseOgg(bytes: Uint8Array, out: ParsedMeta): boolean {
  if (ascii(bytes, 0, 4) !== 'OggS') return false;
  out.container = 'OGG';
  let at = 0;
  let packet = 0;
  while (at + 27 < bytes.length && packet < 3) {
    if (ascii(bytes, at, 4) !== 'OggS') break;
    const segments = bytes[at + 26];
    const tableEnd = at + 27 + segments;
    let bodyLength = 0;
    for (let i = 0; i < segments; i += 1) bodyLength += bytes[at + 27 + i];
    const body = tableEnd;
    if (body + bodyLength > bytes.length) break;
    const data = bytes.subarray(body, body + bodyLength);
    if (packet === 1) {
      if (ascii(data, 1, 6) === 'vorbis') parseVorbisComments(data, out);
      else if (ascii(data, 0, 8) === 'OpusHead') {
        out.container = 'OGG/Opus';
        out.channels = data[9];
        out.sampleRate = 48000;
      } else if (ascii(data, 0, 7) === 'OpusTags') {
        parseVorbisComments(data.subarray(8), out);
      }
    }
    at = body + bodyLength;
    packet += 1;
  }
  return true;
}

/* ── MP4 / M4A ──────────────────────────────────────────────────────────── */

function walkAtoms(bytes: Uint8Array, start: number, end: number, visit: (type: string, body: number, bodyEnd: number, atomStart: number, headerSize: number) => void) {
  let at = start;
  while (at + 8 <= end) {
    let size = u32(bytes, at);
    const type = ascii(bytes, at + 4, 4);
    let headerSize = 8;
    if (size === 1) {
      size = u64(bytes, at + 8);
      headerSize = 16;
    } else if (size === 0) {
      size = end - at;
    }
    if (size < headerSize || at + size > end) break;
    visit(type, at + headerSize, at + size, at, headerSize);
    at += size;
  }
}

function parseMp4(bytes: Uint8Array, out: ParsedMeta): boolean {
  if (ascii(bytes, 4, 4) !== 'ftyp') return false;
  out.container = 'MP4';
  let sawIlst = false;
  const walkIlst = (start: number, end: number) => {
    walkAtoms(bytes, start, end, (type, body, bodyEnd) => {
      if (type === 'data' && body + 8 <= bodyEnd) {
        // handled by the item visitor
        return;
      }
      const itemStart = body;
      let value = '';
      let trackNo: number | null = null;
      let artwork: ArtworkData | undefined;
      walkAtoms(bytes, itemStart, bodyEnd, (child, childBody, childEnd) => {
        if (child !== 'data' || childBody + 8 > childEnd) return;
        const dataType = u32(bytes, childBody) & 0x00ffffff;
        const payload = bytes.subarray(childBody + 8, childEnd);
        if (dataType === 1) value = decoder('utf-8').decode(payload).trim();
        else if (dataType === 13 || dataType === 14) artwork = { mime: dataType === 14 ? 'image/png' : 'image/jpeg', bytes: payload };
        else if (dataType === 0 && payload.length >= 8 && type === 'trkn') trackNo = u16(payload, 2);
        else if (dataType === 21 && payload.length >= 2) trackNo = payload[1];
      });
      if (type === '\u00a9nam' && value && !out.title) out.title = value;
      else if ((type === '\u00a9ART' || type === 'aART') && value && !out.artist) out.artist = value;
      else if (type === '\u00a9alb' && value && !out.album) out.album = value;
      else if (type === '\u00a9day' && value && !out.year) out.year = value.slice(0, 4);
      else if (type === 'trkn' && trackNo != null && out.trackNo == null) out.trackNo = trackNo;
      else if (type === 'covr' && artwork && !out.artwork) out.artwork = artwork;
    });
  };
  const walk = (start: number, end: number) => {
    walkAtoms(bytes, start, end, (type, body, bodyEnd, atomStart, headerSize) => {
      if (type === 'moov' || type === 'udta' || type === 'trak' || type === 'mdia') walk(body, bodyEnd);
      else if (type === 'meta') walk(body + 4, bodyEnd);
      else if (type === 'ilst') {
        sawIlst = true;
        walkIlst(body, bodyEnd);
      } else if (type === 'mvhd') {
        const version = bytes[body];
        if (version === 0 && body + 20 <= bodyEnd) {
          const timescale = u32(bytes, body + 12);
          const duration = u32(bytes, body + 16);
          if (timescale) out.duration = duration / timescale;
        } else if (version === 1 && body + 32 <= bodyEnd) {
          const timescale = u32(bytes, body + 20);
          const duration = u64(bytes, body + 24);
          if (timescale) out.duration = duration / timescale;
        }
      } else if (type === 'mdhd') {
        const version = bytes[body];
        if (version === 0 && body + 20 <= bodyEnd) {
          const timescale = u32(bytes, body + 12);
          if (timescale && !out.sampleRate) out.sampleRate = timescale;
        }
      } else if (type === 'esds' || type === 'alac') {
        if (type === 'alac' && !out.container.includes('ALAC')) out.container = 'MP4/ALAC';
      }
      void atomStart;
      void headerSize;
    });
  };
  walk(0, bytes.length);
  void sawIlst;
  return true;
}

/* ── WAV ────────────────────────────────────────────────────────────────── */

function parseWav(bytes: Uint8Array, out: ParsedMeta): boolean {
  if (ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WAVE') return false;
  out.container = 'WAV';
  let at = 12;
  let byteRate = 0;
  while (at + 8 <= bytes.length) {
    const id = ascii(bytes, at, 4);
    const size = le32(bytes, at + 4);
    const body = at + 8;
    if (id === 'fmt ' && body + 16 <= bytes.length) {
      out.channels = bytes[body + 2] | (bytes[body + 3] << 8);
      out.sampleRate = le32(bytes, body + 4);
      byteRate = le32(bytes, body + 8);
      if (byteRate) out.bitrate = byteRate * 8;
    } else if (id === 'data' && byteRate) {
      out.duration = size / byteRate;
    } else if (id === 'LIST' && ascii(bytes, body, 4) === 'INFO') {
      let cursor = body + 4;
      while (cursor + 8 <= Math.min(bytes.length, body + size)) {
        const key = ascii(bytes, cursor, 4);
        const len = le32(bytes, cursor + 4);
        const value = decoder('utf-8').decode(bytes.subarray(cursor + 8, Math.min(bytes.length, cursor + 8 + Math.max(0, len)))).replace(/\0.*$/s, '').trim();
        if (key === 'INAM' && value && !out.title) out.title = value;
        else if (key === 'IART' && value && !out.artist) out.artist = value;
        else if (key === 'IPRD' && value && !out.album) out.album = value;
        else if (key === 'ICRD' && value && !out.year) out.year = value.slice(0, 4);
        cursor += 8 + len + (len % 2);
      }
    }
    at = body + size + (size % 2);
  }
  return true;
}

/** Detects the container and fills whatever tags it carries. */
export function parseMetadataBytes(bytes: Uint8Array): ParsedMeta {
  const out: ParsedMeta = { container: 'Unknown' };
  if (ascii(bytes, 0, 3) === 'ID3') {
    parseId3v2(bytes, out);
    out.container = `MPEG/ID3v2.${bytes[3]}`;
  }
  if (parseFlac(bytes, out)) return out;
  if (parseMp4(bytes, out)) return out;
  if (parseOgg(bytes, out)) return out;
  if (parseWav(bytes, out)) return out;
  if (ascii(bytes, 0, 4) === 'FORM') {
    out.container = 'AIFF';
    return out;
  }
  if (ascii(bytes, 0, 4) === 'MAC ') {
    out.container = 'APE';
    return out;
  }
  if (ascii(bytes, 0, 4) === 'wvpk') {
    out.container = 'WavPack';
    return out;
  }
  if (bytes[0] === 0x30 && bytes[1] === 0x26 && bytes[2] === 0xb2 && bytes[3] === 0x75) {
    out.container = 'ASF/WMA';
    return out;
  }
  if (bytes[0] === 0x0b && bytes[1] === 0x77) {
    out.container = 'AC-3';
    return out;
  }
  if (out.sampleRate == null && (out.container.startsWith('MPEG') || out.container === 'Unknown')) {
    // Start after the ID3v2 block: its bytes can hold sequences that look like
    // a frame header, and the tag says exactly where the audio begins.
    const tagBytes = ascii(bytes, 0, 3) === 'ID3' ? 10 + syncsafe(bytes, 6) : 0;
    parseMpegFrame(bytes, out, tagBytes);
  }
  if (out.container === 'Unknown') out.container = out.sampleRate ? 'MPEG' : 'Unknown';
  if (!out.title && !out.artist) parseId3v1(bytes, out);
  return out;
}

/** Reads the head (and ID3v1 tail) of a file and parses it. */
export async function parseFileMetadata(file: Blob & { name?: string }, headBytes = 4 * 1024 * 1024): Promise<ParsedMeta> {
  const head = new Uint8Array(await file.slice(0, Math.min(file.size, headBytes)).arrayBuffer());
  const meta = parseMetadataBytes(head);
  if (file.size > headBytes) {
    const tail = new Uint8Array(await file.slice(Math.max(0, file.size - 128)).arrayBuffer());
    parseId3v1(tail, meta);
  }
  if (meta.bitrate == null && meta.duration && meta.duration > 0) {
    meta.bitrate = Math.round((file.size * 8) / meta.duration);
  }
  /* A CBR MPEG stream says its bitrate in the first frame and its length in
     the file size, so the shelf can show a time before the file is decoded. */
  if (meta.duration == null && meta.bitrate && meta.container.startsWith('MPEG')) {
    const tagBytes = ascii(head, 0, 3) === 'ID3' ? 10 + syncsafe(head, 6) : 0;
    const audioBytes = file.size - tagBytes;
    if (audioBytes > 0) meta.duration = (audioBytes * 8) / meta.bitrate;
  }
  return meta;
}
