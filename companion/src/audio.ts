/**
 * Audio decoding, WAV writing and peak measurement for the companion (C-02).
 *
 * The Studio keeps its audio in Web Audio buffers; the companion gets the same
 * material by asking FFmpeg for raw `f32le` at the mix rate. Decoding happens
 * one clip at a time and the result can be dropped again, so a long playlist is
 * never resident in memory all at once.
 */

import { spawn } from 'node:child_process';
import { existsSync, readFileSync, statSync, unlinkSync } from 'node:fs';
import { mkdir, open } from 'node:fs/promises';
import { dirname } from 'node:path';
import { runProcess } from './ffmpeg';

export interface ClipPcm {
  sampleRate: number;
  /** Planar channels, always stereo in the companion. */
  channels: Float32Array[];
  /** Mono fold, computed once: the analysis window reads it every frame. */
  mono?: Float32Array;
  duration: number;
  /** Peak-normalisation factor measured on the whole source file. */
  normalization: number;
  peak: number;
}

/** Decodes a media file to planar float PCM through FFmpeg. */
export function decodePcm(
  ffmpeg: string,
  file: string,
  sampleRate = 48000,
  channels = 2,
): Promise<Float32Array[]> {
  return new Promise((resolvePromise, reject) => {
    const args = [
      '-hide_banner', '-loglevel', 'error',
      '-i', file,
      '-map', '0:a:0',
      '-f', 'f32le', '-acodec', 'pcm_f32le',
      '-ac', String(channels), '-ar', String(sampleRate),
      'pipe:1',
    ];
    const child = spawn(ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
      if (stderr.length > 32_000) stderr = stderr.slice(-24_000);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`decode failed (${code}): ${stderr.split('\n').filter(Boolean).pop() ?? 'unknown error'}`));
        return;
      }
      const bytes = Buffer.concat(chunks);
      const frameCount = Math.floor(bytes.length / (4 * channels));
      // Buffer.concat pools allocations, so the byte offset is not guaranteed to
      // be 4-byte aligned; copy into a fresh aligned Float32Array when needed.
      const aligned = bytes.byteOffset % 4 === 0 ? bytes : Buffer.from(bytes);
      const view = new Float32Array(aligned.buffer, aligned.byteOffset, frameCount * channels);
      const planar: Float32Array[] = [];
      for (let channel = 0; channel < channels; channel += 1) planar.push(new Float32Array(frameCount));
      for (let frame = 0; frame < frameCount; frame += 1) {
        const base = frame * channels;
        for (let channel = 0; channel < channels; channel += 1) planar[channel][frame] = view[base + channel];
      }
      resolvePromise(planar);
    });
  });
}

/** Peak level of a file, measured by FFmpeg's own volumedetect (no full decode). */
export async function measurePeak(ffmpeg: string, file: string): Promise<number> {
  const result = await runProcess(ffmpeg, ['-hide_banner', '-nostats', '-i', file, '-af', 'volumedetect', '-f', 'null', '-'], {
    timeoutMs: 10 * 60_000,
  });
  const match = /max_volume:\s*(-?\d+(?:\.\d+)?) dB/.exec(result.stderr);
  if (!match) return 0;
  const db = Number(match[1]);
  if (!Number.isFinite(db)) return 0;
  return db <= -90 ? 0 : 10 ** (db / 20);
}

/** Loudness of an already decoded channel set (max absolute sample). */
export function pcmPeak(channels: Float32Array[]): number {
  let peak = 0;
  for (const channel of channels) {
    for (let i = 0; i < channel.length; i += 1) {
      const value = Math.abs(channel[i]);
      if (value > peak) peak = value;
    }
  }
  return peak;
}

/** Folds channels to mono the same way the preview's `monoMix` does. */
export function toMono(channels: Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0];
  const length = channels[0]?.length ?? 0;
  const mono = new Float32Array(length);
  for (const channel of channels) {
    for (let i = 0; i < length; i += 1) mono[i] += channel[i] ?? 0;
  }
  const scale = 1 / channels.length;
  for (let i = 0; i < length; i += 1) mono[i] *= scale;
  return mono;
}

// ── streaming WAV writer ───────────────────────────────────────────────────

/**
 * Writes a float32 WAV without holding the whole file in memory. Sizes are
 * patched on close; a partially written file is deleted on abort.
 */
export class WavWriter {
  private handle: Awaited<ReturnType<typeof open>> | null = null;
  private frames = 0;

  constructor(private readonly path: string, private readonly channels: number, private readonly sampleRate: number) {}

  async open(): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    this.handle = await open(this.path, 'w');
    await this.handle.write(Buffer.from(this.header(0)));
  }

  private header(frames: number): Buffer {
    const bytesPerSample = 4;
    const dataBytes = frames * this.channels * bytesPerSample;
    const header = Buffer.alloc(44);
    header.write('RIFF', 0, 'ascii');
    header.writeUInt32LE(36 + dataBytes, 4);
    header.write('WAVE', 8, 'ascii');
    header.write('fmt ', 12, 'ascii');
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(3, 20); // IEEE float
    header.writeUInt16LE(this.channels, 22);
    header.writeUInt32LE(this.sampleRate, 24);
    header.writeUInt32LE(this.sampleRate * this.channels * bytesPerSample, 28);
    header.writeUInt16LE(this.channels * bytesPerSample, 32);
    header.writeUInt16LE(bytesPerSample * 8, 34);
    header.write('data', 36, 'ascii');
    header.writeUInt32LE(dataBytes, 40);
    return header;
  }

  async writeBlock(planar: Float32Array[], frames: number): Promise<void> {
    if (!this.handle) throw new Error('WAV writer is not open');
    const interleaved = new Float32Array(frames * this.channels);
    for (let channel = 0; channel < this.channels; channel += 1) {
      const source = planar[channel] ?? planar[0];
      for (let i = 0; i < frames; i += 1) interleaved[i * this.channels + channel] = source[i] ?? 0;
    }
    await this.handle.write(Buffer.from(interleaved.buffer, interleaved.byteOffset, frames * this.channels * 4));
    this.frames += frames;
  }

  async close(): Promise<{ path: string; frames: number; bytes: number }> {
    if (!this.handle) throw new Error('WAV writer is not open');
    await this.handle.write(Buffer.from(this.header(this.frames)), 0, 44, 0);
    await this.handle.close();
    this.handle = null;
    const bytes = statSync(this.path).size;
    return { path: this.path, frames: this.frames, bytes };
  }

  async abort(): Promise<void> {
    try {
      await this.handle?.close();
    } catch {
      /* already closed */
    }
    this.handle = null;
    try {
      if (existsSync(this.path)) unlinkSync(this.path);
    } catch {
      /* best effort */
    }
  }
}

// ── sidecar assets ─────────────────────────────────────────────────────────

/**
 * Reads the header of a WAV the companion wrote: enough to know whether a
 * reused mix actually covers the range a segment is about to render.
 */
export function wavInfo(path: string): { sampleRate: number; channels: number; frames: number; duration: number } | null {
  try {
    const header = readFileSync(path).subarray(0, 44);
    if (header.toString('ascii', 0, 4) !== 'RIFF' || header.toString('ascii', 8, 12) !== 'WAVE') return null;
    const channels = header.readUInt16LE(22);
    const sampleRate = header.readUInt32LE(24);
    const bits = header.readUInt16LE(34);
    const dataBytes = header.readUInt32LE(40);
    const frames = Math.floor(dataBytes / (channels * (bits / 8)));
    return { sampleRate, channels, frames, duration: frames / sampleRate };
  } catch {
    return null;
  }
}

/** Reads an LRC sidecar next to the audio file (`song.mp3` → `song.lrc`). */
export function readLrcSidecar(audioPath: string): string | null {
  const base = audioPath.replace(/\.[^.\\/]+$/, '');
  for (const candidate of [`${base}.lrc`, `${base}.LRC`]) {
    try {
      if (existsSync(candidate)) return readFileSync(candidate, 'utf8');
    } catch {
      /* ignore */
    }
  }
  return null;
}

/** Writes embedded cover art to a file so the renderer can draw it. */
export async function extractArtwork(ffmpeg: string, audioPath: string, outPath: string): Promise<boolean> {
  const result = await runProcess(
    ffmpeg,
    ['-y', '-hide_banner', '-loglevel', 'error', '-i', audioPath, '-map', '0:v:0', '-frames:v', '1', '-vf', 'scale=1200:-1', outPath],
    { timeoutMs: 60_000 },
  );
  return result.code === 0 && existsSync(outPath) && statSync(outPath).size > 0;
}
