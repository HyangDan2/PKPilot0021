import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SAMPLE_AUDIO,
  SAMPLE_BACKGROUNDS,
  SAMPLE_PROJECT,
  fetchSampleAsFile,
  sampleAudioById,
  sampleBackgroundById,
  sampleUrl,
} from '../../src/core/samples';

/**
 * WO-07 / WO-08 / WO-09 — the bundled library is data. These tests keep the
 * catalogue honest (three audio moods, six pictures, ids that the quick start
 * can resolve) and keep the paths inside `public/samples/` so a GitHub Pages
 * build resolves them.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

describe('sample catalogue', () => {
  it('ships exactly the three audio moods the work order names', () => {
    expect(SAMPLE_AUDIO.map((track) => track.name)).toEqual(['Calm', 'Pop', 'Dynamic']);
    expect(new Set(SAMPLE_AUDIO.map((track) => track.id)).size).toBe(3);
  });

  it('ships the six backgrounds the work order names', () => {
    expect(SAMPLE_BACKGROUNDS.map((picture) => picture.name)).toEqual([
      'Nordic Night',
      'Aurora Sky',
      'Sunset Coast',
      'Rainy City',
      'Sakura Landscape',
      'Cosmic Space',
    ]);
  });

  it('keeps every file under samples/ with a matching thumbnail', () => {
    for (const track of SAMPLE_AUDIO) {
      expect(track.file.startsWith('samples/audio/')).toBe(true);
      expect(track.file.endsWith('.mp3')).toBe(true);
      expect(track.duration).toBeGreaterThan(30);
    }
    for (const picture of SAMPLE_BACKGROUNDS) {
      expect(picture.file.startsWith('samples/backgrounds/')).toBe(true);
      expect(picture.file.endsWith('.jpg')).toBe(true);
      expect(picture.thumb.startsWith('samples/backgrounds/thumbs/')).toBe(true);
    }
  });

  it('resolves the sample-project recipe through the catalogue', () => {
    expect(sampleAudioById(SAMPLE_PROJECT.audioId)).not.toBeNull();
    expect(sampleBackgroundById(SAMPLE_PROJECT.backgroundId)).not.toBeNull();
    expect(SAMPLE_PROJECT.backgroundId).toBe('aurora-sky');
  });

  it('resolves a path against the Vite base, never against the page directory', () => {
    const url = sampleUrl('samples/audio/calm.mp3');
    expect(url.startsWith(import.meta.env.BASE_URL)).toBe(true);
    expect(url.endsWith('samples/audio/calm.mp3')).toBe(true);
    expect(sampleUrl('/samples/audio/calm.mp3')).toBe(url);
  });

  it('downloads a sample as a File through fetch (lazy load)', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/mpeg' }), { status: 200 }));
    const track = SAMPLE_AUDIO[0];
    const file = await fetchSampleAsFile(track);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(file.name).toContain(track.name);
    expect(file.type).toBe('audio/mpeg');
    expect(file.size).toBe(3);
  });

  it('reports a failed download instead of pretending it worked', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('nope', { status: 404 }));
    await expect(fetchSampleAsFile(SAMPLE_AUDIO[1])).rejects.toThrow(/404/);
  });
});
