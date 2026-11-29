// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { isSafeFileName, isWritableOutputPath, defaultConfig } from '../../companion/src/config';
import { audioArgs, encoderArgs, ENCODERS, hardwareBitrate, parseRate, ENCODERS as ALL } from '../../companion/src/ffmpeg';
import { normalizeSettings, estimateOutputBytes, EXPORT_PRESETS, resolveOutputSize, RenderError } from '../../companion/src/render';
import { buildChapters, buildDescription } from '../../companion/src/ytpackage';
import { buildTimeline } from '../../src/core/audio/timeline';
import { createProject } from '../../src/core/project/types';
import type { TrackClip } from '../../src/core/audio/types';
import type { ExportSettings } from '../../companion/src/render';

const config = defaultConfig({ outputRoots: ['/tmp/ljoma-out'], tempDir: '/tmp/ljoma-tmp' });

function clip(patch: Partial<TrackClip> = {}): TrackClip {
  return {
    id: 'c1', fileName: 'a.wav', title: 'A', artist: 'B', album: '', trackNo: 1, year: null,
    codec: 'pcm_s16le', container: 'WAV', duration: 10, sampleRate: 48000, channels: 2, bitrate: null,
    trimStart: 0, trimEnd: 10, volume: 1, fadeIn: 0, fadeOut: 0, crossfade: 0, lyrics: null, missing: false,
    ...patch,
  };
}

function settings(patch: Partial<ExportSettings> = {}): ExportSettings {
  return {
    outputDirectory: '/tmp/ljoma-out',
    fileName: 'export',
    preset: 'youtube-standard',
    width: 1920,
    height: 1080,
    fps: 30,
    quality: 'standard',
    encoder: 'auto',
    aspectPolicy: 'fit',
    youtubePackage: true,
    thumbnailTime: null,
    description: '',
    copyright: '',
    ...patch,
  };
}

describe('output path policy (C-01)', () => {
  it('accepts a folder below an allowed root and rejects everything else', () => {
    expect(isWritableOutputPath('/tmp/ljoma-out/renders', config).ok).toBe(true);
    expect(isWritableOutputPath('/etc/passwd', config).ok).toBe(false);
    expect(isWritableOutputPath('/tmp/elsewhere', config).ok).toBe(false);
    expect(isWritableOutputPath('relative/path', config).ok).toBe(false);
    expect(isWritableOutputPath('', config).ok).toBe(false);
  });

  it('refuses file names that could escape the folder', () => {
    expect(isSafeFileName('my-video')).toBe(true);
    expect(isSafeFileName('내 영상 01')).toBe(true);
    expect(isSafeFileName('../secret')).toBe(false);
    expect(isSafeFileName('a/b')).toBe(false);
    expect(isSafeFileName('')).toBe(false);
  });
});

describe('export settings validation (C-06)', () => {
  it('accepts the production profile', () => {
    const normalized = normalizeSettings(settings());
    expect(normalized.width).toBe(1920);
    expect(normalized.fps).toBe(30);
    expect(normalized.encoder).toBe('auto');
  });

  it('rejects values that would reach FFmpeg as garbage', () => {
    expect(() => normalizeSettings(settings({ width: 1919 }))).toThrow(RenderError);
    expect(() => normalizeSettings(settings({ height: 100 }))).toThrow(RenderError);
    expect(() => normalizeSettings(settings({ fps: 25 }))).toThrow(RenderError);
    expect(() => normalizeSettings(settings({ quality: 'ultra' as never }))).toThrow(RenderError);
    expect(() => normalizeSettings(settings({ encoder: 'rm -rf /' as never }))).toThrow(RenderError);
    expect(() => normalizeSettings(settings({ aspectPolicy: 'squash' as never }))).toThrow(RenderError);
    expect(() => normalizeSettings(settings({ segment: { startSeconds: 10, endSeconds: 5 } }))).toThrow(RenderError);
  });

  it('has every preset the Studio offers', () => {
    expect(EXPORT_PRESETS.map((preset) => preset.id)).toEqual([
      'youtube-standard', 'youtube-hq', 'youtube-4k', 'youtube-shorts', 'social-square', 'custom',
    ]);
    expect(EXPORT_PRESETS.find((preset) => preset.id === 'youtube-shorts')?.height).toBe(1920);
  });

  it('estimates a size that grows with resolution and quality', () => {
    const base = estimateOutputBytes(60, 1920, 1080, 30, 'standard');
    expect(estimateOutputBytes(120, 1920, 1080, 30, 'standard')).toBeGreaterThan(base);
    expect(estimateOutputBytes(60, 3840, 2160, 30, 'standard')).toBeGreaterThan(base);
    expect(estimateOutputBytes(60, 1920, 1080, 30, 'high')).toBeGreaterThan(base);
  });

  it('keeps the project aspect when the output matches it', () => {
    const project = createProject('QA', '16:9');
    expect(resolveOutputSize(settings(), project).sameAspect).toBe(true);
    expect(resolveOutputSize(settings({ width: 1080, height: 1920 }), project).sameAspect).toBe(false);
  });
});

describe('encoder arguments (C-04)', () => {
  it('uses CRF for x264 and a bitrate for hardware encoders', () => {
    const x264 = ENCODERS.find((entry) => entry.id === 'libx264')!;
    const args = encoderArgs(x264, 'standard', 1920, 1080, 30);
    expect(args).toContain('libx264');
    expect(args).toContain('-crf');
    expect(args).toContain('yuv420p');
    const nvenc = ENCODERS.find((entry) => entry.id === 'h264_nvenc')!;
    const hardware = encoderArgs(nvenc, 'high', 3840, 2160, 30);
    expect(hardware).toContain('h264_nvenc');
    expect(hardware).toContain('-b:v');
    expect(hardwareBitrate(3840, 2160, 30, 'high')).toBeGreaterThan(hardwareBitrate(1920, 1080, 30, 'high'));
  });

  it('maps audio quality to AAC bitrates', () => {
    expect(audioArgs('high')).toContain('320k');
    expect(audioArgs('small')).toContain('128k');
    expect(audioArgs('standard')).toContain('aac');
  });

  it('parses frame rates from ffprobe', () => {
    expect(parseRate('30/1')).toBe(30);
    expect(parseRate('30000/1001')).toBeCloseTo(29.97, 2);
    expect(parseRate('')).toBe(0);
  });

  it('lists every hardware encoder the WO names', () => {
    const ids = ALL.map((entry) => entry.id);
    expect(ids).toEqual(expect.arrayContaining(['h264_videotoolbox', 'h264_nvenc', 'h264_qsv', 'h264_amf', 'libx264']));
  });
});

describe('YouTube package (C-07)', () => {
  it('starts chapters at 00:00 and keeps them ascending and unique', () => {
    const timeline = buildTimeline([
      clip({ id: 'a', title: 'First', trimEnd: 10 }),
      clip({ id: 'b', title: 'Second', trimEnd: 10, crossfade: 3 }),
      clip({ id: 'c', title: 'Third', trimEnd: 10, crossfade: 0.2 }),
    ]);
    const report = buildChapters(timeline);
    expect(report.lines[0].startsWith('00:00')).toBe(true);
    const stamps = report.entries.map((entry) => entry.time);
    expect(stamps).toEqual([...stamps].sort((x, y) => x - y));
    expect(new Set(stamps).size).toBe(stamps.length);
    expect(report.lines.join('\n')).toContain('Second');
  });

  it('describes tracks, chapters, credits and the render profile', () => {
    const project = { ...createProject('My Mix'), tracks: [clip({ title: 'Night Drive', artist: 'HD2', trimStart: 2, trimEnd: 8 })] };
    const timeline = buildTimeline(project.tracks);
    const text = buildDescription(
      { outputDirectory: '/tmp', fileName: 'x', videoPath: '/tmp/x.mp4', project, timeline, settings: settings({ description: 'A quiet set', copyright: 'Music © owners' }), thumbnail: null, duration: timeline.total },
      buildChapters(timeline),
    );
    expect(text).toContain('My Mix');
    expect(text).toContain('A quiet set');
    expect(text).toContain('Night Drive');
    expect(text).toContain('CREDITS');
    expect(text).toContain('Music © owners');
    expect(text).toContain('1920×1080');
  });
});
