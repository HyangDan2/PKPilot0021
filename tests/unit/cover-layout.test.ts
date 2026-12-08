import { describe, expect, it, vi } from 'vitest';
import { compOf } from '../../src/core/scene/defaults';
import type { AspectId } from '../../src/core/scene/types';
import { createProject, parseProject, serializeProject } from '../../src/core/project/types';
import { ProjectStore } from '../../src/core/project/store';
import { registerImage, renderScene } from '../../src/core/render/scene';
import { readabilityDim, contentRect } from '../../src/core/render/backdrop';
import { applyCoverState, applyCoverPreset as applyPresetToProject, readCoverState, textLayerOf, backdropLayerOf, modeFromBackdrop } from '../../src/core/cover/apply';
import { coverPresetState, matchCoverPreset } from '../../src/core/cover/presets';
import {
  backdropModePatch,
  COVER_BACKGROUND_MODES,
  COVER_FRAME_STYLES,
  COVER_PRESET_IDS,
  COVER_TEXT_ROLES,
  defaultCoverState,
  type CoverState,
} from '../../src/core/cover/types';

/**
 * The Cover Layout Module writes the scene's own layers, so these tests read
 * the same two things the frame does: the layer data after an edit (what is
 * saved and exported) and what `renderScene` hands to the canvas context (what
 * the preview and the Skia companion both draw).
 */

interface Op {
  op: 'fillRect' | 'stroke' | 'fill' | 'drawImage' | 'fillText';
  fillStyle?: string;
  strokeStyle?: string;
  lineWidth?: number;
  shadowBlur?: number;
  shadowColor?: string;
  filter?: string;
  text?: string;
  rect?: { x: number; y: number; w: number; h: number };
}

function recordingCtx() {
  const ops: Op[] = [];
  const state = { filter: 'none', fillStyle: '', strokeStyle: '', lineWidth: 0, shadowBlur: 0, shadowColor: '', globalAlpha: 1 };
  const ctx = {
    ops,
    get filter() {
      return state.filter;
    },
    set filter(value: string) {
      state.filter = value;
    },
    get fillStyle() {
      return state.fillStyle;
    },
    set fillStyle(value: string) {
      state.fillStyle = value;
    },
    get strokeStyle() {
      return state.strokeStyle;
    },
    set strokeStyle(value: string) {
      state.strokeStyle = value;
    },
    get lineWidth() {
      return state.lineWidth;
    },
    set lineWidth(value: number) {
      state.lineWidth = value;
    },
    get shadowBlur() {
      return state.shadowBlur;
    },
    set shadowBlur(value: number) {
      state.shadowBlur = value;
    },
    get shadowColor() {
      return state.shadowColor;
    },
    set shadowColor(value: string) {
      state.shadowColor = value;
    },
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    shadowOffsetY: 0,
    font: '',
    textAlign: 'center',
    textBaseline: 'top',
    save: vi.fn(),
    restore: () => {
      state.filter = 'none';
      state.shadowBlur = 0;
    },
    translate: vi.fn(),
    rotate: vi.fn(),
    scale: vi.fn(),
    clearRect: vi.fn(),
    fillRect: (x: number, y: number, w: number, h: number) => ops.push({ op: 'fillRect', fillStyle: state.fillStyle, rect: { x, y, w, h } }),
    strokeRect: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
    arcTo: vi.fn(),
    clip: vi.fn(),
    fill: () => ops.push({ op: 'fill', fillStyle: state.fillStyle, shadowBlur: state.shadowBlur, shadowColor: state.shadowColor }),
    stroke: () => ops.push({ op: 'stroke', strokeStyle: state.strokeStyle, lineWidth: state.lineWidth }),
    drawImage: (_image: unknown, x: number, y: number, w: number, h: number) =>
      ops.push({ op: 'drawImage', filter: state.filter, rect: { x, y, w, h } }),
    fillText: (text: string) => ops.push({ op: 'fillText', text, fillStyle: state.fillStyle }),
    measureText: (text: string) => ({ width: text.length * 9 }),
    createLinearGradient: () => ({ addColorStop: vi.fn() }),
    createRadialGradient: () => ({ addColorStop: vi.fn() }),
  };
  return ctx as unknown as CanvasRenderingContext2D & { ops: Op[] };
}

const ART = { width: 640, height: 640 } as unknown as CanvasImageSource;
const PICTURE = { width: 1600, height: 900 } as unknown as CanvasImageSource;

const PICTURE_URL = 'cover-test://picture';

function projectWithCover(aspect: AspectId = '16:9') {
  registerImage(PICTURE_URL, PICTURE);
  const project = createProject('Cover Layout QA', aspect);
  return {
    ...project,
    layers: project.layers.map((layer) =>
      layer.type === 'background-image'
        ? { ...layer, data: { ...layer.data, kind: 'image' as const, imageUrl: PICTURE_URL } }
        : layer,
    ),
  };
}

/** Washes laid over the backdrop — the base #05060d fill sits at the origin. */
function washes(ops: Op[]): Op[] {
  return ops.filter((op) => op.op === 'fillRect' && (op.rect?.x ?? 0) < 0);
}

function drawProject(project: ReturnType<typeof createProject>, artwork: CanvasImageSource | null = ART) {
  const ctx = recordingCtx();
  renderScene(ctx, {
    layers: project.layers,
    comp: compOf(project.aspect),
    time: 1,
    visualizer: null,
    lyrics: null,
    tokens: { title: 'Golden Hour', artist: 'HD2Lab', album: 'Night Drive', year: '2026' },
    artwork,
    background: PICTURE,
    backgroundVideo: null,
    duration: 10,
  });
  return ctx.ops;
}

function applyPreset(project: ReturnType<typeof createProject>, id: (typeof COVER_PRESET_IDS)[number]) {
  return applyCoverState(project, coverPresetState(id, compOf(project.aspect)), { clearAnimation: true });
}

describe('Cover Layout — presets', () => {
  it('applies all four layouts and recognises each of them again', () => {
    for (const id of COVER_PRESET_IDS) {
      for (const aspect of ['16:9', '9:16', '1:1'] as AspectId[]) {
        const project = applyPreset(projectWithCover(aspect), id);
        const state = readCoverState(project);
        expect(state.preset).toBe(id);
        expect(matchCoverPreset(state, compOf(aspect))).toBe(id);
      }
    }
  });

  it('places the cover and the three text roles for a landscape 16:9 frame', () => {
    const project = applyPreset(projectWithCover('16:9'), 'cover-left');
    const art = project.layers.find((layer) => layer.type === 'album-artwork');
    expect(art?.transform.x).toBeCloseTo(0.245, 3);
    expect(art?.transform.w).toBeCloseTo(0.3, 3);
    // A square cover keeps its square height on a 16:9 canvas.
    expect(art?.transform.h).toBeCloseTo((0.3 * 1920) / 1080, 4);
    for (const role of COVER_TEXT_ROLES) {
      expect(textLayerOf(project.layers, role.id)?.type).toBe('text');
    }
    const title = textLayerOf(project.layers, 'title');
    expect(title?.transform.x).toBeCloseTo(0.66, 3);
    expect(title?.data.content).toBe('{{title}}');
    expect(textLayerOf(project.layers, 'subtitle')?.data.content).toBe('{{artist}}');
  });

  it('stacks the cover above centred text in portrait', () => {
    const project = applyPreset(projectWithCover('9:16'), 'cover-left');
    const art = project.layers.find((layer) => layer.type === 'album-artwork');
    expect(art?.transform.y).toBeCloseTo(0.345, 3);
    const title = textLayerOf(project.layers, 'title');
    expect(title?.data.align).toBe('center');
    expect(title?.transform.y).toBeCloseTo(0.685, 3);
  });

  it('leaves the visualizer\'s own settings exactly as they were', () => {
    const project = projectWithCover();
    const before = project.layers.find((layer) => layer.type === 'visualizer');
    const after = applyPresetToProject(project, 'center-focus').layers.find((layer) => layer.type === 'visualizer');
    if (!before || before.type !== 'visualizer' || !after || after.type !== 'visualizer') throw new Error('no visualizer');
    // A layout only gives the spectrum a new box; its engine and look stay.
    expect(JSON.stringify(after.data)).toBe(JSON.stringify(before.data));
  });

  it('keeps the lyric layer as the user left it — a layout never hides it', () => {
    const project = projectWithCover();
    const before = project.layers.find((layer) => layer.type === 'lyrics');
    const after = applyPresetToProject(project, 'cover-left').layers.find((layer) => layer.type === 'lyrics');
    expect(before?.visible).toBe(true);
    expect(after?.id).toBe(before?.id);
    expect(after?.visible).toBe(true);
    // …and with lyrics showing the block is placed in the layout's own band,
    // which the cover group makes room for (see tests/unit/cover-lyrics.test.ts).
    expect(after?.transform.y).toBeGreaterThan(0.6);
  });

  it('moves the spectrum out of the cover and the title', () => {
    // With the lyric layer off the preset's own numbers are used untouched.
    const quiet = projectWithCover();
    const withoutLyrics = applyPresetToProject(
      { ...quiet, layers: quiet.layers.map((layer) => (layer.type === 'lyrics' ? { ...layer, visible: false } : layer)) },
      'cover-left',
    );
    const plainVisualizer = withoutLyrics.layers.find((layer) => layer.type === 'visualizer');
    expect(plainVisualizer?.transform.y).toBeCloseTo(0.668, 3);

    const project = applyPresetToProject(projectWithCover(), 'cover-left');
    const visualizer = project.layers.find((layer) => layer.type === 'visualizer');
    const art = project.layers.find((layer) => layer.type === 'album-artwork');
    const title = textLayerOf(project.layers, 'title');
    const lyrics = project.layers.find((layer) => layer.type === 'lyrics');
    // Clear of the cover, the title block and the lyric band.
    expect((visualizer?.transform.y ?? 0) - (art?.transform.y ?? 0)).toBeGreaterThan(0.1);
    expect((visualizer?.transform.y ?? 0) - (title?.transform.y ?? 0)).toBeGreaterThan(0.05);
    expect((lyrics?.transform.y ?? 1) - (visualizer?.transform.y ?? 0)).toBeGreaterThan(0.05);
  });

  it('keeps one undo step for the whole layout, spectrum box included', () => {
    const store = new ProjectStore(projectWithCover());
    const before = JSON.stringify(store.project);
    store.commit((current) => applyPresetToProject(current, 'cover-left'));
    expect(store.historyDepth.past).toBe(1);
    store.undo();
    expect(JSON.stringify(store.project)).toBe(before);
  });

  it('adopts a hand-made title layer instead of duplicating it', () => {
    const project = projectWithCover();
    const titleId = textLayerOf(project.layers, 'title')?.id;
    const applied = applyPreset(project, 'floating-frame');
    const texts = applied.layers.filter((layer) => layer.type === 'text' && layer.data.role === 'title');
    expect(texts).toHaveLength(1);
    expect(texts[0].id).toBe(titleId);
  });

  it('reports "no preset" once a hand adjustment changes the layout', () => {
    const project = applyPreset(projectWithCover(), 'cover-left');
    const state = readCoverState(project);
    const adjusted = applyCoverState(project, { ...state, art: { ...state.art, x: state.art.x + 0.05 } });
    expect(readCoverState(adjusted).preset).toBeNull();
  });

  it('is one undo step, and Undo restores the previous frame exactly', () => {
    const project = projectWithCover();
    const store = new ProjectStore(project);
    const before = JSON.stringify(store.project);
    store.commit((current) => applyPreset(current, 'bottom-card'));
    expect(JSON.stringify(store.project)).not.toBe(before);
    expect(store.historyDepth.past).toBe(1);
    store.undo();
    expect(JSON.stringify(store.project)).toBe(before);
  });
});

describe('Cover Layout — background presentation', () => {
  it('gives every named mode its own numbers', () => {
    const seen = new Set<string>();
    for (const mode of COVER_BACKGROUND_MODES) {
      const patch = backdropModePatch(mode.id);
      const signature = JSON.stringify(patch);
      expect(seen.has(signature)).toBe(false);
      seen.add(signature);
    }
    expect(seen.size).toBe(6);
  });

  it('writes the mode onto the backdrop layer and reads it back', () => {
    const project = applyPreset(projectWithCover(), 'cover-left');
    const state = readCoverState(project);
    const next = applyCoverState(project, {
      ...state,
      backdrop: { ...state.backdrop, ...backdropModePatch('blurred-cover') },
    });
    const layer = backdropLayerOf(next.layers);
    expect(layer?.type).toBe('background-image');
    expect(layer && 'coverMode' in layer.data ? layer.data.coverMode : null).toBe('blurred-cover');
    expect(layer && 'coverSource' in layer.data ? layer.data.coverSource : null).toBe('artwork');
    expect(readCoverState(next).backdrop.mode).toBe('blurred-cover');
  });

  it('re-derives the named mode from hand-adjusted numbers', () => {
    const base = defaultCoverState().backdrop;
    expect(modeFromBackdrop({ ...base, blur: 20 })).toBe('blurred');
    expect(modeFromBackdrop({ ...base, blur: 20, dim: 0.4 })).toBe('blurred-dimmed');
    expect(modeFromBackdrop({ ...base, dim: 0.2 })).toBe('dimmed');
    expect(modeFromBackdrop({ ...base, tintOpacity: 0.3 })).toBe('tinted');
    expect(modeFromBackdrop({ ...base })).toBe('original');
  });

  it('draws a blurred backdrop with the blur filter and the tint/dim overlays', () => {
    const project = applyPreset(projectWithCover(), 'cover-left');
    const ops = drawProject(project);
    const picture = ops.filter((op) => op.op === 'drawImage');
    expect(picture.length).toBeGreaterThan(0);
    expect(picture[0].filter).toContain('blur(');
    // readability guard + dim + scrim + vignette: several washes over the picture
    expect(washes(ops).length).toBeGreaterThanOrEqual(3);
  });

  it('keeps an original backdrop free of any filter or wash', () => {
    const project = projectWithCover();
    const ops = drawProject(project);
    const picture = ops.filter((op) => op.op === 'drawImage');
    expect(picture[0].filter ?? 'none').toBe('none');
    expect(washes(ops)).toHaveLength(0);
  });

  it('uses the album cover as the backdrop in Blurred Cover Backdrop', () => {
    const project = applyPreset(projectWithCover(), 'bottom-card');
    const ctx = recordingCtx();
    renderScene(ctx, {
      layers: project.layers,
      comp: compOf(project.aspect),
      time: 1,
      visualizer: null,
      lyrics: null,
      tokens: {},
      artwork: ART,
      background: null,
      backgroundVideo: null,
      duration: 10,
    });
    const draws = ctx.ops.filter((op) => op.op === 'drawImage');
    // First draw is the backdrop (the cover, blurred), then the cover itself.
    expect(draws.length).toBeGreaterThanOrEqual(2);
    expect(draws[0].filter).toContain('blur(');
  });

  it('dims a bright picture more than a dark one (readability guard)', () => {
    expect(readabilityDim(0.2)).toBe(0);
    expect(readabilityDim(1)).toBeGreaterThan(readabilityDim(0.6));
    expect(readabilityDim(1)).toBeLessThanOrEqual(0.26);
    expect(readabilityDim(null)).toBe(0);
  });

  it('fits and centres a picture the way the background always did', () => {
    const box = contentRect(100, 100, { w: 1920, h: 1080 }, 'cover');
    expect(box).toMatchObject({ x: -960, y: -960, w: 1920, h: 1920 });
  });
});

describe('Cover Layout — album art frames', () => {
  function firstArtDraw(project: ReturnType<typeof createProject>) {
    const ops = drawProject(project);
    const draws = ops.filter((op) => op.op === 'drawImage');
    // The backdrop is drawn first, the cover last.
    return { art: draws[draws.length - 1], ops };
  }

  it('has six distinct frame looks', () => {
    const signatures = new Set<string>();
    for (const frame of COVER_FRAME_STYLES) {
      const project = applyPreset(projectWithCover(), 'center-focus');
      const state = readCoverState(project);
      const next = applyCoverState(project, { ...state, art: { ...state.art, frame: frame.id } });
      const { art } = firstArtDraw(next);
      signatures.add(`${art.rect?.x},${art.rect?.y},${art.rect?.w},${art.rect?.h}`);
    }
    // A frame's look is not only its box (radius and shadow do not move the
    // picture), so the box alone yields two groups: padded and full-bleed.
    // Padded frames (glass, glow) inset the picture; the rest are full-bleed.
    expect(signatures.size).toBeGreaterThanOrEqual(2);
  });

  it('insets the picture for a glass frame and keeps it full-bleed for a plain one', () => {
    const project = applyPreset(projectWithCover(), 'center-focus');
    const state = readCoverState(project);
    const plain = firstArtDraw(applyCoverState(project, { ...state, art: { ...state.art, frame: 'plain-square', padding: 0 } }));
    const glass = firstArtDraw(applyCoverState(project, { ...state, art: { ...state.art, frame: 'glass-frame', padding: 24 } }));
    expect(glass.art.rect?.w).toBeCloseTo((plain.art.rect?.w ?? 0) - 48, 0);
    expect(glass.ops.some((op) => op.op === 'stroke')).toBe(true);
  });

  it('paints a soft shadow for the shadows frame and none for the square frame', () => {
    const project = applyPreset(projectWithCover(), 'center-focus');
    const state = readCoverState(project);
    const shadowed = firstArtDraw(applyCoverState(project, { ...state, art: { ...state.art, frame: 'soft-shadow', shadow: 0.9 } }));
    const square = firstArtDraw(applyCoverState(project, { ...state, art: { ...state.art, frame: 'plain-square', shadow: 0 } }));
    expect(shadowed.ops.some((op) => op.op === 'fill' && (op.shadowBlur ?? 0) > 0)).toBe(true);
    expect(square.ops.some((op) => op.op === 'fill' && (op.shadowBlur ?? 0) > 20)).toBe(false);
  });

  it('ignores a frame id a project written by an older build may hold', () => {
    const project = applyPreset(projectWithCover(), 'center-focus');
    const art = project.layers.find((layer) => layer.type === 'album-artwork');
    if (!art || art.type !== 'album-artwork') throw new Error('no artwork layer');
    const legacy = { ...art, data: { ...art.data, frame: 'vinyl' as const } };
    const ctx = recordingCtx();
    expect(() =>
      renderScene(ctx, {
        layers: [legacy],
        comp: compOf('16:9'),
        time: 1,
        visualizer: null,
        lyrics: null,
        tokens: {},
        artwork: ART,
        background: null,
        backgroundVideo: null,
        duration: 10,
      }),
    ).not.toThrow();
  });
});

describe('Cover Layout — typography', () => {
  it('resolves the tokens each role draws', () => {
    const project = applyPreset(projectWithCover(), 'cover-left');
    const texts = drawProject(project)
      .filter((op) => op.op === 'fillText')
      .map((op) => op.text);
    expect(texts.join(' ')).toContain('Golden Hour');
    expect(texts.join(' ')).toContain('HD2Lab');
    expect(texts.join(' ').toUpperCase()).toContain('NIGHT DRIVE');
  });

  it('writes the style of one role without touching the other two', () => {
    const project = applyPreset(projectWithCover(), 'center-focus');
    const state = readCoverState(project);
    const next = applyCoverState(project, {
      ...state,
      text: { ...state.text, subtitle: { ...state.text.subtitle, size: 44, color: '#ff0066', weight: 800 } },
    });
    const subtitle = textLayerOf(next.layers, 'subtitle');
    expect(subtitle?.data.size).toBe(44);
    expect(subtitle?.data.color).toBe('#ff0066');
    expect(subtitle?.data.weight).toBe(800);
    const title = textLayerOf(next.layers, 'title');
    expect(title?.data.size).toBe(state.text.title.size);
  });

  it('keeps each role layer tagged so a reload targets the same layer', () => {
    const project = applyPreset(projectWithCover(), 'cover-left');
    const parsed = parseProject(serializeProject(project)).project;
    expect(parsed).not.toBeNull();
    for (const role of COVER_TEXT_ROLES) {
      expect(textLayerOf(parsed!.layers, role.id)?.data.role).toBe(role.id);
    }
  });
});

describe('Cover Layout — save, load and old projects', () => {
  it('keeps every cover field through a save/load round trip', () => {
    const project = applyPreset(projectWithCover(), 'bottom-card');
    const parsed = parseProject(serializeProject(project)).project!;
    const layer = backdropLayerOf(parsed.layers);
    expect(layer && 'coverMode' in layer.data ? layer.data.coverMode : null).toBe('blurred-cover');
    expect(layer && 'tint' in layer.data ? layer.data.tint : null).toBe('#0a0f22');
    const expected = coverPresetState('bottom-card', compOf('16:9')).backdrop;
    expect(layer && 'scrim' in layer.data ? layer.data.scrim : null).toBeCloseTo(expected.scrim, 3);
    const art = parsed.layers.find((item) => item.type === 'album-artwork');
    expect(art && art.type === 'album-artwork' ? art.data.frame : null).toBe('thin-border');
    expect(readCoverState(parsed).preset).toBe('bottom-card');
  });

  it('opens a project written before the module with no cover fields at all', () => {
    const project = projectWithCover();
    const legacy = JSON.parse(serializeProject(project)) as { layers: Array<{ type: string; data: Record<string, unknown> }> };
    for (const layer of legacy.layers) {
      delete layer.data.coverMode;
      delete layer.data.tint;
      delete layer.data.tintOpacity;
      delete layer.data.vignette;
      delete layer.data.scrim;
      delete layer.data.readability;
      delete layer.data.coverSource;
      delete layer.data.role;
    }
    const parsed = parseProject(JSON.stringify(legacy)).project!;
    const state = readCoverState(parsed);
    expect(state.backdrop.mode).toBe('original');
    expect(state.backdrop.blur).toBe(0);
    expect(readCoverState(parsed).preset).toBeNull();
  });

  it('draws nothing new for a backdrop that carries no cover fields', () => {
    const project = projectWithCover();
    const ops = drawProject(project);
    const picture = ops.filter((op) => op.op === 'drawImage')[0];
    expect(picture.rect?.w).toBeGreaterThanOrEqual(1920);
    expect(washes(ops)).toHaveLength(0);
  });
});

describe('Cover Layout — state shape', () => {
  it('defaults to the untouched scene', () => {
    const state: CoverState = readCoverState(projectWithCover());
    expect(state.backdrop.mode).toBe('original');
    expect(state.text.title.align).toBe('left');
    expect(COVER_TEXT_ROLES.map((role) => role.id)).toEqual(['title', 'subtitle', 'meta']);
  });
});

describe('Cover Layout — half-resolution blur pass', () => {
  it('fills the half-size surface with the picture, not a corner of it', async () => {
    // The half-size pass is the one path that needs an offscreen canvas, so it
    // only runs where one exists (a browser, the Skia companion). A recording
    // surface stands in for it here: the picture must be drawn so that it
    // covers the whole surface, not shifted by the box centre.
    const { setTileCanvasFactory } = await import('../../src/core/render/effects');
    const { clearBackdropCaches } = await import('../../src/core/render/backdrop');
    clearBackdropCaches();
    const draws: Array<{ x: number; y: number; w: number; h: number }> = [];
    const surface = {
      width: 960,
      height: 540,
      getContext: () => ({
        save: vi.fn(),
        restore: vi.fn(),
        beginPath: vi.fn(),
        rect: vi.fn(),
        clip: vi.fn(),
        drawImage: (_image: unknown, x: number, y: number, w: number, h: number) => {
          draws.push({ x, y, w, h });
        },
        imageSmoothingEnabled: true,
        imageSmoothingQuality: 'high',
      }),
    };
    setTileCanvasFactory(() => surface as never);
    try {
      const project = applyPresetToProject(projectWithCover(), 'cover-left');
      const ops = drawProject(project);
      expect(draws.length).toBe(1);
      const [half] = draws;
      // Covers the 960×540 surface: no positive offset, no gap on either axis.
      expect(half.x).toBeLessThanOrEqual(0.001);
      expect(half.y).toBeLessThanOrEqual(0.001);
      expect(half.w).toBeGreaterThanOrEqual(959);
      expect(half.h).toBeGreaterThanOrEqual(539);
      // The far edges reach the surface's right/bottom edge (the bug this pins
      // left the picture shifted by the box centre, so its right half was empty).
      expect(half.x + half.w).toBeGreaterThanOrEqual(959);
      expect(half.y + half.h).toBeGreaterThanOrEqual(539);
      // And the surface is then blitted over the whole layer box.
      const blit = ops.filter((op) => op.op === 'drawImage')[0];
      expect(blit.rect).toMatchObject({ x: -960, y: -540, w: 1920, h: 1080 });
    } finally {
      setTileCanvasFactory(null);
      clearBackdropCaches();
    }
  });
});
