import { describe, expect, it } from 'vitest';
import { createProject, parseProject, serializeProject, PROJECT_SCHEMA_VERSION } from '../../src/core/project/types';
import { ProjectStore } from '../../src/core/project/store';
import { loadProject, saveProject, Autosaver, clearProject } from '../../src/core/project/autosave';
import { createLayer } from '../../src/core/scene/defaults';
import type { TrackClip } from '../../src/core/audio/types';

function fakeStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => void map.delete(key),
    setItem: (key: string, value: string) => void map.set(key, value),
  };
}

function clip(id: string, duration = 120): TrackClip {
  return {
    id,
    fileName: `${id}.mp3`,
    title: id,
    artist: '',
    album: '',
    trackNo: null,
    year: null,
    codec: 'mp3',
    container: 'MPEG',
    duration,
    sampleRate: 44100,
    channels: 2,
    bitrate: 320,
    trimStart: 0,
    trimEnd: duration,
    volume: 1,
    fadeIn: 0.5,
    fadeOut: 1.5,
    crossfade: 1.5,
    lyrics: null,
    missing: false,
  };
}

describe('project schema', () => {
  it('round-trips through JSON with the same layers', () => {
    const project = createProject('Youtube Mix', '9:16');
    const raw = serializeProject(project);
    const parsed = parseProject(raw);
    expect(parsed.project?.name).toBe('Youtube Mix');
    expect(parsed.project?.aspect).toBe('9:16');
    expect(parsed.project?.layers.length).toBe(project.layers.length);
    expect(parsed.project?.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
  });

  it('refuses another schema version and malformed JSON', () => {
    expect(parseProject('{"schemaVersion":99}').project).toBeNull();
    expect(parseProject('not json').error).toContain('JSON');
    expect(parseProject(null).project).toBeNull();
  });

  it('drops unusable tracks and marks restored ones as missing', () => {
    const project = createProject();
    project.tracks = [clip('a'), { ...clip('b'), duration: 0 }];
    const parsed = parseProject(serializeProject(project)).project!;
    expect(parsed.tracks.length).toBe(1);
    expect(parsed.tracks[0].missing).toBe(true);
  });

  it('never writes blob URLs or binaries into the project', () => {
    const project = createProject();
    project.tracks = [clip('a')];
    const raw = serializeProject(project);
    expect(raw.includes('blob:')).toBe(false);
    expect(raw.length).toBeLessThan(20000);
  });

  it('autosaves and restores through storage', () => {
    const storage = fakeStorage();
    const project = createProject('Saved');
    project.tracks = [clip('a')];
    expect(saveProject(storage, project).ok).toBe(true);
    const restored = loadProject(storage);
    expect(restored?.name).toBe('Saved');
    expect(restored?.tracks[0].title).toBe('a');
    clearProject(storage);
    expect(loadProject(storage)).toBeNull();
  });

  it('reports a failed save instead of throwing', () => {
    const storage = fakeStorage();
    storage.setItem = () => {
      throw new Error('quota');
    };
    const result = saveProject(storage, createProject());
    expect(result.ok).toBe(false);
    expect(result.error).toContain('quota');
  });

  it('debounces autosave', async () => {
    const storage = fakeStorage();
    const autosaver = new Autosaver(storage, 5);
    autosaver.schedule(createProject('A'));
    autosaver.schedule(createProject('B'));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(loadProject(storage)?.name).toBe('B');
  });
});

describe('undo / redo', () => {
  it('commits one history step per edit', () => {
    const store = new ProjectStore(createProject());
    const layer = createLayer('text', '16:9');
    store.commit((project) => ({ ...project, layers: [...project.layers, layer] }));
    expect(store.getSnapshot().canUndo).toBe(true);
    expect(store.project.layers.some((item) => item.id === layer.id)).toBe(true);

    store.undo();
    expect(store.project.layers.some((item) => item.id === layer.id)).toBe(false);
    expect(store.getSnapshot().canRedo).toBe(true);

    store.redo();
    expect(store.project.layers.some((item) => item.id === layer.id)).toBe(true);
  });

  it('keeps selection and playhead out of the undo history', () => {
    const store = new ProjectStore(createProject());
    const layer = store.project.layers[0];
    store.select([layer.id]);
    store.commit((project) => ({ ...project, name: 'Renamed' }));
    store.undo();
    expect(store.project.name).not.toBe('Renamed');
    expect(store.getSnapshot().selection).toEqual([layer.id]);
  });

  it('caps history depth and ignores no-op commits', () => {
    const store = new ProjectStore(createProject());
    for (let i = 0; i < 100; i += 1) store.commit((project) => ({ ...project, name: `name-${i}` }));
    expect(store.historyDepth.past).toBeLessThanOrEqual(80);
    store.commit((project) => project);
    expect(store.project.name).toBe('name-99');
  });

  it('rounds the playhead into the timeline', () => {
    const store = new ProjectStore(createProject());
    store.setProject({ ...store.project, tracks: [clip('a', 10)] }, { autosave: false });
    store.setPlayhead(200);
    expect(store.getSnapshot().playhead).toBeCloseTo(10, 5);
    store.setPlayhead(-5);
    expect(store.getSnapshot().playhead).toBe(0);
  });
});
