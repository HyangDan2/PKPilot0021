import { describe, expect, it } from 'vitest';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ToastQueue, durationFor } from '../../src/core/ui/toastQueue';
import { EXPORT_END_MODE, PREVIEW_END_MODE, afterPlaybackEnd, exportFrameTimes } from '../../src/core/audio/playbackPolicy';
import { layerActive } from '../../src/core/render/scene';
import { SAMPLE_VIDEOS, sampleVideoById, sampleUrl } from '../../src/core/samples';
import { bundledSampleVideo } from '../../companion/src/video';
import { createBackgroundVideoLayer, createLyricsLayer, createTextLayer, compOf, DEFAULT_TEXT } from '../../src/core/scene/defaults';

/**
 * V2.4.1 stability & UX correction (FIX-04 … FIX-10).
 * Each block names the defect it keeps from coming back.
 */

describe('FIX-04 — toast lifecycle', () => {
  it('keeps a general notice for 2.5 s and an error for 5 s', () => {
    expect(durationFor('info')).toBe(2500);
    expect(durationFor('warn')).toBe(2500);
    expect(durationFor('error')).toBe(5000);

    let now = 1000;
    const queue = new ToastQueue(() => now);
    queue.push('info', '새 프로젝트를 열었습니다.');
    queue.push('error', '디코딩 실패');

    now = 1000 + 2600;
    queue.tick();
    expect(queue.getSnapshot().map((item) => item.tone)).toEqual(['error']);

    now = 1000 + 5100;
    queue.tick();
    expect(queue.getSnapshot()).toHaveLength(0);
  });

  it('refreshes the identical toast instead of stacking it', () => {
    let now = 0;
    const queue = new ToastQueue(() => now);
    queue.push('warn', '오디오 파일을 다시 연결해야 합니다.');
    now = 1200;
    queue.push('warn', '오디오 파일을 다시 연결해야 합니다.');
    expect(queue.size).toBe(1);
    now = 3000;
    queue.tick();
    // Refreshed at 1.2 s, so it lives until 3.7 s.
    expect(queue.getSnapshot()).toHaveLength(1);
    now = 3800;
    queue.tick();
    expect(queue.getSnapshot()).toHaveLength(0);
  });

  it('shows at most three and lets a toast be dismissed by hand', () => {
    const now = 0;
    const queue = new ToastQueue(() => now);
    queue.push('info', 'one');
    queue.push('info', 'two');
    queue.push('info', 'three');
    queue.push('info', 'four');
    expect(queue.getSnapshot()).toHaveLength(3);
    const newest = queue.getSnapshot()[0];
    expect(newest.text).toBe('four');
    queue.dismiss(newest.id);
    expect(queue.getSnapshot().map((item) => item.text)).toEqual(['three', 'two', 'one']);
  });
});

describe('FIX-05 — playback lifecycle', () => {
  it('preview rewinds to 00:00, export holds its last frame', () => {
    expect(afterPlaybackEnd(PREVIEW_END_MODE, 97.5)).toEqual({ playhead: 0, state: 'rewound' });
    expect(afterPlaybackEnd(EXPORT_END_MODE, 97.5)).toEqual({ playhead: 97.5, state: 'ended' });
  });

  it('an export walks [0, duration) and never asks for a frame past the end', () => {
    const times = exportFrameTimes(2, 30);
    expect(times).toHaveLength(60);
    expect(times[0]).toBe(0);
    expect(times[times.length - 1]).toBeCloseTo(59 / 30, 6);
    expect(Math.max(...times)).toBeLessThan(2);
  });

  it('the last instant of the timeline still shows open-ended layers (no blackout)', () => {
    const comp = compOf('16:9');
    const background = createBackgroundVideoLayer(comp);
    const text = createTextLayer(comp);
    // Open-ended layers: end = 0 means "the whole timeline".
    expect(layerActive(background, 0, 12)).toBe(true);
    expect(layerActive(background, 11.999, 12)).toBe(true);
    expect(layerActive(background, 12, 12)).toBe(true);
    expect(layerActive(text, 12, 12)).toBe(true);
    // A layer with an explicit range still ends where it says it does.
    expect(layerActive({ ...text, start: 0, end: 6 }, 6, 12)).toBe(false);
    expect(layerActive({ ...text, start: 0, end: 6 }, 5.999, 12)).toBe(true);
    // Nothing is shown before it starts.
    expect(layerActive({ ...text, start: 4, end: 0 }, 3.9, 12)).toBe(false);
  });
});

describe('FIX-06 — sample background video library', () => {
  it('ships Aurora Motion, Ocean Sunset and Cosmic Drift as 1920×1080 loops', () => {
    expect(SAMPLE_VIDEOS.map((clip) => clip.name)).toEqual(['Aurora Motion', 'Ocean Sunset', 'Cosmic Drift']);
    for (const clip of SAMPLE_VIDEOS) {
      const file = join(process.cwd(), 'public', clip.file);
      const thumb = join(process.cwd(), 'public', clip.thumb);
      expect(existsSync(file), file).toBe(true);
      expect(existsSync(thumb), thumb).toBe(true);
      expect(statSync(file).size).toBeGreaterThan(200_000);
      expect(sampleVideoById(clip.id)?.file).toBe(clip.file);
      // Relative to the Vite base, so GitHub Pages' /PKPilot0021/ prefix works.
      expect(sampleUrl(clip.file).endsWith(clip.file)).toBe(true);
    }
  });

  it('the render companion finds a bundled clip without the media folder', () => {
    const resolved = bundledSampleVideo('/PKPilot0021/samples/videos/aurora-motion.mp4');
    expect(resolved).toBeTruthy();
    expect(existsSync(resolved!)).toBe(true);
    // A file the person dropped in is still resolved by the media folder, not here.
    expect(bundledSampleVideo('holiday.mp4')).toBeNull();
    expect(bundledSampleVideo('/PKPilot0021/samples/videos/../../secret.mp4')).toBeNull();
  });
});

describe('FIX-09 — typography defaults', () => {
  const comp = compOf('16:9');

  it('a new title and lyric line start in the bundled Pretendard', () => {
    const title = createTextLayer(comp);
    const lyrics = createLyricsLayer(comp);
    expect(title.data.family).toContain('Pretendard');
    expect(title.data.family).toContain('Pretendard Variable');
    expect(lyrics.data.family).toContain('Pretendard');
    expect(DEFAULT_TEXT.family).toContain('Pretendard');
    // Tightened tracking and a real line height instead of the old serif default.
    expect(title.data.letterSpacing).toBeLessThanOrEqual(0);
    expect(title.data.lineHeight).toBeGreaterThan(1.15);
    expect(lyrics.data.lineHeight).toBeGreaterThan(1.4);
  });

  it('the font files are bundled with their licence', () => {
    const root = join(process.cwd(), 'public', 'fonts');
    expect(existsSync(join(root, 'PretendardVariable.woff2'))).toBe(true);
    expect(existsSync(join(root, 'Pretendard-Regular.otf'))).toBe(true);
    expect(existsSync(join(root, 'Pretendard-LICENSE.txt'))).toBe(true);
  });
});
