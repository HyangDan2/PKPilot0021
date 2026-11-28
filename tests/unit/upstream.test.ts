import { describe, expect, it } from 'vitest';
import { activeLineIndex, parseLrc } from '../../src/upstream/sona/LrcParser';
import { artworkDataUrl, clipId, matchSnapshotToFiles, toTrackMeta } from '../../src/upstream/sona';
import { parseSnapshot } from '../../src/upstream/sona/LibrarySnapshot';
import type { ParsedMeta } from '../../src/upstream/sona/MetadataParser';

describe('LRC parsing (SONA upstream)', () => {
  const lrc = `[ti:Glass Wave]
[ar:HD2Lab Sessions]
[offset:0]
[00:00.00]First line
[00:12.500]Second line
[00:20.00][00:40.00]Chorus
[01:02.25]Last line`;

  it('reads metadata and every timestamp, including repeated ones', () => {
    const parsed = parseLrc(lrc);
    expect(parsed.meta.title).toBe('Glass Wave');
    expect(parsed.meta.artist).toBe('HD2Lab Sessions');
    expect(parsed.lines.map((line) => line.text)).toEqual(['First line', 'Second line', 'Chorus', 'Chorus', 'Last line']);
    expect(parsed.lines[4].time).toBeCloseTo(62.25, 3);
  });

  it('finds the active line for a playback position', () => {
    const parsed = parseLrc(lrc);
    expect(activeLineIndex(parsed.lines, 0)).toBe(0);
    expect(activeLineIndex(parsed.lines, 13)).toBe(1);
    expect(activeLineIndex(parsed.lines, 45)).toBe(3);
    expect(activeLineIndex(parsed.lines, 999)).toBe(4);
    expect(activeLineIndex([], 10)).toBe(-1);
  });

  it('returns nothing for empty input', () => {
    expect(parseLrc('').lines).toEqual([]);
  });
});

describe('SONA adapter', () => {
  const parsed: ParsedMeta = {
    title: 'Glass Wave',
    artist: 'HD2Lab Sessions',
    album: 'Hljóm Samples',
    trackNo: 1,
    year: '2026',
    container: 'MPEG/ID3v2.4',
    sampleRate: 44100,
    channels: 2,
    bitrate: 192000,
    duration: 181.4,
  };
  const file = { name: '01 Glass Wave.mp3', size: 4251000, lastModified: 1 } as File;

  it('fills a SONA TrackMeta from parsed tags and the routing decision', () => {
    const meta = toTrackMeta(file, parsed, { codec: 'mp3', mime: 'audio/mpeg', path: 'native', reason: 'native-codec', label: 'MP3 · Native', ext: 'mp3' }, null);
    expect(meta.title).toBe('Glass Wave');
    expect(meta.artist).toBe('HD2Lab Sessions');
    expect(meta.codec).toBe('mp3');
    expect(meta.duration).toBe(181.4);
    expect(meta.id).toBe(clipId(file));
    expect(meta.favorite).toBe(false);
  });

  it('falls back to the file name when the tag has no title', () => {
    const meta = toTrackMeta(file, { container: 'MPEG' }, { codec: 'mp3', mime: 'audio/mpeg', path: 'native', reason: 'native-codec', label: 'MP3', ext: 'mp3' }, null);
    expect(meta.title).toBe('01 Glass Wave');
    expect(meta.artist).toBe('');
  });

  it('makes a stable id per file and different ids per file', () => {
    expect(clipId(file)).toBe(clipId({ ...file, name: file.name } as File));
    expect(clipId(file)).not.toBe(clipId({ ...file, name: '02 Five AM.mp3' } as File));
  });

  it('turns cover bytes into a data URL and skips oversized art', () => {
    const url = artworkDataUrl({ mime: 'image/png', bytes: new Uint8Array([137, 80, 78, 71]) });
    expect(url?.startsWith('data:image/png;base64,')).toBe(true);
    expect(artworkDataUrl({ mime: 'image/jpeg', bytes: new Uint8Array(300000) })).toBeNull();
    expect(artworkDataUrl(undefined)).toBeNull();
  });

  it('matches snapshot rows to local files by name, case-insensitively', () => {
    const { matched, unmatched } = matchSnapshotToFiles(
      [{ fileName: '01 Glass Wave.mp3' }, { fileName: 'Missing Track.flac' }],
      [{ name: '01 glass wave.mp3' }],
    );
    expect(matched.length).toBe(1);
    expect(matched[0].fileName).toBe('01 glass wave.mp3');
    expect(unmatched).toEqual(['Missing Track.flac']);
  });

  it('reads a real SONA LibrarySnapshot document', () => {
    const snapshot = parseSnapshot(
      JSON.stringify({
        version: 1,
        savedAt: 1763700000000,
        tracks: [
          {
            id: 'trk-1',
            fileName: '01 Glass Wave.mp3',
            title: 'Glass Wave',
            artist: 'HD2Lab Sessions',
            album: 'Hljóm Samples',
            duration: 181.4,
            codec: 'mp3',
            container: 'MPEG',
          },
        ],
        queueIds: ['trk-1'],
        queueIndex: 0,
        currentId: 'trk-1',
        query: { text: '', sort: 'added', dir: 'desc', favoriteOnly: false },
      }),
    );
    expect(snapshot?.tracks.length).toBe(1);
    expect(snapshot?.tracks[0].title).toBe('Glass Wave');
    expect(parseSnapshot('{"version":2,"tracks":[]}')).toBeNull();
  });
});
