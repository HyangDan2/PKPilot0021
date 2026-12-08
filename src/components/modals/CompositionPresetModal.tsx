import { useEffect, useMemo, useRef } from 'react';
import type { StudioController } from '../../app/controller';
import type { StudioState } from '../../core/project/store';
import type { VisualizerConfig } from '../../core/scene/types';
import { DEFAULT_VISUALIZER } from '../../core/scene/defaults';
import { COMPOSITION_PRESETS, activeCompositionId, compositionKinds, type CompositionPreset } from '../../core/scene/composition';
import { analysisFromFrame } from '../../core/audio/analysis';
import { drawVisualizer } from '../../core/visualizer/draw';
import type { VisualizerFrame } from '../../core/visualizer/frame';
import { drawVfxLayer } from '../../core/vfx/render';
import { makeVfxData, VFX_KIND_SHORT } from '../../core/vfx/types';
import { StudioModal } from '../StudioModal';
import { Icons } from '../Icons';

/**
 * One deterministic music-like frame for the thumbnails: the same synthetic
 * spectrum the visualizer preset modal uses, so two grids of cards read the
 * same way.
 */
function thumbnailFrame(count: number): VisualizerFrame {
  const bars = new Float32Array(count);
  const wave = new Float32Array(64);
  for (let i = 0; i < count; i += 1) {
    const u = i / Math.max(1, count - 1);
    const bass = Math.exp(-Math.pow((u - 0.16) / 0.14, 2)) * 0.92;
    const mid = Math.exp(-Math.pow((u - 0.48) / 0.18, 2)) * 0.72;
    const high = Math.exp(-Math.pow((u - 0.78) / 0.14, 2)) * 0.56;
    const ripple = 0.14 * Math.sin(u * Math.PI * 11) + 0.08 * Math.cos(u * Math.PI * 23);
    bars[i] = Math.min(1, Math.max(0.06, bass + mid + high + ripple));
  }
  for (let i = 0; i < wave.length; i += 1) {
    const u = i / wave.length;
    wave[i] = Math.sin(u * Math.PI * 6) * 0.6 + Math.sin(u * Math.PI * 15) * 0.25;
  }
  return { bars, wave, level: 0.72, bass: 0.85, mid: 0.65, treble: 0.5, peak: 0.94, progress: 0.42, time: 1.8 };
}

/** The audio the thumbnail effects react to, in the shape the renderer reads. */
const THUMB_FRAME = thumbnailFrame(64);
const THUMB_AUDIO = analysisFromFrame(THUMB_FRAME, 1.8, 0.42);

function CompositionThumb({ preset }: { preset: CompositionPreset }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const bg = ctx.createRadialGradient(w * 0.5, h * 0.45, 6, w * 0.5, h * 0.5, w * 0.7);
    bg.addColorStop(0, '#141a30');
    bg.addColorStop(1, '#05060e');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const config: VisualizerConfig = { ...DEFAULT_VISUALIZER, ...preset.visualizer } as VisualizerConfig;
    const frame = thumbnailFrame(Math.max(24, Math.min(96, config.barCount ?? 64)));
    // Ambient effects first, the visualizer, then the foreground ones — the
    // same order the scene renderer uses (z 3–4 / 5 / 19–22).
    const draw = (kind: CompositionPreset['vfx'][number]['kind'], spec: CompositionPreset['vfx'][number]) => {
      const data = makeVfxData(kind, spec.data ?? {});
      drawVfxLayer(ctx, data, { w, h }, 1.8, THUMB_AUDIO);
    };
    for (const spec of preset.vfx) if ((spec.z ?? 20) < 5) draw(spec.kind, spec);
    ctx.save();
    drawVisualizer(ctx, frame, config, { x: w * 0.06, y: h * 0.08, w: w * 0.88, h: h * 0.84 });
    ctx.restore();
    for (const spec of preset.vfx) if ((spec.z ?? 20) >= 5) draw(spec.kind, spec);
  }, [preset]);

  return <canvas ref={ref} width={320} height={180} className="viz-card-canvas" data-testid={`composition-thumb-${preset.id}`} />;
}

interface Props {
  controller: StudioController;
  state: StudioState;
  onClose: () => void;
}

/**
 * Composition Preset Studio — the six pairs of visualizer colour design and VFX
 * stack, applied in one press. Switching is one undo step; the card of the
 * composition the project currently shows is marked from the layers themselves,
 * so it also stays right after Undo/Redo.
 */
export function CompositionPresetModal({ controller, state, onClose }: Props) {
  const active = useMemo(() => activeCompositionId(state.project), [state.project]);
  return (
    <StudioModal
      title="Composition Preset Studio"
      subtitle="Colorful Visualizer의 4가지 색 렌더링 모드와 VFX 6종(Phase 1·2)을 미리 조합한 프리셋입니다. 한 번 누르면 장면 전체가 바뀌고, Ctrl/⌘+Z 한 번으로 되돌아갑니다."
      size="xl"
      testId="composition-preset-modal"
      onClose={onClose}
      footer={
        <button className="btn primary" onClick={onClose}>
          완료
        </button>
      }
    >
      <div className="viz-card-grid" data-testid="composition-preset-grid">
        {COMPOSITION_PRESETS.map((preset) => {
          const isActive = active === preset.id;
          return (
            <button
              key={preset.id}
              className={`viz-card ${isActive ? 'active' : ''}`}
              data-testid={`composition-preset-${preset.id}`}
              onClick={() => {
                controller.applyCompositionPreset(preset.id);
                onClose();
              }}
            >
              <div className="viz-card-thumb">
                <CompositionThumb preset={preset} />
                {isActive && (
                  <span className="viz-card-check">
                    <Icons.check size={12} />
                  </span>
                )}
                <span className="viz-card-badge">4모드 · 6VFX</span>
              </div>
              <div className="viz-card-meta">
                <div className="viz-card-title-row">
                  <strong>{preset.name}</strong>
                  <span className="viz-swatch-dots">
                    {preset.swatch.map((hex) => (
                      <span key={hex} style={{ background: hex }} />
                    ))}
                  </span>
                </div>
                <small>{preset.note}</small>
                <div className="composition-tags" data-testid={`composition-tags-${preset.id}`}>
                  {compositionKinds(preset).map((kind) => (
                    <span key={kind} className="composition-tag" data-testid={`composition-tag-${preset.id}-${kind}`}>
                      {VFX_KIND_SHORT[kind]}
                    </span>
                  ))}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </StudioModal>
  );
}
