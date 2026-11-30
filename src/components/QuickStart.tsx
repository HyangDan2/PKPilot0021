import { useState } from 'react';
import type { StudioController } from '../app/controller';
import type { StudioState } from '../core/project/store';
import { SAMPLE_AUDIO, SAMPLE_PROJECT } from '../core/samples';
import { Icons } from './Icons';

interface Props {
  controller: StudioController;
  state: StudioState;
  /** `full` is the empty-state card, `compact` the menu row, `cta` one button. */
  variant?: 'full' | 'compact' | 'cta';
  className?: string;
}

/**
 * WO-09 — Try Sample Project.
 *
 * One press builds a complete scene (sample audio + sample background +
 * Visualizer V2 + playlist + timeline at 16:9). When the open project already
 * holds work the button turns into a confirm strip instead of replacing it
 * silently: the confirm is inline so it reads the same on desktop and on a phone.
 */
export function SampleProjectButton({ controller, state, variant = 'full', className = '' }: Props) {
  const [stage, setStage] = useState<'idle' | 'confirm' | 'working'>('idle');
  const busy = stage === 'working';
  const hasWork = controller.hasWork();

  const start = async () => {
    setStage('working');
    try {
      await controller.createSampleProject();
    } finally {
      setStage('idle');
    }
  };

  const onClick = () => {
    if (busy) return;
    if (hasWork && stage !== 'confirm') {
      setStage('confirm');
      return;
    }
    void start();
  };

  if (variant === 'cta') {
    return (
      <div className={`sample-project cta ${className}`} data-testid="sample-project-cta">
        {stage === 'confirm' ? (
          <ConfirmStrip state={state} busy={busy} onCancel={() => setStage('idle')} onConfirm={() => void start()} />
        ) : (
          <button className="btn primary" onClick={onClick} disabled={busy} data-testid="sample-project-start">
            <Icons.spark size={14} />
            {busy ? '샘플 프로젝트 준비 중…' : 'Try Sample Project'}
          </button>
        )}
      </div>
    );
  }

  if (variant === 'compact') {
    return (
      <div className={`sample-project compact ${className}`} data-testid="sample-project-row">
        <button className="menu-item sample-project-item" onClick={onClick} disabled={busy} data-testid="sample-project-menu">
          <Icons.spark size={14} />
          Try Sample Project
          <span className="sample-project-tag">샘플</span>
        </button>
        {stage === 'confirm' && <ConfirmStrip state={state} busy={busy} onCancel={() => setStage('idle')} onConfirm={() => void start()} />}
      </div>
    );
  }

  return (
    <div className={`sample-project full ${className}`} data-testid="sample-project-card">
      <div className="sample-project-head">
        <span className="sample-project-badge">
          <Icons.spark size={13} /> Quick Start
        </span>
        <span className="sample-project-len">16:9 · 30fps · {SAMPLE_AUDIO[0].duration}초</span>
      </div>
      <strong className="sample-project-title">Try Sample Project</strong>
      <p className="sample-project-body">
        {SAMPLE_PROJECT.name} — 샘플 음악과 배경, 비주얼라이저 V2가 준비된 장면을 한 번에 엽니다. 가사와 앨범 아트는 꺼진
        상태로 시작합니다.
      </p>
      <div className="sample-project-chips" aria-hidden="true">
        {SAMPLE_AUDIO.map((track) => (
          <span key={track.id} className="sample-chip">
            {track.name}
          </span>
        ))}
        <span className="sample-chip">Aurora Sky</span>
      </div>
      {stage === 'confirm' ? (
        <ConfirmStrip
          state={state}
          busy={busy}
          onCancel={() => setStage('idle')}
          onConfirm={() => void start()}
        />
      ) : (
        <button className="btn primary sample-project-cta" onClick={onClick} disabled={busy} data-testid="sample-project-start-panel">
          <Icons.spark size={14} />
          {busy ? '샘플 프로젝트 준비 중…' : 'Try Sample Project'}
        </button>
      )}
    </div>
  );
}

function ConfirmStrip({
  state,
  busy,
  onCancel,
  onConfirm,
}: {
  state: StudioState;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const detail = [
    state.project.tracks.length ? `음원 ${state.project.tracks.length}곡` : '',
    state.project.name && state.project.name !== 'Untitled Playlist' ? `“${state.project.name}”` : '',
    state.project.templateId ? '템플릿' : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <div className="sample-confirm" role="alertdialog" aria-label="샘플 프로젝트로 덮어쓰기 확인" data-testid="sample-project-confirm">
      <p>
        지금 프로젝트{detail ? `(${detail})` : ''}를 덮어씁니다. 계속할까요?
      </p>
      <div className="sample-confirm-actions">
        <button className="btn tiny ghost" onClick={onCancel} disabled={busy} data-testid="sample-project-cancel">
          취소
        </button>
        <button className="btn tiny primary" onClick={onConfirm} disabled={busy} data-testid="sample-project-confirm-ok">
          {busy ? '준비 중…' : '샘플 열기'}
        </button>
      </div>
    </div>
  );
}
