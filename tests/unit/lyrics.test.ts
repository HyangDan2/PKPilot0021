import { describe, expect, it, vi } from 'vitest';
import { lineOpacity, lyricsView } from '../../src/core/render/lyrics';
import { parseLrc } from '../../src/upstream/sona/LrcParser';
import { renderScene } from '../../src/core/render/scene';
import { compOf, createDefaultLayers } from '../../src/core/scene/defaults';
import { silentFrame } from '../../src/core/visualizer/frame';

const LRC = `[ti:Glass Wave]
[00:00.00]첫 번째 줄
[00:04.00]두 번째 줄
[00:09.50]세 번째 줄
`;

function mockCtx() {
  const texts: string[] = [];
  const calls: Record<string, number> = {};
  const bump = (name: string) => {
    calls[name] = (calls[name] ?? 0) + 1;
  };
  const gradient = { addColorStop: vi.fn() };
  const ctx = {
    texts,
    calls,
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
    createRadialGradient: () => gradient,
    createPattern: () => null,
  };
  return ctx as unknown as CanvasRenderingContext2D & { texts: string[]; calls: Record<string, number> };
}

describe('LRC synchronisation', () => {
  const parsed = parseLrc(LRC);

  it('tracks the active line, progress and remaining time', () => {
    const atStart = lyricsView(parsed.lines, 0);
    expect(atStart.active).toBe(0);
    expect(atStart.lines).toEqual(['첫 번째 줄', '두 번째 줄', '세 번째 줄']);
    expect(atStart.progress).toBeCloseTo(0, 5);
    expect(atStart.remaining).toBeCloseTo(4, 5);

    const middle = lyricsView(parsed.lines, 2);
    expect(middle.active).toBe(0);
    expect(middle.progress).toBeCloseTo(0.5, 5);

    const second = lyricsView(parsed.lines, 5);
    expect(second.active).toBe(1);
    expect(second.remaining).toBeCloseTo(4.5, 5);

    const end = lyricsView(parsed.lines, 30);
    expect(end.active).toBe(2);
    expect(end.remaining).toBeNull();
  });

  it('returns an empty view for empty lyrics', () => {
    const view = lyricsView([], 3);
    expect(view.lines).toEqual([]);
    expect(view.active).toBe(-1);
  });

  it('crossfades the next line in near the end of the current one', () => {
    const nearEnd = lyricsView(parsed.lines, 3.8);
    expect(lineOpacity(0, nearEnd, 0.72, 0.35)).toBeCloseTo(1, 5);
    const nextOpacity = lineOpacity(1, nearEnd, 0.72, 0.35);
    expect(nextOpacity).toBeGreaterThan(0.72);
    expect(nextOpacity).toBeLessThanOrEqual(1);
    const far = lyricsView(parsed.lines, 1);
    expect(lineOpacity(2, far, 0.72, 0.35)).toBe(0);
  });
});

describe('lyrics rendering', () => {
  const comp = compOf('16:9');
  const parsed = parseLrc(LRC);

  it('renders the active line and its faded context', () => {
    const ctx = mockCtx();
    const layers = createDefaultLayers('16:9');
    renderScene(ctx, {
      layers,
      comp,
      time: 5,
      visualizer: silentFrame(),
      lyrics: lyricsView(parsed.lines, 5),
      tokens: { title: 'Glass Wave' },
      artwork: null,
      background: null,
      duration: 20,
    });
    expect(ctx.texts).toContain('두 번째 줄');
    expect(ctx.texts).toContain('첫 번째 줄');
    expect(ctx.texts).toContain('세 번째 줄');
  });

  it('falls back to the placeholder line when a track has no LRC', () => {
    const ctx = mockCtx();
    const layers = createDefaultLayers('16:9');
    const lyrics = layers.find((layer) => layer.type === 'lyrics')!;
    if (lyrics.type === 'lyrics') lyrics.data.fallback = '가사 없음';
    renderScene(ctx, {
      layers,
      comp,
      time: 1,
      visualizer: silentFrame(),
      lyrics: null,
      tokens: { title: 'No lyrics' },
      artwork: null,
      background: null,
      duration: 20,
    });
    expect(ctx.texts).toContain('가사 없음');
  });

  it('draws a background plate behind lyrics when enabled', () => {
    const ctx = mockCtx();
    const layers = createDefaultLayers('16:9');
    const lyrics = layers.find((layer) => layer.type === 'lyrics')!;
    if (lyrics.type === 'lyrics') {
      lyrics.data.box = true;
      lyrics.data.boxOpacity = 0.5;
    }
    renderScene(ctx, {
      layers,
      comp,
      time: 5,
      visualizer: silentFrame(),
      lyrics: lyricsView(parsed.lines, 5),
      tokens: {},
      artwork: null,
      background: null,
      duration: 20,
    });
    expect(ctx.calls.arcTo).toBeGreaterThan(0);
    expect(ctx.texts).toContain('두 번째 줄');
  });
});
