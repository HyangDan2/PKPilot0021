import { describe, expect, it, vi } from 'vitest';
import { compOf, createDefaultLayers } from '../../src/core/scene/defaults';
import { createProject, parseProject, serializeProject } from '../../src/core/project/types';
import { ProjectStore } from '../../src/core/project/store';
import { renderScene, wrapText } from '../../src/core/render/scene';
import { lyricsView } from '../../src/core/render/lyrics';
import { parseLrc } from '../../src/upstream/sona/LrcParser';
import type { AspectId, Layer } from '../../src/core/scene/types';
import {
  applyCoverLyrics,
  applyCoverPreset,
  applyCoverState,
  lyricsLayerOf,
  readCoverLyrics,
  readCoverState,
} from '../../src/core/cover/apply';
import { coverPresetState } from '../../src/core/cover/presets';
import {
  LYRICS_PRESENTATIONS,
  LYRICS_PRESENTATION_IDS,
  coverPresetWithLyrics,
  lyricsNeededHeight,
  lyricsSlotFor,
  lyricsStyleFor,
} from '../../src/core/cover/lyrics';
import { COVER_PRESET_IDS, type CoverPresetId } from '../../src/core/cover/types';

/**
 * Cover Layout — Lyrics Integration.
 *
 * What these tests hold the module to:
 *
 *   - a layout never turns the lyric layer off (the user's ON/OFF survives);
 *   - with lyrics showing, no two tenants of the frame share pixels — art,
 *     Title/Subtitle/Meta, spectrum and lyrics are measured as boxes and must
 *     stay apart on every layout, aspect and presentation;
 *   - a track without an LRC draws nothing at all;
 *   - a line longer than the box wraps, and the block never grows out of it;
 *   - the previous/next lines are dimmer than the active one;
 *   - the lyric type follows the cover's Title when asked, and only then.
 */

const ASPECTS: AspectId[] = ['16:9', '9:16', '1:1'];

interface Box {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

function project(aspect: AspectId = '16:9') {
  return createProject('Lyrics QA', aspect);
}

function boxesOf(layers: Layer[]): Box[] {
  const boxes: Box[] = [];
  for (const layer of layers) {
    if (!layer.visible) continue;
    const t = layer.transform;
    const name =
      layer.type === 'album-artwork'
        ? 'art'
        : layer.type === 'visualizer'
          ? 'visualizer'
          : layer.type === 'lyrics'
            ? 'lyrics'
            : layer.type === 'text'
              ? `text:${layer.data.role ?? 'plain'}`
              : `${layer.type}:${layer.id}`;
    boxes.push({ name, x: t.x, y: t.y, w: t.w, h: t.h });
  }
  return boxes;
}

function overlaps(a: Box, b: Box): boolean {
  return Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.abs(a.y - b.y) < (a.h + b.h) / 2;
}

/** Every pair that shares pixels, ignoring pairs that are not frame tenants. */
function collidingPairs(layers: Layer[]): string[] {
  const boxes = boxesOf(layers).filter((box) => box.name === 'art' || box.name === 'visualizer' || box.name === 'lyrics' || box.name.startsWith('text:'));
  const pairs: string[] = [];
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      if (overlaps(boxes[i], boxes[j])) pairs.push(`${boxes[i].name} × ${boxes[j].name}`);
    }
  }
  return pairs;
}

const LRC = `[ti:Glass Wave]
[00:00.00]첫 번째 줄
[00:04.00]두 번째 줄
[00:09.50]세 번째 줄
[00:15.00]네 번째 줄
`;

function mockCtx(measure?: (text: string) => number) {
  const rows: Array<{ text: string; alpha: number; color: string; size: number; font: string }> = [];
  const calls: Record<string, number> = {};
  const bump = (name: string) => {
    calls[name] = (calls[name] ?? 0) + 1;
  };
  const gradient = { addColorStop: vi.fn() };
  const state = { globalAlpha: 1, fillStyle: '', font: '', textAlign: 'center', shadowBlur: 0 };
  const ctx = {
    rows,
    calls,
    get globalAlpha() {
      return state.globalAlpha;
    },
    set globalAlpha(value: number) {
      state.globalAlpha = value;
    },
    get fillStyle() {
      return state.fillStyle;
    },
    set fillStyle(value: string) {
      state.fillStyle = value;
    },
    get font() {
      return state.font;
    },
    set font(value: string) {
      state.font = value;
    },
    get textAlign() {
      return state.textAlign;
    },
    set textAlign(value: string) {
      state.textAlign = value;
    },
    shadowBlur: 0,
    shadowColor: '',
    shadowOffsetY: 0,
    strokeStyle: '',
    lineWidth: 0,
    textBaseline: 'top',
    save: () => bump('save'),
    restore: () => bump('restore'),
    translate: () => bump('translate'),
    rotate: () => bump('rotate'),
    scale: () => bump('scale'),
    clearRect: () => bump('clearRect'),
    fillRect: () => bump('fillRect'),
    strokeRect: () => bump('strokeRect'),
    beginPath: () => bump('beginPath'),
    closePath: () => bump('closePath'),
    moveTo: () => bump('moveTo'),
    lineTo: () => bump('lineTo'),
    arc: () => bump('arc'),
    arcTo: () => bump('arcTo'),
    clip: () => bump('clip'),
    fill: () => bump('fill'),
    stroke: () => bump('stroke'),
    drawImage: () => bump('drawImage'),
    fillText: (text: string) => {
      bump('fillText');
      const size = Number((/(\d+(?:\.\d+)?)px/.exec(state.font) ?? [])[1] ?? 0);
      rows.push({ text, alpha: state.globalAlpha, color: state.fillStyle, size, font: state.font });
    },
    strokeText: () => bump('strokeText'),
    measureText: (text: string) => ({ width: measure ? measure(text) : text.length * 9 }),
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    createPattern: () => null,
  };
  return ctx as unknown as CanvasRenderingContext2D & {
    rows: Array<{ text: string; alpha: number; color: string; size: number; font: string }>;
    calls: Record<string, number>;
  };
}

function draw(projectState: ReturnType<typeof project>, lyrics: ReturnType<typeof lyricsView> | null, ctx = mockCtx()) {
  // Only the lyric layer is under test here: every other layer is muted so the
  // rows that come back are the block's own.
  const layers = projectState.layers.map((layer) => (layer.type === 'lyrics' ? layer : { ...layer, visible: false }));
  renderScene(ctx, {
    layers,
    comp: compOf(projectState.aspect),
    time: 5,
    visualizer: null,
    lyrics,
    tokens: { title: 'Glass Wave', artist: 'HD2Lab' },
    artwork: null,
    background: null,
    duration: 40,
  });
  return ctx;
}

describe('Cover Layout — lyric layer stays the user’s', () => {
  it('keeps a visible lyric layer visible when a layout is applied', () => {
    const before = project();
    expect(lyricsLayerOf(before.layers)?.visible).toBe(true);
    for (const id of COVER_PRESET_IDS) {
      const after = lyricsLayerOf(applyCoverPreset(before, id).layers);
      expect(after?.visible).toBe(true);
    }
  });

  it('keeps a hidden lyric layer hidden — a layout never turns it on', () => {
    const hidden = { ...project(), layers: project().layers.map((layer) => (layer.type === 'lyrics' ? { ...layer, visible: false } : layer)) };
    for (const id of COVER_PRESET_IDS) {
      expect(lyricsLayerOf(applyCoverPreset(hidden, id).layers)?.visible).toBe(false);
    }
  });

  it('does not touch the lyric layer’s data when the layer is off', () => {
    const hidden = { ...project(), layers: project().layers.map((layer) => (layer.type === 'lyrics' ? { ...layer, visible: false } : layer)) };
    const before = JSON.stringify(lyricsLayerOf(hidden.layers)?.data);
    const after = JSON.stringify(lyricsLayerOf(applyCoverPreset(hidden, 'cover-left').layers)?.data);
    expect(after).toBe(before);
  });

  it('uses the plain preset numbers with lyrics off and the lyrics variant with them on', () => {
    const comp = compOf('16:9');
    const on = applyCoverPreset(project(), 'cover-left');
    const off = applyCoverPreset(
      { ...project(), layers: project().layers.map((layer) => (layer.type === 'lyrics' ? { ...layer, visible: false } : layer)) },
      'cover-left',
    );
    const plain = coverPresetState('cover-left', comp);
    const variant = coverPresetWithLyrics('cover-left', comp);
    expect(readCoverState(on).art.y).toBeCloseTo(variant.art.y, 3);
    expect(readCoverState(off).art.y).toBeCloseTo(plain.art.y, 3);
  });
});

describe('Cover Layout — no overlap with the lyric block', () => {
  for (const aspect of ASPECTS) {
    for (const preset of COVER_PRESET_IDS) {
      for (const presentation of LYRICS_PRESENTATION_IDS) {
        it(`${preset} · ${aspect} · ${presentation} keeps every tenant apart`, () => {
          const layered = applyCoverLyrics(project(aspect), { presentation, visible: true });
          const state = applyCoverPreset(layered, preset);
          // A second pass, because applying a layout after picking the
          // presentation is the order a person actually works in.
          const settled = applyCoverLyrics(state, { presentation });
          const pairs = collidingPairs(settled.layers);
          expect(pairs).toEqual([]);
        });
      }
    }
  }

  it('keeps the lyric block inside the safe area of the frame', () => {
    for (const aspect of ASPECTS) {
      for (const preset of COVER_PRESET_IDS) {
        const state = applyCoverPreset(project(aspect), preset);
        const lyrics = lyricsLayerOf(state.layers);
        if (!lyrics) throw new Error('no lyrics layer');
        expect(lyrics.transform.y - lyrics.transform.h / 2).toBeGreaterThanOrEqual(0.02);
        expect(lyrics.transform.y + lyrics.transform.h / 2).toBeLessThanOrEqual(0.98);
        expect(lyrics.transform.x - lyrics.transform.w / 2).toBeGreaterThanOrEqual(0.02);
        expect(lyrics.transform.x + lyrics.transform.w / 2).toBeLessThanOrEqual(0.98);
      }
    }
  });

  it('gives the active line, a context line and the whole block room', () => {
    for (const aspect of ASPECTS) {
      const composition = compOf(aspect);
      for (const preset of COVER_PRESET_IDS) {
        const minimal = lyricsSlotFor(preset, composition, 'minimal-caption');
        const focus = lyricsSlotFor(preset, composition, 'lyric-focus');
        const focusNeeded = lyricsNeededHeight('lyric-focus', composition);
        const activeLine = (lyricsStyleFor('lyric-focus', composition).size * 1.5) / composition.height;
        // One line always fits; where the layout has room, the full block does.
        expect(minimal.h).toBeGreaterThanOrEqual(activeLine - 0.001);
        expect(focus.h).toBeGreaterThanOrEqual(Math.min(focusNeeded, activeLine * 2) - 0.001);
      }
    }
  });
});

describe('Cover Layout — lyric typography', () => {
  it('offers four presentations with distinct numbers and no glow', () => {
    const comp = compOf('16:9');
    expect(LYRICS_PRESENTATIONS).toHaveLength(4);
    const seen = new Set<string>();
    for (const entry of LYRICS_PRESENTATIONS) {
      const style = lyricsStyleFor(entry.id, comp);
      seen.add(JSON.stringify([style.size, style.contextLines, style.transition, style.crossfade, style.letterSpacing]));
      expect(style.size).toBeGreaterThan(0);
      expect(style.shadow).toBe(true);
    }
    expect(seen.size).toBe(4);
    expect(lyricsStyleFor('scrolling', comp).transition).toBe('scroll');
    expect(lyricsStyleFor('minimal-caption', comp).contextLines).toBe(0);
    expect(lyricsStyleFor('cinematic', comp).crossfade).toBeGreaterThan(lyricsStyleFor('lyric-focus', comp).crossfade);
    // 과도한 외곽선·발광 금지: no outline, no glow colour anywhere in the presets.
    for (const entry of LYRICS_PRESENTATIONS) expect(lyricsStyleFor(entry.id, comp).outline).toBe(false);
  });

  it('scales the type with the composition instead of the frame height', () => {
    const landscape = lyricsStyleFor('lyric-focus', compOf('16:9'));
    const portrait = lyricsStyleFor('lyric-focus', compOf('9:16'));
    expect(portrait.size).toBeCloseTo((1080 / 1920) * landscape.size, 0);
  });

  it('borrows the cover Title’s type when follow-cover is on', () => {
    let state = applyCoverLyrics(project(), { presentation: 'lyric-focus', visible: true, followCover: true });
    const cover = readCoverState(state);
    cover.text.title = { ...cover.text.title, family: 'Georgia, serif', weight: 700, letterSpacing: -2, color: '#ffd479' };
    cover.text.subtitle = { ...cover.text.subtitle, color: '#b9c2e6' };
    state = applyCoverState(state, cover, { clearAnimation: false });
    const data = lyricsLayerOf(state.layers)?.data;
    expect(data?.followCover).toBe(true);
    expect(data?.family).toBe('Georgia, serif');
    expect(data?.weight).toBe(700);
    expect(data?.letterSpacing).toBe(-2);
    expect(data?.activeColor).toBe('#ffd479');
    expect(data?.color).toBe('#b9c2e6');
  });

  it('leaves a hand-set lyric layer alone when the cover changes', () => {
    let state = applyCoverLyrics(project(), { presentation: 'lyric-focus', visible: true, followCover: false });
    const before = lyricsLayerOf(state.layers)?.data;
    const cover = readCoverState(state);
    cover.text.title = { ...cover.text.title, family: 'Georgia, serif', color: '#ffd479' };
    state = applyCoverState(state, cover);
    const after = lyricsLayerOf(state.layers)?.data;
    expect(after?.family).toBe(before?.family);
    expect(after?.activeColor).toBe(before?.activeColor);
  });

  it('turns the link off when a followed value is edited by hand', () => {
    const state = applyCoverLyrics(project(), { presentation: 'lyric-focus', visible: true, followCover: true });
    const lyrics = readCoverLyrics(state);
    expect(lyrics.followCover).toBe(true);
    const edited = applyCoverLyrics(state, { style: { activeColor: '#ff0000' }, followCover: false, slot: lyrics.slot });
    expect(readCoverLyrics(edited).followCover).toBe(false);
    expect(lyricsLayerOf(edited.layers)?.data.activeColor).toBe('#ff0000');
  });
});

describe('Cover Layout — drawing the lyric block', () => {
  const parsed = parseLrc(LRC);

  it('draws nothing at all for a track without lyrics', () => {
    const state = applyCoverPreset(project(), 'center-focus');
    const lyrics = lyricsLayerOf(state.layers);
    expect(lyrics?.data.fallback).toBe('');
    const ctx = draw(state, null);
    expect(ctx.rows).toHaveLength(0);
    // No plate either: a cover frame must not reserve a lyric area.
    expect(ctx.calls.arcTo ?? 0).toBe(0);
  });

  it('still draws its placeholder when a legacy layer keeps one', () => {
    const layers = createDefaultLayers('16:9');
    const lyrics = layers.find((layer) => layer.type === 'lyrics');
    if (lyrics?.type === 'lyrics') lyrics.data.fallback = '가사 없음';
    const ctx = draw({ ...project(), layers }, null);
    expect(ctx.rows.map((row) => row.text)).toContain('가사 없음');
  });

  it('draws the active line sharp and its neighbours dimmer', () => {
    const state = applyCoverPreset(applyCoverLyrics(project(), { presentation: 'lyric-focus', visible: true }), 'center-focus');
    const ctx = draw(state, lyricsView(parsed.lines, 5));
    const active = ctx.rows.filter((row) => row.alpha === 1);
    const context = ctx.rows.filter((row) => row.alpha < 1);
    expect(active.map((row) => row.text)).toEqual(['두 번째 줄']);
    expect(context.length).toBeGreaterThan(0);
    for (const row of context) expect(row.alpha).toBeCloseTo(0.42, 5);
  });

  it('wraps a long Korean line inside the box width', () => {
    const long = '아주 길고 긴 한국어 가사가 한 줄에 다 담기지 않고 상자 안에서 접혀야 합니다 정말로 그렇습니다';
    const view = lyricsView(parseLrc(`[00:00.00]${long}`).lines, 0);
    const state = applyCoverPreset(applyCoverLyrics(project(), { presentation: 'lyric-focus', visible: true }), 'center-focus');
    const lyrics = lyricsLayerOf(state.layers);
    if (!lyrics) throw new Error('no lyrics');
    const rectW = lyrics.transform.w * compOf('16:9').width;
    const ctx = draw(state, view, mockCtx((text) => text.length * 44));
    expect(ctx.rows.length).toBeGreaterThan(1);
    for (const row of ctx.rows) expect(row.text.length * 44).toBeLessThanOrEqual(rectW + 0.001);
  });

  it('wraps English and Japanese the same way', () => {
    const english = 'a very long english lyric line that cannot possibly fit inside the box on a single row';
    const japanese = 'とても長い日本語の歌詞が一行に収まりきらずに箱の中で折り返されるはずです本当に';
    const state = applyCoverPreset(applyCoverLyrics(project(), { presentation: 'lyric-focus', visible: true }), 'center-focus');
    const lyrics = lyricsLayerOf(state.layers);
    if (!lyrics) throw new Error('no lyrics');
    const rectW = lyrics.transform.w * compOf('16:9').width;
    for (const text of [english, japanese]) {
      const ctx = draw(state, lyricsView(parseLrc(`[00:00.00]${text}`).lines, 0), mockCtx((value) => value.length * 44));
      expect(ctx.rows.length).toBeGreaterThan(1);
      for (const row of ctx.rows) expect(row.text.length * 44).toBeLessThanOrEqual(rectW + 0.001);
    }
  });

  it('never grows out of the box height, dropping context rows first', () => {
    const many = Array.from({ length: 6 }, (_, index) => `[00:0${index}.00]줄 ${index + 1}`).join('\n');
    const parsedMany = parseLrc(many);
    const state = applyCoverLyrics(project('9:16'), { presentation: 'scrolling', visible: true });
    const lyrics = lyricsLayerOf(state.layers);
    if (!lyrics) throw new Error('no lyrics');
    const boxHeight = lyrics.transform.h * compOf('9:16').height;
    const ctx = draw(state, lyricsView(parsedMany.lines, 5.5));
    const total = ctx.rows.reduce((sum, row) => sum + row.size * lyrics.data.lineHeight, 0);
    expect(total).toBeLessThanOrEqual(boxHeight + 0.5);
    expect(ctx.rows.some((row) => row.text === '줄 6')).toBe(true);
  });

  it('keeps the legacy lyric layer’s own rhythm (no box fitting)', () => {
    const layers = createDefaultLayers('16:9');
    const ctx = draw({ ...project(), layers }, lyricsView(parsed.lines, 5));
    // Three lines at the layer's own spacing — the behaviour older projects saw.
    expect(ctx.rows.map((row) => row.text)).toEqual(['첫 번째 줄', '두 번째 줄', '세 번째 줄']);
  });

  it('re-seeks cleanly: the active line follows the playhead', () => {
    const state = applyCoverLyrics(project(), { presentation: 'lyric-focus', visible: true });
    const at = (time: number) => draw(state, lyricsView(parsed.lines, time)).rows.filter((row) => row.alpha === 1).map((row) => row.text);
    expect(at(1)).toEqual(['첫 번째 줄']);
    expect(at(5)).toEqual(['두 번째 줄']);
    expect(at(10)).toEqual(['세 번째 줄']);
    expect(at(16)).toEqual(['네 번째 줄']);
  });
});

describe('Cover Layout — lyric state, undo and save', () => {
  it('is one undo step when a presentation is applied', () => {
    const store = new ProjectStore(project());
    const before = JSON.stringify(store.project);
    store.commit((current) => applyCoverLyrics(current, { presentation: 'cinematic', visible: true, followCover: true }));
    expect(store.historyDepth.past).toBe(1);
    store.undo();
    expect(JSON.stringify(store.project)).toBe(before);
  });

  it('reports the presentation and slot the scene holds', () => {
    const state = applyCoverLyrics(project(), { presentation: 'scrolling', visible: true });
    const lyrics = readCoverLyrics(state);
    expect(lyrics.presentation).toBe('scrolling');
    expect(lyrics.visible).toBe(true);
    expect(lyrics.slot.h).toBeGreaterThan(0);
    expect(lyrics.data?.transition).toBe('scroll');
  });

  it('survives save and load with its presentation intact', () => {
    const state = applyCoverPreset(applyCoverLyrics(project(), { presentation: 'minimal-caption', visible: true }), 'bottom-card');
    const round = parseProject(serializeProject(state));
    expect(round.error).toBeUndefined();
    const data = lyricsLayerOf(round.project!.layers)?.data;
    expect(data?.presentation).toBe('minimal-caption');
    expect(data?.fitToBox).toBe(true);
    expect(data?.fallback).toBe('');
  });

  it('reports the lyrics-aware layout as the active preset', () => {
    const state = applyCoverPreset(project('9:16'), 'floating-frame');
    expect(readCoverState(state).preset).toBe('floating-frame');
  });
});

describe('Cover Layout — line wrapping helper', () => {
  it('splits CJK by character and Latin by word', () => {
    const ctx = mockCtx();
    const japanese = wrapText(ctx, 'あいうえおかきくけこさしすせそ', 90, 0);
    expect(japanese.length).toBeGreaterThan(1);
    const english = wrapText(ctx, 'one two three four five six seven', 90, 0);
    expect(english.length).toBeGreaterThan(1);
    for (const line of english) expect(line.startsWith(' ')).toBe(false);
  });
});

describe('Cover Layout — lyric slots per layout', () => {
  it('gives every layout its own band', () => {
    const comp = compOf('16:9');
    const seen = new Set<string>();
    for (const id of COVER_PRESET_IDS as CoverPresetId[]) {
      const slot = lyricsSlotFor(id, comp, 'lyric-focus');
      seen.add(`${slot.x},${slot.y.toFixed(3)},${slot.w},${slot.align}`);
    }
    expect(seen.size).toBe(4);
  });

  it('moves the block when the layout changes', () => {
    const state = applyCoverLyrics(project(), { presentation: 'lyric-focus', visible: true });
    const left = lyricsLayerOf(applyCoverPreset(state, 'cover-left').layers)?.transform;
    const card = lyricsLayerOf(applyCoverPreset(state, 'bottom-card').layers)?.transform;
    expect(left && card && Math.abs(left.y - card.y)).toBeGreaterThan(0.2);
  });

  it('keeps the block where the user put it when only its style changes', () => {
    const base = applyCoverPreset(applyCoverLyrics(project(), { presentation: 'lyric-focus', visible: true }), 'center-focus');
    const moved = applyCoverLyrics(base, { slot: { y: 0.5 }, style: {} });
    const y = lyricsLayerOf(moved.layers)?.transform.y;
    const styled = applyCoverLyrics(moved, { style: { size: 40 }, slot: readCoverLyrics(moved).slot });
    expect(lyricsLayerOf(styled.layers)?.transform.y).toBeCloseTo(y ?? 0, 5);
  });
});
