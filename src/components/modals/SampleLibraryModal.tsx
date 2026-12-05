import { useState } from 'react';
import type { StudioController } from '../../app/controller';
import type { StudioState } from '../../core/project/store';
import { SAMPLE_AUDIO, SAMPLE_BACKGROUNDS, SAMPLE_VIDEOS, sampleUrl } from '../../core/samples';
import { SampleProjectButton } from '../QuickStart';
import { StudioModal } from '../StudioModal';
import { Icons } from '../Icons';

interface Props {
  controller: StudioController;
  state: StudioState;
  onClose: () => void;
}

type Tab = 'audio' | 'background' | 'video';

export function SampleLibraryModal({ controller, state, onClose }: Props) {
  const [tab, setTab] = useState<Tab>('audio');
  const [loadingSample, setLoadingSample] = useState<string | null>(null);

  const backgroundInUse = (() => {
    const layer = state.project.layers.find((item) => item.type === 'background-image');
    const url = layer && layer.type === 'background-image' ? layer.data.imageUrl : null;
    if (!url) return null;
    return SAMPLE_BACKGROUNDS.find((picture) => url.endsWith(picture.file))?.id ?? null;
  })();

  const videoInUse = (() => {
    const layer = state.project.layers.find((item) => item.type === 'background-video');
    const url = layer && layer.type === 'background-video' ? layer.data.videoUrl : null;
    if (!url) return null;
    return SAMPLE_VIDEOS.find((clip) => url.endsWith(clip.file))?.id ?? null;
  })();

  const addSampleAudio = async (id: string) => {
    const sample = SAMPLE_AUDIO.find((track) => track.id === id);
    if (!sample || loadingSample) return;
    setLoadingSample(id);
    try {
      await controller.importSampleAudio(sample);
    } finally {
      setLoadingSample(null);
    }
  };

  const pickBackground = async (id: string) => {
    const sample = SAMPLE_BACKGROUNDS.find((picture) => picture.id === id);
    if (!sample) return;
    await controller.applySampleBackground(sample);
  };

  // FIX-06 — the MP4 is fetched only now; the grid above only ever loaded a
  // poster still, so opening the library costs no video download.
  const pickVideo = async (id: string) => {
    const sample = SAMPLE_VIDEOS.find((clip) => clip.id === id);
    if (!sample) return;
    setLoadingSample(`video-${id}`);
    try {
      await controller.applySampleVideo(sample);
    } finally {
      setLoadingSample(null);
    }
  };

  return (
    <StudioModal
      title="Sample Library"
      subtitle="음원 없이도 바로 테스트할 수 있는 샘플 오디오 · 배경 이미지 · 움직이는 배경 영상을 선택합니다."
      size="lg"
      testId="sample-library-modal"
      tabs={[
        { id: 'audio', label: '샘플 오디오', badge: SAMPLE_AUDIO.length },
        { id: 'background', label: '샘플 배경', badge: SAMPLE_BACKGROUNDS.length },
        { id: 'video', label: '배경 영상', badge: SAMPLE_VIDEOS.length },
      ]}
      activeTab={tab}
      onTabChange={(id) => setTab(id as Tab)}
      onClose={onClose}
      footer={
        <div className="field-row" style={{ width: '100%', justifyContent: 'space-between' }}>
          <SampleProjectButton controller={controller} state={state} variant="compact" />
          <button className="btn ghost" onClick={onClose}>
            닫기
          </button>
        </div>
      }
    >
      {tab === 'audio' && (
        <div className="sample-audio-list">
          {SAMPLE_AUDIO.map((sample) => (
            <button
              key={sample.id}
              className="sample-audio-row"
              onClick={() => void addSampleAudio(sample.id)}
              disabled={Boolean(loadingSample)}
              title={`${sample.note} (클릭하면 프로젝트에 추가됩니다)`}
              data-testid={`sample-audio-${sample.id}`}
              data-loading={loadingSample === sample.id ? 'true' : undefined}
            >
              <span
                className="sample-audio-art"
                style={{ background: `linear-gradient(140deg, ${sample.accent[0]}, ${sample.accent[1]})` }}
                aria-hidden="true"
              >
                {loadingSample === sample.id ? <span className="spinner" /> : <Icons.play size={12} />}
              </span>
              <span className="row-main">
                <span className="row-title">{sample.name}</span>
                <span className="row-sub">{sample.fft}</span>
              </span>
              <span className="sample-audio-meta">
                {sample.bpm} BPM
                <br />
                {Math.floor(sample.duration / 60)}:{String(sample.duration % 60).padStart(2, '0')}
              </span>
            </button>
          ))}
        </div>
      )}

      {tab === 'video' && (
        <div className="sample-video-wrap">
          <p className="sample-video-note">
            1920×1080 · 30fps · 12초 무한 반복(H.264). 고르면 배경 영상 레이어에 <b>고정 · 채우기 · 가운데 · 반복 · 음소거</b>로
            바로 적용되고, 미리보기와 MP4 내보내기에 같은 영상이 들어갑니다.
          </p>
          <div className="modal-bg-grid sample-video-grid">
            {SAMPLE_VIDEOS.map((sample) => (
              <button
                key={sample.id}
                className={`sample-bg sample-video ${videoInUse === sample.id ? 'active' : ''}`}
                onClick={() => void pickVideo(sample.id)}
                title={`${sample.name} — ${sample.note}`}
                aria-pressed={videoInUse === sample.id}
                disabled={Boolean(loadingSample) && loadingSample !== `video-${sample.id}`}
                data-testid={`sample-video-${sample.id}`}
              >
                <img src={sampleUrl(sample.thumb)} alt="" loading="lazy" decoding="async" />
                <span className="sample-video-play" aria-hidden="true">
                  {loadingSample === `video-${sample.id}` ? <span className="spinner" /> : <Icons.play size={14} />}
                </span>
                <span className="sample-bg-name">{sample.name}</span>
                <span className="sample-video-badge">MOVING · {sample.duration}s</span>
                {videoInUse === sample.id && (
                  <span className="sample-bg-check">
                    <Icons.check size={11} />
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {tab === 'background' && (
        <div className="modal-bg-grid">
          {SAMPLE_BACKGROUNDS.map((sample) => (
            <button
              key={sample.id}
              className={`sample-bg ${backgroundInUse === sample.id ? 'active' : ''}`}
              onClick={() => void pickBackground(sample.id)}
              title={`${sample.name} — ${sample.note}`}
              aria-pressed={backgroundInUse === sample.id}
              data-testid={`sample-bg-${sample.id}`}
            >
              <img src={sampleUrl(sample.thumb)} alt="" loading="lazy" decoding="async" />
              <span className="sample-bg-name">{sample.name}</span>
              {backgroundInUse === sample.id && (
                <span className="sample-bg-check">
                  <Icons.check size={11} />
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </StudioModal>
  );
}
