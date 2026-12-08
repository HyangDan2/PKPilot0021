import { useMemo, useState } from 'react';
import type { VisualizerConfig } from '../../core/scene/types';
import { PALETTES, type VisualizerGeometryId } from '../../core/visualizer/unified/vocabulary';
import {
  PRESET_LIBRARY,
  activePresetFor,
  presetShapeGroups,
  type VisualizerPresetEntry,
} from '../../core/visualizer/unified/presets';
import { StudioModal } from '../StudioModal';
import { Icons } from '../Icons';
import { VisualizerThumb } from '../visualizer/VisualizerThumb';

interface Props {
  current: VisualizerConfig;
  onApply: (entry: VisualizerPresetEntry) => void;
  onClose: () => void;
}

type Filter = 'all' | VisualizerGeometryId;

/**
 * Unified Preset Library.
 *
 * One library, grouped by the shape each look draws — no Classic / Premium / AE /
 * V3 separations, because a user choosing a look is choosing a shape and a feel,
 * not a release generation. Every card is drawn by the same thumbnail renderer on
 * the same backdrop with the same synthetic track, applied through the same
 * function and judged active by the same comparison, so the library, the Shape
 * tab and the Quick paths can never disagree about what a preset is.
 */
export function VisualizerPresetModal({ current, onApply, onClose }: Props) {
  const [filter, setFilter] = useState<Filter>('all');
  const groups = useMemo(() => presetShapeGroups(), []);
  const active = activePresetFor(current);

  const tabs = [
    { id: 'all', label: '전체', badge: PRESET_LIBRARY.length },
    ...groups.map((group) => ({ id: group.shape, label: group.label, badge: group.items.length })),
  ];
  const visible = filter === 'all' ? groups : groups.filter((group) => group.shape === filter);

  return (
    <StudioModal
      title="Preset Library"
      subtitle="Shape별로 정리된 22종 프리셋 — 같은 배경·같은 음원·같은 미리보기로 비교하고 한 번에 적용합니다."
      size="xl"
      testId="visualizer-preset-modal"
      tabs={tabs}
      activeTab={filter}
      onTabChange={(id) => setFilter(id as Filter)}
      onClose={onClose}
    >
      <div className="viz-library-state" data-testid="viz-library-state">
        {active ? (
          <>
            현재 프리셋 <strong>{active.name}</strong>
          </>
        ) : (
          <>현재 상태 <strong>Custom</strong> — 어떤 프리셋과도 정확히 일치하지 않습니다.</>
        )}
      </div>
      {visible.map((group) => (
        <div key={group.shape} className="viz-modal-group">
          <div className="viz-modal-group-head">{group.label}</div>
          <div className="viz-card-grid">
            {group.items.map((entry) => {
              const isActive = active?.id === entry.id;
              const palette = entry.config.palette ? PALETTES[entry.config.palette] : null;
              return (
                <button
                  key={entry.id}
                  className={`viz-card ${isActive ? 'active' : ''}`}
                  data-testid={`modal-preset-${entry.id}`}
                  onClick={() => {
                    onApply(entry);
                    onClose();
                  }}
                >
                  <div className="viz-card-thumb">
                    <VisualizerThumb config={{ ...entry.config, smoothing: 0 }} label={`${entry.name} 프리셋 미리보기`} />
                    {isActive && (
                      <span className="viz-card-check">
                        <Icons.check size={12} />
                      </span>
                    )}
                    {entry.config.shader ? <span className="viz-card-badge">AE</span> : null}
                  </div>
                  <div className="viz-card-meta">
                    <div className="viz-card-title-row">
                      <strong>{entry.name}</strong>
                      {palette && (
                        <span className="viz-swatch-dots">
                          {palette.stops.map((hex, idx) => (
                            <span key={idx} style={{ background: hex }} />
                          ))}
                        </span>
                      )}
                    </div>
                    <small>{entry.note}</small>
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
