import type { StudioController } from '../../app/controller';
import type { TrackClip } from '../../core/audio/types';
import { formatTime } from '../../core/audio/timeline';
import { StudioModal } from '../StudioModal';

interface Props {
  controller: StudioController;
  track: TrackClip;
  onClose: () => void;
}

export function ClipEditorModal({ controller, track, onClose }: Props) {
  return (
    <StudioModal
      title={`클립 편집 · ${track.title}`}
      subtitle="원본 파일은 수정하지 않습니다. 트림 · 페이드 · 크로스페이드는 프로젝트에만 저장됩니다."
      size="md"
      testId="clip-editor-modal"
      onClose={onClose}
      footer={
        <button className="btn primary" onClick={onClose}>
          완료
        </button>
      }
    >
      <div className="clip-editor" style={{ borderTop: 'none', background: 'transparent', padding: 0 }}>
        {track.missing && (
          <div className="tiny-note" style={{ color: 'var(--warn)' }}>
            오디오 파일이 아직 연결되지 않았습니다. Media 패널에서 같은 파일명으로 다시 연결하세요.
          </div>
        )}
        <div className="field">
          <span>Trim 시작</span>
          <input
            type="range"
            min={0}
            max={Math.max(0.2, track.duration - 0.2)}
            step={0.1}
            value={track.trimStart}
            onChange={(event) => controller.updateTrack(track.id, { trimStart: Number(event.target.value) })}
          />
          <input
            type="number"
            step={0.1}
            min={0}
            value={Number(track.trimStart.toFixed(1))}
            onChange={(event) => controller.updateTrack(track.id, { trimStart: Number(event.target.value) })}
          />
        </div>
        <div className="field">
          <span>Trim 끝</span>
          <input
            type="range"
            min={0.2}
            max={track.duration}
            step={0.1}
            value={track.trimEnd}
            onChange={(event) => controller.updateTrack(track.id, { trimEnd: Number(event.target.value) })}
          />
          <input
            type="number"
            step={0.1}
            min={0.2}
            value={Number(track.trimEnd.toFixed(1))}
            onChange={(event) => controller.updateTrack(track.id, { trimEnd: Number(event.target.value) })}
          />
        </div>
        <div className="field">
          <span>볼륨</span>
          <input
            type="range"
            min={0}
            max={2}
            step={0.01}
            value={track.volume}
            onChange={(event) => controller.updateTrack(track.id, { volume: Number(event.target.value) })}
          />
          <input
            type="number"
            step={0.05}
            min={0}
            max={2}
            value={Number(track.volume.toFixed(2))}
            onChange={(event) => controller.updateTrack(track.id, { volume: Number(event.target.value) })}
          />
        </div>
        <div className="field-grid">
          <label className="mini-field">
            Fade in (s)
            <input
              type="number"
              step={0.1}
              min={0}
              value={Number(track.fadeIn.toFixed(1))}
              onChange={(event) => controller.updateTrack(track.id, { fadeIn: Number(event.target.value) })}
            />
          </label>
          <label className="mini-field">
            Fade out (s)
            <input
              type="number"
              step={0.1}
              min={0}
              value={Number(track.fadeOut.toFixed(1))}
              onChange={(event) => controller.updateTrack(track.id, { fadeOut: Number(event.target.value) })}
            />
          </label>
          <label className="mini-field">
            Crossfade in (s)
            <input
              type="number"
              step={0.1}
              min={0}
              value={Number(track.crossfade.toFixed(1))}
              onChange={(event) => controller.updateTrack(track.id, { crossfade: Number(event.target.value) })}
            />
          </label>
          <label className="mini-field">
            재생 길이
            <input value={formatTime(Math.max(0, track.trimEnd - track.trimStart))} readOnly />
          </label>
        </div>
        <div className="switch" style={{ marginTop: 6 }}>
          <span>가사 (LRC)</span>
          <span className={`badge ${track.lyrics ? 'codec' : ''}`}>{track.lyrics ? '연결됨' : '없음'}</span>
        </div>
      </div>
    </StudioModal>
  );
}
