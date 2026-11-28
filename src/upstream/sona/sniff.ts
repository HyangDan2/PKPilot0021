import type { CodecId } from './types';

/** ASCII read helper that never throws on a short buffer. */
export function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    const byte = bytes[offset + i];
    if (byte === undefined) return out;
    out += String.fromCharCode(byte);
  }
  return out;
}

function startsWith(bytes: Uint8Array, signature: number[]): boolean {
  if (bytes.length < signature.length) return false;
  return signature.every((byte, index) => bytes[index] === byte);
}

function indexOfAscii(bytes: Uint8Array, text: string, limit = 4096): number {
  const hay = Math.min(bytes.length, limit);
  outer: for (let i = 0; i + text.length <= hay; i += 1) {
    for (let j = 0; j < text.length; j += 1) {
      if (bytes[i + j] !== text.charCodeAt(j)) continue outer;
    }
    return i;
  }
  return -1;
}

/**
 * Reads the first bytes of a file and names the codec from the container
 * signature rather than trusting the extension. This is how an ALAC track
 * inside a `.m4a` gets routed to ffmpeg instead of failing in the browser.
 */
export function sniffCodec(head: Uint8Array): CodecId | null {
  if (!head || head.length < 4) return null;

  if (ascii(head, 0, 4) === 'fLaC') return 'flac';

  if (ascii(head, 0, 4) === 'OggS') {
    if (indexOfAscii(head, 'OpusHead', 512) >= 0) return 'opus';
    return 'ogg';
  }

  if (ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 4) === 'WAVE') return 'wav';
  if (ascii(head, 0, 4) === 'FORM' && (ascii(head, 8, 4) === 'AIFF' || ascii(head, 8, 4) === 'AIFC')) return 'aiff';

  if (ascii(head, 4, 4) === 'ftyp') {
    const brand = ascii(head, 8, 4);
    if (brand === 'M4A ' || brand === 'M4B ' || brand === 'mp42' || brand === 'isom' || brand === 'iso2' || brand === 'dash') {
      // ALAC is announced by an `alac` sample entry; the moov atom can sit late
      // in the file, so a 64 KiB probe finds it in every practical tagging.
      return indexOfAscii(head, 'alac', 65536) >= 0 ? 'alac' : 'm4a';
    }
    return 'm4a';
  }

  if (startsWith(head, [0x1a, 0x45, 0xdf, 0xa3, 0x93, 0x42, 0x82, 0x88])) {
    return indexOfAscii(head, 'A_OPUS', 8192) >= 0 || indexOfAscii(head, 'A_VORBIS', 8192) >= 0 ? 'mka' : 'mka';
  }

  if (startsWith(head, [0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11])) return 'wma';
  if (ascii(head, 0, 4) === 'MAC ') return 'ape';
  if (startsWith(head, [0x0b, 0x77])) return 'ac3';
  if (startsWith(head, [0x7f, 0xfe, 0x80, 0x01])) return 'dts';
  if (ascii(head, 0, 3) === 'MP+' || ascii(head, 0, 3) === 'MPCK') return 'mpc';
  if (ascii(head, 0, 4) === 'wvpk') return 'wavpack';
  if (ascii(head, 0, 4) === 'TTA1') return 'tta';
  if (ascii(head, 0, 4) === 'DSD ' || ascii(head, 0, 4) === 'FRM8') return 'dsd';
  if (ascii(head, 0, 4) === 'MThd') return 'midi';

  // MPEG audio, optionally behind an ID3v2 tag.
  if (ascii(head, 0, 3) === 'ID3') return 'mp3';
  for (let i = 0; i + 2 < Math.min(head.length, 8192); i += 1) {
    if (head[i] === 0xff && (head[i + 1] & 0xe0) === 0xe0) {
      // MPEG audio layer bits: 11/10/01 = Layer I/II/III, 00 = reserved,
      // which is exactly what an ADTS AAC frame leaves there.
      const layer = (head[i + 1] >> 1) & 0x03;
      return layer === 0 ? 'aac' : 'mp3';
    }
  }

  if (ascii(head, 0, 3) === 'ADT' || ascii(head, 0, 3) === 'ADIF') return 'aac';

  return null;
}
