/**
 * E2E production test — 마산만 겨울 풍경 (Winter at Masan Bay).
 *
 * The project this module builds is an ordinary `ProjectState`: the same object
 * the Studio saves, the preview canvas draws and the companion renders frames
 * from. Nothing here is a special "QA mode" — the deliverable MP4 comes out of
 * the shipping export pipeline, and the project next to it re-opens in the
 * Studio with every value the video was made with.
 *
 * The song ships with an LRC sidecar and a cover picture inside the WAV, so both
 * paths (Chromium preview, Skia companion) find the artwork and the lyrics in
 * the media itself.
 */

import { readFileSync } from 'node:fs';
import { createProject, type ProjectState } from '../../src/core/project/types';
import { createVfxLayer } from '../../src/core/scene/defaults';
import { applyCoverLyrics, applyCoverPreset, applyCoverState, readCoverState } from '../../src/core/cover/apply';
import { backdropModePatch } from '../../src/core/cover/types';
import type { TrackClip } from '../../src/core/audio/types';
import type { Layer, VisualizerConfig } from '../../src/core/scene/types';
import { applyVisualizerPreset, presetById } from '../../src/core/visualizer/unified/presets';

export interface MasanAssets {
  /** The audio file as it sits in the media directory (name = track.fileName). */
  audioFileName: string;
  codec: string;
  container: string;
  /** `.lrc` text, read by the tool and stored on the clip. */
  lrc: string;
  durationSeconds: number;
  sampleRate: number;
  channels: number;
}

const TITLE = '마산만 겨울 풍경 (Winter at Masan Bay)';
const ARTIST = 'Hyangdani';
const ALBUM = 'HD2Lab Records · Special Single';

function clip(assets: MasanAssets): TrackClip {
  return {
    id: 'clip-masan',
    fileName: assets.audioFileName,
    title: TITLE,
    artist: ARTIST,
    album: ALBUM,
    trackNo: 1,
    year: '2026',
    codec: assets.codec,
    container: assets.container,
    duration: assets.durationSeconds,
    sampleRate: assets.sampleRate,
    channels: assets.channels,
    bitrate: assets.codec === 'mp3' ? 320000 : assets.sampleRate * assets.channels * 16,
    trimStart: 0,
    trimEnd: assets.durationSeconds,
    volume: 1,
    fadeIn: 0,
    fadeOut: 0.8,
    crossfade: 0,
    lyrics: assets.lrc,
    missing: false,
  };
}

/**
 * The winter-sea look: the album cover blurred into the backdrop, the cover as a
 * softly shadowed object, the three type roles on the right, a quiet spectrum
 * wave and the lyric block in the right column — the Cover Left layout with its
 * lyrics-aware variant, so nothing on the frame overlaps anything else.
 */
export function buildMasanProject(assets: MasanAssets): ProjectState {
  const base = createProject(TITLE, '16:9');
  let project: ProjectState = {
    ...base,
    fps: 30,
    normalize: false,
    tracks: [clip(assets)],
    layers: base.layers.map((layer) => {
      // No separate picture: the album art is the picture (blurred-cover).
      if (layer.type === 'background-image') {
        return { ...layer, visible: true, data: { ...layer.data, kind: 'image' as const, imageUrl: null, coverSource: 'artwork' as const } };
      }
      return layer;
    }),
  };

  project = applyCoverLyrics(project, {
    presentation: 'lyric-focus',
    visible: true,
    followCover: true,
    restyle: true,
  });
  project = applyCoverPreset(project, 'cover-left');

  // ── backdrop: the album cover, blurred and dimmed for a winter evening ────
  let cover = readCoverState(project);
  cover = {
    ...cover,
    backdrop: {
      ...cover.backdrop,
      ...backdropModePatch('blurred-cover'),
      blur: 40,
      dim: 0.34,
      tintColor: '#0d1b2e',
      tintOpacity: 0.12,
      vignette: 0.36,
      scrim: 0.16,
      scale: 1.34,
      positionX: 0,
      positionY: -0.04,
      readability: true,
    },
    art: { ...cover.art, frame: 'soft-shadow', radius: 18, shadow: 0.85, padding: 16, borderWidth: 1.5, scale: 0.28, x: 0.245, y: 0.46 },
    text: {
      title: { ...cover.text.title, size: 56, weight: 700, color: '#f7f3ea', letterSpacing: -1.1, lineHeight: 1.18, x: 0.66, y: 0.33, width: 0.5 },
      subtitle: { ...cover.text.subtitle, size: 28, weight: 500, color: '#d6e2f2', letterSpacing: 0.4, x: 0.66, y: 0.438, width: 0.5 },
      meta: {
        ...cover.text.meta,
        size: 18,
        weight: 500,
        color: '#95a6c4',
        letterSpacing: 1.6,
        uppercase: false,
        x: 0.66,
        y: 0.5,
        width: 0.5,
      },
    },
  };
  project = applyCoverState(project, cover, { clearAnimation: true });

  // The meta line is the owner's sub-information, not album · year.
  project = {
    ...project,
    layers: project.layers.map((layer) =>
      layer.type === 'text' && layer.data.role === 'meta' ? { ...layer, data: { ...layer.data, content: '{{album}}' } } : layer,
    ),
  };

  // ── lyric block: the layout's band, dressed by the cover's type ──────────
  project = applyCoverLyrics(project, {
    presentation: 'lyric-focus',
    visible: true,
    followCover: true,
    style: { size: 44, contextOpacity: 0.44, crossfade: 0.5, lineHeight: 1.5 },
  });

  // ── spectrum: a travelling colour wave, cool and quiet ───────────────────
  project = {
    ...project,
    layers: project.layers.map((layer): Layer => {
      if (layer.type !== 'visualizer') return layer;
      const preset = presetById('spectra');
      // The preset's own V3 colour field paints a rainbow; a winter sea wants the
      // layer's gradient, so the V3 override is dropped and the stops authored here.
      const resolved = preset ? applyVisualizerPreset(layer.data, preset) : layer.data;
      const { colorRender: _unusedColorRender, ...rest } = resolved;
      void _unusedColorRender;
      const data: VisualizerConfig = preset
        ? {
            ...rest,
            colorMode: 'gradient',
            gradientAngle: 10,
            gradientStops: ['#e8f1ff', '#9dc2d8', '#efe0c2'],
            color1: '#e8f1ff',
            color2: '#9dc2d8',
            glow: 0.18,
            glowColor: '#cfe7f2',
            sensitivity: 1.05,
            smoothing: 0.72,
          }
        : layer.data;
      return {
        ...layer,
        visible: true,
        transform: { ...layer.transform, x: 0.66, y: 0.578, w: 0.46, h: 0.1, opacity: 0.8 },
        data,
      };
    }),
  };

  // ── one quiet VFX layer: dust in the winter light ────────────────────────
  const dust = createVfxLayer('stardust', { width: 1920, height: 1080 }, project.layers, {
    id: 'layer-vfx-dust',
    name: 'Stardust — 겨울 먼지',
    z: 21,
    start: 0,
    end: 0,
    blend: 'screen',
    transform: { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 0.26 },
    data: { ...createVfxLayer('stardust', { width: 1920, height: 1080 }).data, density: 60, speed: 0.4, intensity: 0.7 },
  });
  project = { ...project, layers: [...project.layers, dust] };

  return project;
}

/** The moments the delivery screenshots are taken from. */
export const SHOT_TIMES = [
  { time: 8.5, note: '인트로 — 커버와 배경' },
  { time: 20.5, note: '1절 보컬 — 첫 가사' },
  { time: 44.0, note: '후렴 — 긴 가사 줄바꿈' },
  { time: 103.5, note: '2절 — 후렴 반복' },
];

export function lrcText(path: string): string {
  return readFileSync(path, 'utf8');
}
