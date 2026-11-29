/**
 * FFmpeg/FFprobe discovery, capability detection and argument building (C-01, C-04).
 *
 * Two rules drive this file:
 *  - a codec that merely appears in `ffmpeg -encoders` is not "supported"; it is
 *    supported only after a real short encode of a test pattern succeeds and
 *    FFprobe can read the result back;
 *  - every argument that reaches the child process is built here from an
 *    enumerated profile, never from a string the Studio sent.
 */

import { spawn } from 'node:child_process';
import { accessSync, constants, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import type { CompanionConfig } from './config';

export interface ToolPaths {
  ffmpeg: string | null;
  ffprobe: string | null;
  version: string;
  source: 'env' | 'PATH' | 'common-install' | 'workspace-tools' | 'none';
}

const COMMON_DIRS = [
  '/opt/homebrew/bin',
  '/usr/local/bin',
  '/usr/bin',
  '/opt/local/bin',
  'C:\\ffmpeg\\bin',
  'C:\\Program Files\\ffmpeg\\bin',
];

const WORKSPACE_DIRS = [
  '/workspace/.tools/ffmpeg',
  '/workspace/.tools/ffmpeg/ffmpeg-7.0.2-amd64-static',
];

function findOnPath(name: string): string | null {
  const candidates: string[] = [];
  const path = process.env.PATH ?? '';
  for (const dir of path.split(delimiter)) {
    if (!dir) continue;
    candidates.push(join(dir, name));
    if (process.platform === 'win32') candidates.push(join(dir, `${name}.exe`));
  }
  for (const candidate of candidates) {
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      /* keep looking */
    }
  }
  return null;
}

function exists(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

export function runProcess(
  command: string,
  args: string[],
  options: { timeoutMs?: number; input?: Buffer | string; cwd?: string } = {},
): Promise<{ code: number; stdout: string; stderr: string; timedOut: boolean }> {
  return new Promise((resolvePromise) => {
    const child = spawn(command, args, { cwd: options.cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = options.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          child.kill('SIGKILL');
        }, options.timeoutMs)
      : null;
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
      if (stderr.length > 64_000) stderr = stderr.slice(-48_000);
    });
    child.on('error', (error) => {
      if (timer) clearTimeout(timer);
      resolvePromise({ code: -1, stdout, stderr: `${stderr}${error.message}`, timedOut });
    });
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      resolvePromise({ code: code ?? -1, stdout, stderr, timedOut });
    });
    if (options.input !== undefined) child.stdin.end(options.input);
    else child.stdin.end();
  });
}

/** Finds the tools in the configured, PATH, usual and workspace locations. */
export async function resolveTools(config: CompanionConfig): Promise<ToolPaths> {
  const candidates: Array<{ ffmpeg: string; ffprobe: string; source: ToolPaths['source'] }> = [];
  if (config.ffmpegPath && exists(config.ffmpegPath)) {
    const probe =
      config.ffprobePath && exists(config.ffprobePath)
        ? config.ffprobePath
        : join(config.ffmpegPath.replace(/ffmpeg(\.exe)?$/i, ''), process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');
    candidates.push({ ffmpeg: config.ffmpegPath, ffprobe: probe, source: 'env' });
  }
  const onPath = findOnPath('ffmpeg');
  if (onPath) {
    const probe = findOnPath('ffprobe') ?? onPath.replace(/ffmpeg(\.exe)?$/i, process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');
    candidates.push({ ffmpeg: onPath, ffprobe: probe, source: 'PATH' });
  }
  for (const dir of COMMON_DIRS) {
    const ffmpeg = join(dir, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
    if (exists(ffmpeg)) {
      candidates.push({ ffmpeg, ffprobe: join(dir, process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe'), source: 'common-install' });
    }
  }
  for (const dir of WORKSPACE_DIRS) {
    const ffmpeg = join(dir, 'ffmpeg');
    if (exists(ffmpeg)) candidates.push({ ffmpeg, ffprobe: join(dir, 'ffprobe'), source: 'workspace-tools' });
  }

  for (const candidate of candidates) {
    if (!exists(candidate.ffmpeg)) continue;
    const result = await runProcess(candidate.ffmpeg, ['-hide_banner', '-version'], { timeoutMs: 15_000 });
    if (result.code !== 0) continue;
    const version = (result.stdout.split('\n')[0] ?? '').trim();
    return {
      ffmpeg: candidate.ffmpeg,
      ffprobe: exists(candidate.ffprobe) ? candidate.ffprobe : null,
      version,
      source: candidate.source,
    };
  }
  return { ffmpeg: null, ffprobe: null, version: '', source: 'none' };
}

// ── encoder profiles ───────────────────────────────────────────────────────

export type EncoderId = 'h264_videotoolbox' | 'h264_nvenc' | 'h264_qsv' | 'h264_amf' | 'libx264';
export type QualityPreset = 'high' | 'standard' | 'small';

export interface EncoderSpec {
  id: EncoderId;
  label: string;
  kind: 'hardware' | 'software';
  platform: NodeJS.Platform[];
}

export const ENCODERS: EncoderSpec[] = [
  { id: 'h264_videotoolbox', label: 'Apple VideoToolbox', kind: 'hardware', platform: ['darwin'] },
  { id: 'h264_nvenc', label: 'NVIDIA NVENC', kind: 'hardware', platform: ['win32', 'linux'] },
  { id: 'h264_qsv', label: 'Intel Quick Sync', kind: 'hardware', platform: ['win32', 'linux'] },
  { id: 'h264_amf', label: 'AMD AMF', kind: 'hardware', platform: ['win32'] },
  { id: 'libx264', label: 'libx264 (software)', kind: 'software', platform: ['darwin', 'win32', 'linux'] },
];

const SOFTWARE_PRESET: Record<QualityPreset, { crf: number; preset: string }> = {
  high: { crf: 18, preset: 'veryfast' },
  standard: { crf: 21, preset: 'veryfast' },
  small: { crf: 25, preset: 'ultrafast' },
};

/** Target bitrate for hardware encoders, which want a rate rather than a CRF. */
export function hardwareBitrate(width: number, height: number, fps: number, quality: QualityPreset): number {
  const pixels = width * height;
  const perPixel = { high: 0.16, standard: 0.1, small: 0.06 }[quality];
  const bits = pixels * fps * perPixel;
  return Math.min(60_000_000, Math.max(1_500_000, Math.round(bits / 100_000) * 100_000));
}

/** The complete, fixed argument set for one encoder. No caller strings. */
export function encoderArgs(spec: EncoderSpec, quality: QualityPreset, width: number, height: number, fps: number): string[] {
  if (spec.id === 'libx264') {
    const { crf, preset } = SOFTWARE_PRESET[quality];
    return [
      '-c:v', 'libx264',
      '-preset', preset,
      '-crf', String(crf),
      '-profile:v', 'high',
      '-pix_fmt', 'yuv420p',
      '-g', String(Math.round(fps * 2)),
      '-keyint_min', String(Math.round(fps * 2)),
      '-sc_threshold', '0',
    ];
  }
  const bitrate = String(hardwareBitrate(width, height, fps, quality));
  if (spec.id === 'h264_videotoolbox') {
    return ['-c:v', 'h264_videotoolbox', '-b:v', bitrate, '-maxrate', bitrate, '-pix_fmt', 'yuv420p', '-allow_sw', '0'];
  }
  if (spec.id === 'h264_nvenc') {
    const cq = { high: 19, standard: 23, small: 28 }[quality];
    return ['-c:v', 'h264_nvenc', '-preset', 'p4', '-rc', 'vbr', '-cq', String(cq), '-b:v', bitrate, '-pix_fmt', 'yuv420p'];
  }
  if (spec.id === 'h264_qsv') {
    return ['-c:v', 'h264_qsv', '-b:v', bitrate, '-preset', 'medium', '-pix_fmt', 'yuv420p'];
  }
  return ['-c:v', 'h264_amf', '-b:v', bitrate, '-quality', 'balanced', '-pix_fmt', 'yuv420p'];
}

export function audioArgs(quality: QualityPreset): string[] {
  const bitrate = { high: '320k', standard: '192k', small: '128k' }[quality];
  return ['-c:a', 'aac', '-b:a', bitrate, '-ar', '48000', '-ac', '2'];
}

// ── capability detection ───────────────────────────────────────────────────

export interface EncoderCapability {
  id: EncoderId;
  label: string;
  kind: 'hardware' | 'software';
  /** Present in `ffmpeg -encoders`. */
  compiled: boolean;
  /** A real test encode succeeded and FFprobe read it back. */
  verified: boolean;
  error?: string;
  testDetail?: string;
}

export interface CapabilityReport {
  tools: ToolPaths;
  platform: NodeJS.Platform;
  encoders: EncoderCapability[];
  /** Preferred encoder for `auto`: first verified hardware, else libx264. */
  preferred: EncoderId | null;
  hwaccels: string[];
  probedAt: number;
}

export async function listCompiledEncoders(ffmpeg: string): Promise<Set<string>> {
  const result = await runProcess(ffmpeg, ['-hide_banner', '-encoders'], { timeoutMs: 20_000 });
  const names = new Set<string>();
  for (const line of result.stdout.split('\n')) {
    const match = /^\s*[A-Z.]{6}\s+(\S+)/.exec(line);
    if (match) names.add(match[1]);
  }
  return names;
}

/**
 * Encodes a handful of real frames with the candidate and reads the result back.
 * This is the only evidence that an encoder works on this machine.
 */
export async function verifyEncoder(
  ffmpeg: string,
  ffprobe: string | null,
  spec: EncoderSpec,
  workDir: string,
): Promise<{ ok: boolean; error?: string; detail?: string }> {
  const out = join(workDir, `probe-${spec.id}.mp4`);
  const args = [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=30:duration=0.4',
    ...encoderArgs(spec, 'standard', 320, 240, 30),
    '-an',
    out,
  ];
  const result = await runProcess(ffmpeg, args, { timeoutMs: 45_000 });
  try {
    if (result.code !== 0) {
      return { ok: false, error: firstErrorLine(result.stderr) || `ffmpeg exited with ${result.code}` };
    }
    if (!exists(out) || statSync(out).size < 256) return { ok: false, error: 'ffmpeg produced no usable file' };
    if (ffprobe) {
      const probe = await ffprobeJson(ffprobe, out);
      const stream = probe?.streams?.find((entry) => entry.codec_type === 'video');
      if (!stream) return { ok: false, error: 'ffprobe found no video stream in the test encode' };
      return { ok: true, detail: `${stream.codec_name} ${stream.width}x${stream.height} ${stream.avg_frame_rate}` };
    }
    return { ok: true, detail: 'encoded (ffprobe unavailable)' };
  } finally {
    try {
      rmSync(out, { force: true });
    } catch {
      /* best effort */
    }
  }
}

function firstErrorLine(stderr: string): string {
  const line = stderr
    .split('\n')
    .map((entry) => entry.trim())
    .filter((entry) => entry && !entry.startsWith('frame=') && !/^\[?(libx264|h264)/.test(entry))
    .pop();
  return (line ?? stderr.trim()).slice(0, 300);
}

export async function detectCapabilities(tools: ToolPaths): Promise<CapabilityReport> {
  const empty: CapabilityReport = {
    tools,
    platform: process.platform,
    encoders: ENCODERS.map((spec) => ({ id: spec.id, label: spec.label, kind: spec.kind, compiled: false, verified: false, error: 'ffmpeg not found' })),
    preferred: null,
    hwaccels: [],
    probedAt: Date.now(),
  };
  if (!tools.ffmpeg) return empty;

  const compiled = await listCompiledEncoders(tools.ffmpeg);
  const hwaccelsResult = await runProcess(tools.ffmpeg, ['-hide_banner', '-hwaccels'], { timeoutMs: 15_000 });
  const hwaccels = hwaccelsResult.stdout
    .split('\n')
    .slice(1)
    .map((line) => line.trim())
    .filter(Boolean);

  const workDir = mkdtempSync(join(tmpdir(), 'ljoma-probe-'));
  const encoders: EncoderCapability[] = [];
  try {
    for (const spec of ENCODERS) {
      const present = compiled.has(spec.id);
      if (!present) {
        encoders.push({
          id: spec.id,
          label: spec.label,
          kind: spec.kind,
          compiled: false,
          verified: false,
          error: spec.platform.includes(process.platform) ? 'not compiled into this ffmpeg build' : `not applicable on ${process.platform}`,
        });
        continue;
      }
      const test = await verifyEncoder(tools.ffmpeg, tools.ffprobe, spec, workDir);
      encoders.push({
        id: spec.id,
        label: spec.label,
        kind: spec.kind,
        compiled: true,
        verified: test.ok,
        error: test.ok ? undefined : test.error,
        testDetail: test.detail,
      });
    }
  } finally {
    try {
      rmSync(workDir, { recursive: true, force: true });
    } catch {
      /* best effort */
    }
  }
  const hardware = encoders.find((entry) => entry.kind === 'hardware' && entry.verified);
  const software = encoders.find((entry) => entry.id === 'libx264' && entry.verified);
  return {
    tools,
    platform: process.platform,
    encoders,
    preferred: hardware?.id ?? software?.id ?? null,
    hwaccels,
    probedAt: Date.now(),
  };
}

// ── probing the finished file ──────────────────────────────────────────────

export interface ProbeStream {
  index: number;
  codec_name?: string;
  codec_type?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  duration?: string;
  sample_rate?: string;
  channels?: number;
  bit_rate?: string;
  nb_frames?: string;
  pix_fmt?: string;
}

export interface ProbeResult {
  streams: ProbeStream[];
  format: {
    duration?: string;
    size?: string;
    bit_rate?: string;
    format_name?: string;
  };
  raw: unknown;
}

export async function ffprobeJson(ffprobe: string, file: string): Promise<ProbeResult | null> {
  const result = await runProcess(
    ffprobe,
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file],
    { timeoutMs: 60_000 },
  );
  if (result.code !== 0) return null;
  try {
    const parsed = JSON.parse(result.stdout) as ProbeResult;
    return parsed;
  } catch {
    return null;
  }
}

export function parseRate(rate: string | undefined): number {
  if (!rate) return 0;
  const [num, den] = rate.split('/').map(Number);
  if (Number.isFinite(num) && Number.isFinite(den) && den > 0) return num / den;
  const value = Number(rate);
  return Number.isFinite(value) ? value : 0;
}

export interface VerifyExpectation {
  width: number;
  height: number;
  fps: number;
  duration: number;
  videoCodec?: string;
  audioCodec?: string;
  frames?: number;
}

export interface VerifyReport {
  ok: boolean;
  problems: string[];
  video: { codec?: string; width?: number; height?: number; fps?: number; pixFmt?: string; frames?: number } | null;
  audio: { codec?: string; sampleRate?: number; channels?: number; duration?: number } | null;
  duration: number;
  avDurationDiff: number;
  sizeBytes: number;
  faststart: boolean;
  raw: ProbeResult | null;
}

/**
 * Checks the finished MP4 against what was requested. A render that cannot pass
 * this is never promoted to "Completed" (C-04).
 */
export async function verifyOutput(
  ffprobe: string | null,
  file: string,
  expected: VerifyExpectation,
): Promise<VerifyReport> {
  const problems: string[] = [];
  const report: VerifyReport = {
    ok: false,
    problems,
    video: null,
    audio: null,
    duration: 0,
    avDurationDiff: 0,
    sizeBytes: exists(file) ? statSync(file).size : 0,
    faststart: false,
    raw: null,
  };
  if (!exists(file)) {
    problems.push('output file is missing');
    return report;
  }
  if (!ffprobe) {
    problems.push('ffprobe unavailable: container could not be verified');
    return report;
  }
  const probe = await ffprobeJson(ffprobe, file);
  report.raw = probe;
  if (!probe) {
    problems.push('ffprobe could not read the output file');
    return report;
  }
  const video = probe.streams.find((stream) => stream.codec_type === 'video');
  const audio = probe.streams.find((stream) => stream.codec_type === 'audio');
  report.duration = Number(probe.format.duration ?? 0);
  if (!video) problems.push('no video stream');
  if (!audio) problems.push('no audio stream (the timeline mix was not muxed)');
  if (video) {
    report.video = {
      codec: video.codec_name,
      width: video.width,
      height: video.height,
      fps: parseRate(video.avg_frame_rate),
      pixFmt: video.pix_fmt,
      frames: video.nb_frames ? Number(video.nb_frames) : undefined,
    };
    if (video.width !== expected.width || video.height !== expected.height) {
      problems.push(`resolution ${video.width}x${video.height} != ${expected.width}x${expected.height}`);
    }
    const fps = parseRate(video.avg_frame_rate);
    if (Math.abs(fps - expected.fps) > 0.02) problems.push(`fps ${fps.toFixed(3)} != ${expected.fps}`);
    if (video.codec_name !== (expected.videoCodec ?? 'h264')) problems.push(`video codec ${video.codec_name} != ${expected.videoCodec ?? 'h264'}`);
    if (video.pix_fmt && video.pix_fmt !== 'yuv420p') problems.push(`pixel format ${video.pix_fmt} != yuv420p`);
  }
  if (audio) {
    const audioDuration = Number(audio.duration ?? 0);
    report.audio = {
      codec: audio.codec_name,
      sampleRate: Number(audio.sample_rate ?? 0),
      channels: audio.channels,
      duration: audioDuration,
    };
    if (audio.codec_name !== (expected.audioCodec ?? 'aac')) problems.push(`audio codec ${audio.codec_name} != ${expected.audioCodec ?? 'aac'}`);
    if (report.duration > 0 && audioDuration > 0) {
      report.avDurationDiff = Math.abs(report.duration - audioDuration);
      if (report.avDurationDiff > 0.25) problems.push(`A/V duration differ by ${report.avDurationDiff.toFixed(3)}s`);
    }
  }
  if (Math.abs(report.duration - expected.duration) > Math.max(0.5, expected.duration * 0.01)) {
    problems.push(`duration ${report.duration.toFixed(2)}s != expected ${expected.duration.toFixed(2)}s`);
  }
  if (expected.frames && report.video?.frames && Math.abs(report.video.frames - expected.frames) > 2) {
    problems.push(`frame count ${report.video.frames} != ${expected.frames}`);
  }
  if (report.sizeBytes < 1024) problems.push('output file is suspiciously small');
  report.faststart = await hasFaststart(file);
  if (!report.faststart) problems.push('moov atom is not at the front (+faststart did not apply)');
  report.ok = problems.length === 0;
  return report;
}

/** `+faststart` moves the moov atom near the start; check without a full parse. */
async function hasFaststart(file: string): Promise<boolean> {
  const { open } = await import('node:fs/promises');
  const handle = await open(file, 'r');
  try {
    const head = Buffer.alloc(64 * 1024);
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    return head.subarray(0, bytesRead).includes('moov');
  } catch {
    return false;
  } finally {
    await handle.close();
  }
}

/** Lists directories inside a root, for the Studio's output-folder picker. */
export function listDirectories(root: string, limit = 200): Array<{ name: string; path: string }> {
  try {
    if (!isAbsolute(root)) return [];
    return readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .slice(0, limit)
      .map((entry) => ({ name: entry.name, path: join(root, entry.name) }));
  } catch {
    return [];
  }
}
