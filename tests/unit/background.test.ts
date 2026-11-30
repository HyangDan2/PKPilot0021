import { describe, expect, it, vi } from 'vitest';
import { compOf } from '../../src/core/scene/defaults';
import { mediaFilter, mediaView, registerImage, renderScene } from '../../src/core/render/scene';
import { repairLayer } from '../../src/core/project/migrations';
import type { BackgroundLayer, BackgroundVideoLayer, Layer } from '../../src/core/scene/types';

/**
 * The background composition controls (pan, zoom, brightness) must be one path:
 * the Studio canvas and the Companion both call `renderScene`, so these tests
 * read what that function hands to the context — the same numbers the export
 * writes into the frame pipe.
 */

function recordingCtx() {
  const draws: Array<{ image: unknown; x: number; y: number; w: number; h: number; filter: string }> = [];
  const filters: string[] = [];
  const state = { filter: 'none' as string };
  const ctx = {
    draws,
    filters,
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    font: '',
    textAlign: 'center',
    textBaseline: 'top',
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetY: 0,
    get filter() {
      return state.filter;
    },
    set filter(value: string) {
      state.filter = value;
      filters.push(value);
    },
    save: vi.fn(),
    restore: () => {
      state.filter = 'none';
    },
    translate: vi.fn(),
    rotate: vi.fn(),
    scale: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
    arcTo: vi.fn(),
    clip: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    createLinearGradient: () => ({ addColorStop: vi.fn() }),
    drawImage: (image: unknown, x: number, y: number, w: number, h: number) => {
      draws.push({ image, x, y, w, h, filter: state.filter });
    },
  };
  return ctx as unknown as CanvasRenderingContext2D & { draws: typeof draws; filters: string[] };
}

const IMAGE = { width: 100, height: 100 } as unknown as CanvasImageSource;

function backgroundLayer(data: Partial<BackgroundLayer['data']> = {}): BackgroundLayer {
  return {
    id: 'bg',
    name: '배경',
    type: 'background-image',
    visible: true,
    locked: false,
    z: 0,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 1 },
    data: {
      kind: 'image',
      gradient: { from: '#000000', to: '#111111', angle: 0 },
      imageUrl: 'test://picture',
      fit: 'cover',
      blur: 0,
      dim: 0,
      ...data,
    },
  };
}

function videoLayer(data: Partial<BackgroundVideoLayer['data']> = {}): BackgroundVideoLayer {
  return {
    id: 'vid',
    name: '배경 영상',
    type: 'background-video',
    visible: true,
    locked: false,
    z: 0,
    start: 0,
    end: 0,
    blend: 'normal',
    transform: { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 1 },
    data: {
      videoUrl: 'test://clip',
      fileName: 'clip.mp4',
      fit: 'cover',
      blur: 0,
      dim: 0,
      muted: true,
      loop: true,
      syncOffset: 0,
      trimStart: 0,
      trimEnd: 0,
      playbackRate: 1,
      ...data,
    },
  };
}

function draw(layers: Layer[], video: CanvasImageSource | null = null) {
  const ctx = recordingCtx();
  renderScene(ctx, {
    layers,
    comp: compOf('16:9'),
    time: 1,
    visualizer: null,
    lyrics: null,
    tokens: {},
    artwork: null,
    background: null,
    backgroundVideo: video,
    duration: 10,
  });
  return ctx;
}

describe('background composition — pan and zoom', () => {
  it('defaults to the fitted picture when the controls are absent (old project)', () => {
    registerImage('test://picture', IMAGE);
    const ctx = draw([backgroundLayer()]);
    expect(ctx.draws).toHaveLength(1);
    // cover on a 1920×1080 box for a square picture: 1920×1920, centred.
    expect(ctx.draws[0]).toMatchObject({ x: -960, y: -960, w: 1920, h: 1920 });
  });

  it('zooms the picture inside the same box', () => {
    registerImage('test://picture', IMAGE);
    const ctx = draw([backgroundLayer({ zoom: 2 })]);
    expect(ctx.draws[0]).toMatchObject({ w: 3840, h: 3840, x: -1920, y: -1920 });
  });

  it('pans by a fraction of the layer box', () => {
    registerImage('test://picture', IMAGE);
    const ctx = draw([backgroundLayer({ offsetX: 0.25, offsetY: -0.1 })]);
    const box = { w: 1920, h: 1080 };
    expect(ctx.draws[0].x).toBeCloseTo(-960 + 0.25 * box.w, 3);
    expect(ctx.draws[0].y).toBeCloseTo(-960 - 0.1 * box.h, 3);
  });

  it('pans and zooms a background video the same way', () => {
    const clip = { width: 1280, height: 720 } as unknown as CanvasImageSource;
    const ctx = draw([videoLayer({ zoom: 1.5, offsetX: -0.2 })], clip);
    expect(ctx.draws).toHaveLength(1);
    // cover of 16:9 in 16:9 = the box, ×1.5, shifted left by 20 % of the box.
    expect(ctx.draws[0].w).toBeCloseTo(2880, 3);
    expect(ctx.draws[0].h).toBeCloseTo(1620, 3);
    expect(ctx.draws[0].x).toBeCloseTo(-960 + (1920 - 2880) / 2 - 0.2 * 1920, 3);
  });

  it('clamps hand-edited values instead of trusting them', () => {
    expect(mediaView({ zoom: 99, offsetX: -9, offlineY: 1 } as never)).toEqual({ zoom: 8, offsetX: -1, offsetY: 0 });
    expect(mediaView({})).toEqual({ zoom: 1, offsetX: 0, offsetY: 0 });
  });
});

describe('background composition — brightness, blur and opacity', () => {
  it('draws a picture with no filter when every adjustment is neutral', () => {
    registerImage('test://picture', IMAGE);
    const ctx = draw([backgroundLayer()]);
    expect(ctx.draws[0].filter).toBe('none');
  });

  it('combines blur and brightness into one filter for the picture', () => {
    registerImage('test://picture', IMAGE);
    const ctx = draw([backgroundLayer({ blur: 12, brightness: 1.5 })]);
    expect(ctx.draws[0].filter).toBe('blur(12px) brightness(1.500)');
  });

  it('applies the same filter to a background video', () => {
    const clip = { width: 1280, height: 720 } as unknown as CanvasImageSource;
    const ctx = draw([videoLayer({ blur: 6, brightness: 0.6 })], clip);
    expect(ctx.draws[0].filter).toBe('blur(6px) brightness(0.600)');
  });

  it('carries the layer opacity into the draw', () => {
    registerImage('test://picture', IMAGE);
    const layer = backgroundLayer();
    layer.transform.opacity = 0.4;
    const ctx = draw([layer]);
    expect(ctx.globalAlpha).toBe(0.4);
  });

  it('describes the filter the same way for image and video data', () => {
    expect(mediaFilter({ blur: 0, brightness: 1 })).toBeNull();
    expect(mediaFilter({ blur: 4 })).toBe('blur(4px)');
    expect(mediaFilter({ blur: 0, brightness: 0.5 })).toBe('brightness(0.500)');
  });
});

describe('background composition — project repair', () => {
  it('fills the composition controls for a file written before they existed', () => {
    const repaired = repairLayer({
      id: 'bg',
      name: '배경',
      type: 'background-image',
      visible: true,
      locked: false,
      z: 0,
      start: 0,
      end: 0,
      blend: 'normal',
      transform: { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 1 },
      data: { kind: 'image', gradient: { from: '#000', to: '#111', angle: 0 }, imageUrl: 'x.png', fit: 'cover', blur: 0, dim: 0.2 },
    }) as BackgroundLayer;
    expect(repaired.data).toMatchObject({ fit: 'cover', dim: 0.2, brightness: 1, offsetX: 0, offsetY: 0, zoom: 1 });
  });

  it('clamps out-of-range composition values from a hand-edited file', () => {
    const repaired = repairLayer({
      id: 'vid',
      name: '배경 영상',
      type: 'background-video',
      visible: true,
      locked: false,
      z: 0,
      start: 0,
      end: 0,
      blend: 'normal',
      transform: { x: 0.5, y: 0.5, w: 1, h: 1, rotation: 0, opacity: 1 },
      data: { videoUrl: 'clip.mp4', fit: 'nonsense', brightness: 50, offsetX: -4, zoom: 0 },
    }) as BackgroundVideoLayer;
    expect(repaired.data).toMatchObject({ fit: 'cover', brightness: 3, offsetX: -1, zoom: 0.1 });
  });
});
