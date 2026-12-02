import { useEffect, useMemo, useRef, useState } from 'react';
import type { VisualizerConfig } from '../../core/scene/types';
import { DEFAULT_VISUALIZER } from '../../core/scene/defaults';
import { drawVisualizerV2 } from '../../core/visualizer/v2/draw';
import {
  PALETTES,
  classicPresets,
  cuttingEdgePresets,
  premiumPresets,
  type VisualizerV2Preset,
} from '../../core/visualizer/v2/types';
import type { VisualizerFrame } from '../../core/visualizer/frame';
import { StudioModal } from '../StudioModal';
import { Icons } from '../Icons';

interface Props {
  current: VisualizerConfig;
  onApply: (config: Partial<VisualizerConfig>) => void;
  onClose: () => void;
}

/** Deterministic synthetic musical spectrum used to render crisp preset thumbnails. */
function makePreviewFrame(count: number): VisualizerFrame {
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

function PresetCanvasThumb({ preset }: { preset: VisualizerV2Preset }) {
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

    // Deep studio vignette backdrop
    const bg = ctx.createRadialGradient(w * 0.5, h * 0.48, 8, w * 0.5, h * 0.5, w * 0.68);
    bg.addColorStop(0, '#12182d');
    bg.addColorStop(1, '#060811');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const cfg: VisualizerConfig = {
      ...DEFAULT_VISUALIZER,
      ...preset.config,
    };
    const count = Math.max(24, Math.min(96, cfg.barCount ?? 56));
    const frame = makePreviewFrame(count);
    ctx.save();
    if (preset.id === 'eclipse') {
      ctx.translate(w / 2, h / 2);
      ctx.rotate((-22 * Math.PI) / 180);
      ctx.translate(-w / 2, -h / 2);
    }
    const rect = preset.config.shader
      ? { x: 0, y: 0, w, h }
      : { x: w * 0.08, y: h * 0.1, w: w * 0.84, h: h * 0.8 };
    drawVisualizerV2(ctx, frame, cfg, rect);
    ctx.restore();
  }, [preset]);

  return <canvas ref={ref} width={320} height={180} className="viz-card-canvas" />;
}

type Category = 'all' | 'cutting-edge' | 'premium' | 'classic';

export function VisualizerPresetModal({ current, onApply, onClose }: Props) {
  const [category, setCategory] = useState<Category>('all');
  const groups = useMemo(
    () => [
      { id: 'cutting-edge' as const, label: 'Atelier WebGL2 · Cutting-Edge', items: cuttingEdgePresets() },
      { id: 'premium' as const, label: 'Premium Reference', items: premiumPresets() },
      { id: 'classic' as const, label: 'Classic', items: classicPresets() },
    ],
    [],
  );

  const visibleGroups = category === 'all' ? groups : groups.filter((g) => g.id === category);

  const isSelected = (preset: VisualizerV2Preset) =>
    (current.shader ?? undefined) === (preset.config.shader ?? undefined) &&
    current.geometry === preset.config.geometry &&
    current.renderStyle === preset.config.renderStyle &&
    current.motionStyle === preset.config.motionStyle &&
    current.palette === preset.config.palette;

  return (
    <StudioModal
      title="Visualizer Preset Studio"
      subtitle="실시간 캔버스 프리뷰를 비교하고 클릭 한 번으로 비주얼라이저 스타일을 적용합니다."
      size="xl"
      testId="visualizer-preset-modal"
      tabs={[
        { id: 'all', label: '전체', badge: groups.reduce((s, g) => s + g.items.length, 0) },
        { id: 'cutting-edge', label: 'Atelier', badge: cuttingEdgePresets().length },
        { id: 'premium', label: 'Premium', badge: premiumPresets().length },
        { id: 'classic', label: 'Classic', badge: classicPresets().length },
      ]}
      activeTab={category}
      onTabChange={(id) => setCategory(id as Category)}
      onClose={onClose}
    >
      {visibleGroups.map((group) => (
        <div key={group.id} className="viz-modal-group">
          <div className="viz-modal-group-head">{group.label}</div>
          <div className="viz-card-grid">
            {group.items.map((preset) => {
              const active = isSelected(preset);
              const palette = preset.config.palette ? PALETTES[preset.config.palette] : null;
              return (
                <button
                  key={preset.id}
                  className={`viz-card ${active ? 'active' : ''}`}
                  data-testid={`modal-preset-${preset.id}`}
                  onClick={() => {
                    onApply({
                      ...preset.config,
                      preset: current.preset === 'off' ? 'linear' : current.preset,
                    });
                    onClose();
                  }}
                >
                  <div className="viz-card-thumb">
                    <PresetCanvasThumb preset={preset} />
                    {active && (
                      <span className="viz-card-check">
                        <Icons.check size={12} />
                      </span>
                    )}
                    {preset.config.shader ? (
                      <span className="viz-card-badge">WebGL2</span>
                    ) : preset.group === 'cutting-edge' ? (
                      <span className="viz-card-badge">V2.2</span>
                    ) : null}
                  </div>
                  <div className="viz-card-meta">
                    <div className="viz-card-title-row">
                      <strong>{preset.name}</strong>
                      {palette && (
                        <span className="viz-swatch-dots">
                          {palette.stops.map((hex, idx) => (
                            <span key={idx} style={{ background: hex }} />
                          ))}
                        </span>
                      )}
                    </div>
                    <small>{preset.note}</small>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </StudioModal>
  );
}
