import type { StudioController } from '../../app/controller';
import type { StudioState } from '../../core/project/store';
import { EffectsPanel } from '../EffectsPanel';
import { StudioModal } from '../StudioModal';

interface Props {
  controller: StudioController;
  state: StudioState;
  onClose: () => void;
}

export function EffectsModal({ controller, state, onClose }: Props) {
  return (
    <StudioModal
      title="Global Scene Effects"
      subtitle="비 · 눈 · 파티클 · 필름 그레인 · 글로우 · 비네트 · 카메라 모션을 장면 전체에 적용합니다."
      size="md"
      testId="effects-modal"
      onClose={onClose}
      footer={
        <button className="btn primary" onClick={onClose}>
          완료
        </button>
      }
    >
      <EffectsPanel controller={controller} state={state} />
    </StudioModal>
  );
}
