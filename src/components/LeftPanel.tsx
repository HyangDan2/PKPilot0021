import { useRef, useState } from 'react';
import type { StudioController } from '../app/controller';
import { formatTime } from '../core/audio/timeline';
import { compOf } from '../core/scene/defaults';
import { SCENE_PRESETS } from '../core/scene/presets';
import type { StudioState } from '../core/project/store';
import { Icons } from './Icons';

interface Props {
  controller: StudioController;
  state: StudioState;
}

type Tab = 'media' | 'playlist' | 'template';

export function LeftPanel({ controller, state }: Props) {
  const [tab, setTab] = useState<Tab>('media');
  const [dragOver, setDragOver] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const audioInput = useRef<HTMLInputElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const snapshotInput = useRef<HTMLInputElement>(null);
  const relinkInput = useRef<HTMLInputElement>(null);

  const timeline = controller.timeline();
  const missing = state.project.tracks.filter((track) => track.missing).length;
  const selectedTrack = state.project.tracks.find((track) => track.id === state.selectedTrack) ?? null;
  const audioSeconds = timeline.total;

  const handleFiles = async (files: FileList | null) => {
    if (!files || !files.length) return;
    const list = Array.from(files);
    const images = list.filter((file) => file.type.startsWith('image/'));
    const audio = list.filter((file) => !file.type.startsWith('image/'));
    if (images.length) await controller.addBackgroundImage(images[0]);
    if (audio.length) {
      const hasMissing = state.project.tracks.some((track) => track.missing);
      const report = hasMissing ? await controller.relinkFiles(audio) : { added: [] as string[] };
      if (report.added.length) return;
      await controller.importFiles(audio);
    }
  };

  const applyPreset = (presetId: string) => {
    const preset = SCENE_PRESETS.find((item) => item.id === presetId);
    if (!preset) return;
    controller.store.commit((current) => ({
      ...current,
      layers: preset.apply(current.layers, compOf(current.aspect), current.aspect),
    }));
  };

  const reorder = (fromId: string, to: number) => {
    controller.moveTrack(fromId, to);
  };

  return (
    <section className="panel" aria-label="미디어 · 플레이리스트 · 템플릿">
      <div className="tabs" role="tablist">
        <button role="tab" className={`tab ${tab === 'media' ? 'active' : ''}`} onClick={() => setTab('media')}>
          Media
        </button>
        <button role="tab" className={`tab ${tab === 'playlist' ? 'active' : ''}`} onClick={() => setTab('playlist')}>
          Playlist
        </button>
        <button role="tab" className={`tab ${tab === 'template' ? 'active' : ''}`} onClick={() => setTab('template')}>
          Template
        </button>
      </div>

      {tab === 'media' && (
        <div className="left-body" style={{ flex: 1, minHeight: 0 }}>
          <div
            className={`drop-zone ${dragOver ? 'over' : ''}`}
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
            <strong>음원을 끌어다 놓으세요</strong>
            <div className="hint">MP3 · WAV · FLAC · AAC · M4A<br />가사(.lrc)와 배경 이미지도 함께</div>
            <div className="drop-actions">
              <button className="btn ghost tiny" onClick={() => audioInput.current?.click()}>
                <Icons.music size={12} /> 음원
              </button>
              <button className="btn ghost tiny" onClick={() => imageInput.current?.click()}>
                <Icons.image size={12} /> 배경
              </button>
              <button className="btn ghost tiny" onClick={() => snapshotInput.current?.click()} title="SONA LibrarySnapshot JSON">
                <Icons.layers size={12} /> SONA 스냅샷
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
          </div>

          <div className="panel-body">
            <div className="media-list">
              {state.project.tracks.length === 0 && (
                <div className="empty-note">
                  아직 음원이 없습니다.
                  <br />
                  SONA에서 쓰던 음원을 그대로 가져오면 태그·가사·앨범 아트를 다시 읽습니다.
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
                        {track.artist || 'Unknown artist'} · {formatTime(track.duration)} ·{' '}
                        {track.sampleRate ? `${Math.round(track.sampleRate / 100) / 10}kHz` : track.container}
                      </span>
                    </span>
                    <span style={{ display: 'grid', gap: 3, justifyItems: 'end' }}>
                      <span className="badge codec">{track.codec.toUpperCase()}</span>
                      {track.missing && <span className="badge warn">재연결</span>}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="left-footer">
            <span>
              총 <b>{formatTime(audioSeconds)}</b>
            </span>
            <span>
              마커 <b>{timeline.markers.length}</b>
            </span>
            <span>
              해상도 <b>{compOf(state.project.aspect).width}×{compOf(state.project.aspect).height}</b>
            </span>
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
          <div className="panel-body" style={{ display: 'flex', flexDirection: 'column' }}>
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

            {selectedTrack && (
              <div className="clip-editor">
                <h4>Clip · {selectedTrack.title}</h4>
                {selectedTrack.missing && (
                  <div className="tiny-note" style={{ color: 'var(--warn)' }}>
                    오디오 파일이 아직 연결되지 않았습니다. Media 탭에서 같은 파일명으로 다시 연결하세요.
                  </div>
                )}
                <div className="field">
                  <span>Trim 시작</span>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(0.2, selectedTrack.duration - 0.2)}
                    step={0.1}
                    value={selectedTrack.trimStart}
                    onChange={(event) => controller.updateTrack(selectedTrack.id, { trimStart: Number(event.target.value) })}
                  />
                  <input
                    type="number"
                    step={0.1}
                    min={0}
                    value={Number(selectedTrack.trimStart.toFixed(1))}
                    onChange={(event) => controller.updateTrack(selectedTrack.id, { trimStart: Number(event.target.value) })}
                  />
                </div>
                <div className="field">
                  <span>Trim 끝</span>
                  <input
                    type="range"
                    min={0.2}
                    max={selectedTrack.duration}
                    step={0.1}
                    value={selectedTrack.trimEnd}
                    onChange={(event) => controller.updateTrack(selectedTrack.id, { trimEnd: Number(event.target.value) })}
                  />
                  <input
                    type="number"
                    step={0.1}
                    min={0.2}
                    value={Number(selectedTrack.trimEnd.toFixed(1))}
                    onChange={(event) => controller.updateTrack(selectedTrack.id, { trimEnd: Number(event.target.value) })}
                  />
                </div>
                <div className="field">
                  <span>볼륨</span>
                  <input
                    type="range"
                    min={0}
                    max={2}
                    step={0.01}
                    value={selectedTrack.volume}
                    onChange={(event) => controller.updateTrack(selectedTrack.id, { volume: Number(event.target.value) })}
                  />
                  <input
                    type="number"
                    step={0.05}
                    min={0}
                    max={2}
                    value={Number(selectedTrack.volume.toFixed(2))}
                    onChange={(event) => controller.updateTrack(selectedTrack.id, { volume: Number(event.target.value) })}
                  />
                </div>
                <div className="field-grid">
                  <label className="mini-field">
                    Fade in (s)
                    <input
                      type="number"
                      step={0.1}
                      min={0}
                      value={Number(selectedTrack.fadeIn.toFixed(1))}
                      onChange={(event) => controller.updateTrack(selectedTrack.id, { fadeIn: Number(event.target.value) })}
                    />
                  </label>
                  <label className="mini-field">
                    Fade out (s)
                    <input
                      type="number"
                      step={0.1}
                      min={0}
                      value={Number(selectedTrack.fadeOut.toFixed(1))}
                      onChange={(event) => controller.updateTrack(selectedTrack.id, { fadeOut: Number(event.target.value) })}
                    />
                  </label>
                  <label className="mini-field">
                    Crossfade in (s)
                    <input
                      type="number"
                      step={0.1}
                      min={0}
                      value={Number(selectedTrack.crossfade.toFixed(1))}
                      onChange={(event) => controller.updateTrack(selectedTrack.id, { crossfade: Number(event.target.value) })}
                    />
                  </label>
                  <label className="mini-field">
                    길이
                    <input value={formatTime(Math.max(0, selectedTrack.trimEnd - selectedTrack.trimStart))} readOnly />
                  </label>
                </div>
                <div className="switch">
                  <span>가사 (LRC)</span>
                  <span className={`badge ${selectedTrack.lyrics ? 'codec' : ''}`}>{selectedTrack.lyrics ? '연결됨' : '없음'}</span>
                </div>
                {selectedTrack.lyrics && (
                  <textarea
                    className="sr-only"
                    readOnly
                    value={selectedTrack.lyrics}
                    aria-label="LRC 원문"
                  />
                )}
                <div className="tiny-note">원본 파일은 수정하지 않습니다. 트림·페이드·크로스페이드는 프로젝트에만 저장됩니다.</div>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'template' && (
        <div className="left-body" style={{ flex: 1, minHeight: 0 }}>
          <div className="panel-head">
            <span className="panel-title">Layout Presets</span>
            <span className="pill phase">WO-09 · B</span>
          </div>
          <div className="panel-body">
            <div className="preset-grid">
              {SCENE_PRESETS.map((preset) => (
                <button key={preset.id} className="preset" onClick={() => applyPreset(preset.id)} data-testid={`preset-${preset.id}`}>
                  <span
                    className="preset-swatch"
                    style={{ background: `linear-gradient(140deg, ${preset.swatch[0]}, ${preset.swatch[1]})` }}
                  >
                    <span style={{ left: 6, top: 6, width: 18, height: 18, background: 'rgba(255,255,255,0.85)' }} />
                    <span style={{ left: 6, bottom: 6, width: 40, height: 3, background: 'rgba(255,255,255,0.6)' }} />
                  </span>
                  <span>
                    <b>{preset.name}</b>
                    <small>{preset.note}</small>
                  </span>
                </button>
              ))}
            </div>
            <div className="empty-note" style={{ textAlign: 'left', paddingTop: 0 }}>
              8종 템플릿(NÓTT · REGN · DRAUMR · AURORA · NEON · KYRR · MÓÐA · STJARNA)과 JSON Import/Export는 Phase B에서
              추가됩니다. 지금은 배치 프리셋으로 레이어 위치만 잡습니다.
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
