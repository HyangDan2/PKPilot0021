import { useState } from 'react';
import type { StudioController } from '../app/controller';
import type { StudioState } from '../core/project/store';
import { COMPOSITION_PRESETS, activeCompositionId, compositionPresetById } from '../core/scene/composition';
import { Icons } from './Icons';
import { CompositionPresetModal } from './modals/CompositionPresetModal';

interface Props {
  controller: StudioController;
  state: StudioState;
  /** The phone sheet shows the chips only; there is no room for the note. */
  compact?: boolean;
}

/**
 * Composition Preset entry point (Gate 2).
 *
 * One row of chips applies a composition in place — one press, one undo step —
 * and the studio opens the thumbnail grid for the full comparison. The active
 * composition is derived from the layers, so it is marked correctly after Undo
 * and after reloading a project.
 */
export function CompositionPresetSection({ controller, state, compact = false }: Props) {
  const [open, setOpen] = useState(false);
  const activeId = activeCompositionId(state.project);
  const active = activeId ? compositionPresetById(activeId) : null;
  return (
    <div className="section" data-testid="composition-section">
      <div className="section-head">
        Composition Preset
        <span className="pill" style={{ marginLeft: 'auto' }} data-testid="composition-active">
          {active ? active.name : '사용자 설정'}
        </span>
      </div>
      <div className="section-body">
        <div className="composition-chips" data-testid="composition-chips">
          {COMPOSITION_PRESETS.map((preset) => (
            <button
              key={preset.id}
              className={`btn tiny ${activeId === preset.id ? 'active' : ''}`}
              title={preset.note}
              data-testid={`composition-apply-${preset.id}`}
              onClick={() => controller.applyCompositionPreset(preset.id)}
            >
              {preset.name}
            </button>
          ))}
        </div>
        <button
          className="btn ghost"
          style={{ justifyContent: 'center', marginTop: 6 }}
          data-testid="composition-open-modal"
          onClick={() => setOpen(true)}
        >
          <Icons.sparkle size={13} /> Composition 프리셋 스튜디오 열기…
        </button>
        {!compact && (
          <div className="tiny-note">
            Colorful Visualizer의 색 렌더링 모드와 VFX 6종(Phase 1·2)을 조합한 프리셋입니다. 적용은 Undo 1단계이며, 프리셋을 바꾸면
            장면의 VFX 스택이 그 프리셋의 것으로 교체됩니다(직접 만든 VFX 레이어는 교체 대상).
          </div>
        )}
      </div>
      {open && <CompositionPresetModal controller={controller} state={state} onClose={() => setOpen(false)} />}
    </div>
  );
}
