import { describe, expect, it } from 'vitest';
import { previewRenderScale } from '../../src/core/render/displayScale';

describe('preview backing store — resolution and DPR (WO-01)', () => {
  it('never renders a composition below its own resolution', () => {
    // A small laptop window at 1×: the canvas is still 1920×1080, supersampled
    // by the browser — never a 760 px picture blown up.
    expect(previewRenderScale(760, 1, 1920, 1080)).toBe(1);
    expect(previewRenderScale(390, 3, 1920, 1080)).toBe(1);
  });

  it('follows the display device pixels on a large HiDPI screen', () => {
    // 1440 CSS px at 2× = 2880 device px over a 1920 composition → 1.5×,
    // capped by the ~4.2 MP ceiling.
    const scale = previewRenderScale(1440, 2, 1920, 1080);
    expect(scale).toBeGreaterThan(1);
    expect(scale).toBeLessThanOrEqual(2);
    expect(scale * 1920 * scale * 1080).toBeLessThanOrEqual(4_300_000);
  });

  it('caps the total pixel count instead of letting a 4K screen balloon', () => {
    const scale = previewRenderScale(3840, 2, 1920, 1080);
    expect(scale).toBeLessThanOrEqual(2);
    expect(Math.round(1920 * scale) * Math.round(1080 * scale)).toBeLessThanOrEqual(4_300_000);
  });

  it('keeps the aspect ratio intact at every scale', () => {
    for (const [display, dpr] of [
      [800, 1],
      [1280, 2],
      [1920, 1],
      [3840, 2],
    ] as const) {
      const scale = previewRenderScale(display, dpr, 1920, 1080);
      expect(Math.round(1920 * scale) / Math.round(1080 * scale)).toBeCloseTo(16 / 9, 2);
    }
  });

  it('survives a degenerate composition size', () => {
    expect(previewRenderScale(800, 2, 0, 0)).toBeGreaterThanOrEqual(1);
  });
});
