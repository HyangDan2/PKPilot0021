import { describe, expect, it, vi } from 'vitest';
import { barGeometry, drawVisualizer, roundedRect } from '../../src/core/visualizer/draw';
import { silentFrame, type VisualizerFrame } from '../../src/core/visualizer/frame';
import { DEFAULT_VISUALIZER } from '../../src/core/scene/defaults';
import { layerActive, renderScene, resolveTokens, wrapText } from '../../src/core/render/scene';
import { createDefaultLayers, compOf } from '../../src/core/scene/defaults';

function mockCtx() {
  const calls: Record<string, number> = {};
  const texts: string[] = [];
  const bump = (name: string) => {
    calls[name] = (calls[name] ?? 0) + 1;
  };
  const gradient = { addColorStop: vi.fn() };
  const ctx = {
    calls,
    texts,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    lineCap: '',
    lineJoin: '',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetY: 0,
    font: '',
    textAlign: 'center',
    textBaseline: 'top',
    save: () => bump('save'),
    restore: () => bump('restore'),
    translate: () => bump('translate'),
    rotate: () => bump('rotate'),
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
      texts.push(text);
    },
    strokeText: () => bump('strokeText'),
    measureText: (text: string) => ({ width: text.length * 9 }),
    createLinearGradient: () => gradient,
  };
  return ctx as unknown as CanvasRenderingContext2D & { calls: Record<string, number>; texts: string[] };
}

const frame: VisualizerFrame = {
  ...silentFrame(0.35, 3),
  bars: new Float32Array(72).fill(0.6),
  wave: new Float32Array(160).map((_, index) => Math.sin(index / 6) * 0.5),
  level: 0.4,
  bass: 0.5,
  mid: 0.6,
  treble: 0.3,
  peak: 0.6,
};

const rect = { x: 0, y: 0, w: 720, h: 200 };

describe('visualizer drawing', () => {
  it('draws one bar per spectrum value for the linear preset', () => {
    const ctx = mockCtx();
    drawVisualizer(ctx, frame, { ...DEFAULT_VISUALIZER, preset: 'linear' }, rect);
    expect(ctx.calls.fillRect).toBe(72);
  });

  it('mirrors bars around the centre', () => {
    const ctx = mockCtx();
    drawVisualizer(ctx, frame, { ...DEFAULT_VISUALIZER, preset: 'mirrored' }, rect);
    expect(ctx.calls.fillRect).toBe(144);
  });

  it('draws a radial spoke per bar for the circular preset', () => {
    const ctx = mockCtx();
    drawVisualizer(ctx, frame, { ...DEFAULT_VISUALIZER, preset: 'circular' }, rect);
    expect(ctx.calls.stroke).toBe(72);
  });

  it('strokes a single waveform path', () => {
    const ctx = mockCtx();
    drawVisualizer(ctx, frame, { ...DEFAULT_VISUALIZER, preset: 'waveform' }, rect);
    expect(ctx.calls.stroke).toBe(1);
  });

  it('fills a progress bar including the elapsed part', () => {
    const ctx = mockCtx();
    drawVisualizer(ctx, frame, { ...DEFAULT_VISUALIZER, preset: 'progress' }, rect);
    expect(ctx.calls.fill).toBe(2);
  });

  it('draws nothing when the preset is off', () => {
    const ctx = mockCtx();
    drawVisualizer(ctx, frame, { ...DEFAULT_VISUALIZER, preset: 'off' }, rect);
    expect(Object.keys(ctx.calls).length).toBe(0);
  });

  it('keeps bars inside their slot and never zero-width', () => {
    const geometry = barGeometry(8, { x: 10, y: 0, w: 80, h: 40 }, 0.6, 0.4);
    expect(geometry.length).toBe(8);
    for (const bar of geometry) {
      expect(bar.w).toBeGreaterThan(0);
      expect(bar.w).toBeLessThanOrEqual(10);
    }
  });

  it('clamps the corner radius of a rounded rect', () => {
    const ctx = mockCtx();
    roundedRect(ctx, 0, 0, 10, 10, 999);
    expect(ctx.calls.arcTo).toBe(4);
  });
});

describe('scene rendering', () => {
  const comp = compOf('16:9');

  it('resolves tokens case-insensitively and drops unknown ones', () => {
    expect(resolveTokens('{{title}} — {{artist}}', { title: 'Glass Wave', artist: 'HD2' })).toBe('Glass Wave — HD2');
    expect(resolveTokens('{{nope}}', {})).toBe('');
    expect(resolveTokens('{{ Title }}', { title: 'x' })).toBe('x');
  });

  it('knows when a layer is on screen', () => {
    const layer = createDefaultLayers('16:9')[1];
    expect(layerActive(layer, 0, 100)).toBe(true);
    layer.start = 10;
    layer.end = 20;
    expect(layerActive(layer, 5, 100)).toBe(false);
    expect(layerActive(layer, 15, 100)).toBe(true);
    expect(layerActive(layer, 20, 100)).toBe(false);
  });

  it('wraps long text at the layer width', () => {
    const ctx = mockCtx();
    const lines = wrapText(ctx, 'one two three four five six seven eight nine ten', 80);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join(' ')).toBe('one two three four five six seven eight nine ten');
    expect(wrapText(ctx, '줄바꿈\n테스트', 500)).toEqual(['줄바꿈', '테스트']);
  });

  it('draws the active layers with the current track tokens', () => {
    const ctx = mockCtx() as unknown as CanvasRenderingContext2D & { calls: Record<string, number> };
    const layers = createDefaultLayers('16:9');
    renderScene(ctx, {
      layers,
      comp,
      time: 3,
      visualizer: frame,
      lyrics: { lines: ['첫 줄', '둘째 줄', '셋째 줄'], active: 1 },
      tokens: { title: 'Glass Wave', artist: 'HD2Lab Sessions' },
      artwork: null,
      background: null,
      duration: 120,
    });
    expect(ctx.calls.fillRect).toBeGreaterThan(0);
    expect(ctx.calls.fillText).toBeGreaterThan(0);
    // background + artwork placeholder + title + 2 lyric lines (context = 1)
    expect(ctx.calls.save).toBeGreaterThanOrEqual(6);
  });

  it('keeps editor placeholders out of a rendered frame', () => {
    const ctx = mockCtx() as unknown as CanvasRenderingContext2D & { texts: string[] };
    const layers = createDefaultLayers('16:9');
    const lyrics = layers.find((layer) => layer.type === 'lyrics')!;
    renderScene(ctx, {
      layers,
      comp,
      time: 3,
      visualizer: frame,
      lyrics: null,
      tokens: { title: 'Glass Wave' },
      artwork: null,
      background: null,
      duration: 120,
      showPlaceholders: false,
    });
    expect(ctx.texts).toContain('Glass Wave');
    expect(ctx.texts).not.toContain('NO ARTWORK');
    expect(ctx.texts.join(' ')).not.toContain(lyrics.type === 'lyrics' ? lyrics.data.fallback : 'never');
  });

  it('skips hidden layers', () => {
    const ctx = mockCtx() as unknown as CanvasRenderingContext2D & { calls: Record<string, number>; texts: string[] };
    const layers = createDefaultLayers('16:9');
    const title = layers.find((layer) => layer.type === 'text')!;
    title.visible = false;
    renderScene(ctx, {
      layers,
      comp,
      time: 3,
      visualizer: null,
      lyrics: null,
      tokens: { title: 'Hidden' },
      artwork: null,
      background: null,
      duration: 120,
    });
    expect(ctx.texts).not.toContain('Hidden');
    expect(ctx.texts).toContain('NO ARTWORK');
  });
});
