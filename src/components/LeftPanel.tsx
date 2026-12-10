import { useRef, useState } from 'react';
import type { StudioController } from '../app/controller';
import { formatTime } from '../core/audio/timeline';
import type { StudioState } from '../core/project/store';
import { SampleProjectButton } from './QuickStart';
import { Icons } from './Icons';
import { LayerList } from './Inspector';

interface Props {
  controller: StudioController;
  state: StudioState;
  onOpenSamples?: () => void;
  onOpenTemplates?: () => void;
  onLibrary?: () => void;
  includeLayers?: boolean;
  onEditClip?: (trackId: string) => void;
}

type Tab = 'media' | 'playlist' | 'layers';

export function LeftPanel({ controller, state, onOpenSamples, onOpenTemplates, onEditClip, onLibrary, includeLayers }: Props) {
  const [tab, setTab] = useState<Tab>('media');
  const [dragOver, setDragOver] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const audioInput = useRef<HTMLInputElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const videoInput = useRef<HTMLInputElement>(null);
  const snapshotInput = useRef<HTMLInputElement>(null);
  const relinkInput = useRef<HTMLInputElement>(null);

  const timeline = controller.timeline();
  const missing = state.project.tracks.filter((track) => track.missing).length;
  const audioSeconds = timeline.total;

  const handleFiles = async (files: FileList | null) => {
    if (!files || !files.length) return;
    const list = Array.from(files);
    const videos = list.filter((file) => file.type.startsWith('video/'));
    const images = list.filter((file) => file.type.startsWith('image/'));
    const audio = list.filter((file) => !file.type.startsWith('image/') && !file.type.startsWith('video/'));
    if (videos.length) await controller.addBackgroundVideo(videos[0]);
    if (images.length) await controller.addBackgroundImage(images[0]);
    if (audio.length) {
      const hasMissing = state.project.tracks.some((track) => track.missing);
      const report = hasMissing ? await controller.relinkFiles(audio) : { added: [] as string[] };
      if (report.added.length) return;
      await controller.importFiles(audio);
    }
  };

  const reorder = (fromId: string, to: number) => {
    controller.moveTrack(fromId, to);
  };

  return (
    <section className="panel" aria-label="미디어 · 플레이리스트">
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'media'} className={`tab ${tab === 'media' ? 'active' : ''}`} onClick={() => setTab('media')}>
          Media
        </button>
        <button role="tab" aria-selected={tab === 'playlist'} className={`tab ${tab === 'playlist' ? 'active' : ''}`} onClick={() => setTab('playlist')}>
          Playlist ({state.project.tracks.length})
        </button>
        {includeLayers && <button role="tab" aria-selected={tab === 'layers'} className={`tab ${tab === 'layers' ? 'active' : ''}`}
          onClick={() => setTab('layers')}>Layers</button>}
      </div>

      {tab === 'layers' && <LayerList controller={controller} state={state} />}
      {tab === 'media' && (
        <div className="left-body" style={{ flex: 1, minHeight: 0 }}>
          <div
            className={`drop-zone compact-drop ${dragOver ? 'over' : ''}`}
            onDragOver={(event) => {
              event.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragOver(false);
              void handleFiles(event.dataTransfer.files);
            }}
            data-testid="media-drop"
          >
            <strong>음원 · 배경 드래그 앤 드롭</strong>
            <div className="drop-actions">
              <button className="btn ghost tiny" onClick={() => audioInput.current?.click()}>
                <Icons.music size={12} /> 음원
              </button>
              <button className="btn ghost tiny" onClick={() => imageInput.current?.click()}>
                <Icons.image size={12} /> 배경
              </button>
              <button className="btn ghost tiny" onClick={() => videoInput.current?.click()} title="배경 영상 (Video 레이어)">
                <Icons.film size={12} /> 영상
              </button>
              <button className={`btn ${onLibrary ? 'accent' : 'ghost'} tiny`} onClick={onLibrary ?? (() => snapshotInput.current?.click())}>
                <Icons.layers size={13} /> {onLibrary ? 'SONA Library' : 'SONA JSON'}
              </button>
            </div>
            {missing > 0 && (
              <div className="drop-actions">
                <button className="btn accent tiny" onClick={() => relinkInput.current?.click()}>
                  <Icons.folder size={12} /> 오디오 다시 연결 ({missing})
                </button>
              </div>
            )}
          </div>

          <input
            ref={audioInput}
            className="sr-only"
            data-testid="import-input"
            type="file"
            accept="audio/*,.lrc,.mp3,.wav,.flac,.aac,.m4a,.ogg,.opus,.wma,.aiff"
            multiple
            onChange={(event) => {
              void handleFiles(event.target.files);
              event.target.value = '';
            }}
          />
          <input
            ref={relinkInput}
            className="sr-only"
            data-testid="relink-input"
            type="file"
            accept="audio/*"
            multiple
            onChange={(event) => {
              void controller.relinkFiles(Array.from(event.target.files ?? []));
              event.target.value = '';
            }}
          />
          <input
            ref={imageInput}
            className="sr-only"
            data-testid="image-input"
            type="file"
            accept="image/*"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void controller.addBackgroundImage(file);
              event.target.value = '';
            }}
          />
          <input
            ref={videoInput}
            className="sr-only"
            data-testid="video-input"
            type="file"
            accept="video/*"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void controller.addBackgroundVideo(file);
              event.target.value = '';
            }}
          />
          <input
            ref={snapshotInput}
            className="sr-only"
            data-testid="snapshot-input"
            type="file"
            accept="application/json,.json"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void file.text().then((text) => controller.importSnapshotJson(text));
              event.target.value = '';
            }}
          />

          <div className="panel-head" style={{ paddingTop: 4 }}>
            <span className="panel-title">Library</span>
            <span className="pill">{state.project.tracks.length}곡</span>
            {onOpenSamples && (
              <button
                className="btn tiny ghost"
                onClick={onOpenSamples}
                title="샘플 오디오 · 샘플 배경 · 배경 영상 모달 열기"
                data-testid="open-samples-panel"
              >
                <Icons.sparkle size={11} /> 샘플
              </button>
            )}
          </div>

          <div className="panel-body">
            <div className="library-body">
              {state.project.tracks.length === 0 && (
                <div style={{ padding: '4px 10px 8px', display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <SampleProjectButton controller={controller} state={state} className="in-panel" />
                  {onOpenSamples && (
                    <button className="btn ghost tiny" style={{ justifyContent: 'center' }} onClick={onOpenSamples}>
                      <Icons.music size={12} /> 샘플 오디오 · 배경 갤러리 열기…
                    </button>
                  )}
                </div>
              )}
              <div className="media-list">
                {state.project.tracks.length === 0 && (
                  <div className="empty-note">
                    음원을 끌어다 놓거나 샘플 갤러리에서 바로 테스트할 수 있습니다.
                  </div>
                )}
                {state.project.tracks.map((track) => {
                  const artwork = controller.artworkUrlFor(track.id);
                  return (
                    <button
                      key={track.id}
                      className={`media-row ${state.selectedTrack === track.id ? 'selected' : ''}`}
                      onClick={() => {
                        controller.selectTrack(track.id);
                        setTab('playlist');
                      }}
                      title={`${track.title} — ${track.artist || 'Unknown artist'}`}
                    >
                      <span className="thumb">
                        {artwork ? <img src={artwork} alt="" /> : <span>{controller.hasMedia(track.id) ? '♪' : '?'}</span>}
                      </span>
                      <span className="row-main">
                        <span className="row-title">{track.title}</span>
                        <span className="row-sub">
                          {track.artist || 'Unknown artist'} · {formatTime(track.duration)}
                        </span>
                      </span>
                      <span style={{ display: 'grid', gap: 3, justifyItems: 'end' }}>
                        <span className="badge codec">{(track.codec ?? 'audio').toUpperCase()}</span>
                        {track.missing && <span className="badge warn">재연결</span>}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="left-footer">
            <span>
              총 <b>{formatTime(audioSeconds)}</b>
            </span>
            <span>
              마커 <b>{timeline.markers.length}</b>
            </span>
            {onOpenTemplates && (
              <button className="btn tiny ghost" style={{ marginLeft: 'auto' }} onClick={onOpenTemplates}>
                템플릿…
              </button>
            )}
          </div>
        </div>
      )}

      {tab === 'playlist' && (
        <div className="left-body" style={{ flex: 1, minHeight: 0 }}>
          <div className="panel-head">
            <span className="panel-title">Playlist</span>
            <span className="pill">{formatTime(timeline.total)}</span>
            <button className="btn tiny" onClick={() => setTab('media')}>
              <Icons.plus size={12} /> 추가
            </button>
          </div>
          <div className="panel-body">
            <div className="clip-list">
              {state.project.tracks.length === 0 && <div className="empty-note">Media 탭에서 음원을 가져오세요.</div>}
              {state.project.tracks.map((track, index) => (
                <div
                  key={track.id}
                  className={`clip-row ${state.selectedTrack === track.id ? 'selected' : ''} ${dropIndex === index ? 'drag-over' : ''}`}
                  draggable
                  onDragStart={() => setDragId(track.id)}
                  onDragOver={(event) => {
                    event.preventDefault();
                    setDropIndex(index);
                  }}
                  onDragLeave={() => setDropIndex((current) => (current === index ? null : current))}
                  onDrop={(event) => {
                    event.preventDefault();
                    if (dragId) reorder(dragId, index);
                    setDragId(null);
                    setDropIndex(null);
                  }}
                  onClick={() => controller.selectTrack(track.id)}
                  onDoubleClick={() => onEditClip?.(track.id)}
                  data-testid={`clip-row-${index}`}
                >
                  <span className="drag-handle" title="끌어서 순서 변경">⠿</span>
                  <span className="row-main">
                    <span className="row-title">{track.title}</span>
                    <span className="row-sub">
                      {formatTime(track.trimStart)} – {formatTime(track.trimEnd)} · xfade {track.crossfade.toFixed(1)}s
                    </span>
                  </span>
                  <span style={{ display: 'flex', gap: 2, alignItems: 'center' }}>
                    <span className="clip-index">{String(index + 1).padStart(2, '0')}</span>
                    {onEditClip && (
                      <button
                        className="btn tiny ghost"
                        title="트림 · 볼륨 · 페이드 편집"
                        onClick={(event) => {
                          event.stopPropagation();
                          controller.selectTrack(track.id);
                          onEditClip(track.id);
                        }}
                      >
                        편집
                      </button>
                    )}
                    <button
                      className="btn icon tiny"
                      title="플레이리스트에서 제거"
                      onClick={(event) => {
                        event.stopPropagation();
                        controller.removeTrack(track.id);
                      }}
                    >
                      <Icons.close size={12} />
                    </button>
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
