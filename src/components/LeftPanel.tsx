import { useEffect, useRef, useState } from 'react';
import type { StudioController } from '../app/controller';
import { formatTime } from '../core/audio/timeline';
import type { StudioState } from '../core/project/store';
import { SampleProjectButton } from './QuickStart';
import { Icons } from './Icons';
import { LayerList } from './Inspector';
import { ContextToolbar, type PanelControls } from './ContextToolbar';

interface Props {
  controller: StudioController;
  state: StudioState;
  onOpenSamples?: () => void;
  onOpenTemplates?: () => void;
  onLibrary?: () => void;
  includeLayers?: boolean;
  panelControls?: PanelControls;
  onEditClip?: (trackId: string) => void;
}

type Tab = 'media' | 'playlist' | 'layers';

export function LeftPanel({ controller, state, onOpenSamples, onOpenTemplates, onEditClip, onLibrary, includeLayers, panelControls }: Props) {
  const [tab, setTab] = useState<Tab>('media');
  const [dragOver, setDragOver] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const audioInput = useRef<HTMLInputElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const videoInput = useRef<HTMLInputElement>(null);
  const snapshotInput = useRef<HTMLInputElement>(null);
  const relinkInput = useRef<HTMLInputElement>(null);

  const moreAnchor = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    if (!more) return;
    const onPointer = (event: PointerEvent) => {
      if (!moreAnchor.current?.contains(event.target as Node)) setMore(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setMore(false);
      moreAnchor.current?.querySelector('button')?.focus();
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [more]);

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

  const imports = [
    { name: '음원 추가', Icon: Icons.musicPlus, open: () => audioInput.current?.click() },
    { name: '배경 이미지 추가', Icon: Icons.imagePlus, open: () => imageInput.current?.click() },
    { name: '배경 영상 추가', Icon: Icons.film, open: () => videoInput.current?.click() },
  ];
  const libraryName = onLibrary ? 'SONA Library' : 'SONA JSON 가져오기';
  const openLibrary = onLibrary ?? (() => snapshotInput.current?.click());
  const actions = <>
    {imports.map(({ name, Icon, open }, index) => <button key={name} type="button"
      className="context-icon media-import-direct" data-import={index} title={name} aria-label={name} onClick={open}><Icon size={19} /></button>)}
    <button className="context-icon media-library" type="button" aria-label={libraryName} title={libraryName}
      onClick={openLibrary}><Icons.library size={19} /></button>
    <div className="media-more" ref={moreAnchor}>
      <button className="context-icon" type="button" aria-label="미디어 가져오기 더 보기" title="미디어 가져오기 더 보기"
        aria-expanded={more} onClick={() => setMore((value) => !value)}><Icons.ellipsis size={19} /></button>
      {more && <div className="media-more-list" role="group" aria-label="미디어 가져오기">
        <button className="menu-item media-library-overflow" type="button" onClick={() => { setMore(false); openLibrary(); }}>
          <Icons.library size={18} />{libraryName}
        </button>
        {imports.map(({ name, Icon, open }, index) => <button type="button" key={name} data-import={index}
          className="menu-item media-import-overflow" onClick={() => { setMore(false); open(); }}><Icon size={18} />{name}</button>)}
        {missing > 0 && <button className="menu-item" type="button" onClick={() => { setMore(false); relinkInput.current?.click(); }}>
          <Icons.folder size={18} /> 오디오 다시 연결 ({missing})
        </button>}
        {onOpenSamples && <button className="menu-item" type="button" data-testid="open-samples-panel"
          onClick={() => { setMore(false); onOpenSamples(); }}><Icons.sparkle size={18} /> 샘플</button>}
        {!onOpenSamples && missing === 0 && <button className="menu-item" type="button"
          onClick={() => { setMore(false); snapshotInput.current?.click(); }}><Icons.folder size={18} /> SONA JSON 가져오기</button>}
      </div>}
    </div>
  </>;

  return (
    <section className="panel media-panel" data-mobile={Boolean(panelControls)} data-layers={Boolean(includeLayers)} aria-label="미디어 · 플레이리스트">
      <ContextToolbar panel={panelControls} actions={actions}><div className="context-tabs" role="tablist" aria-label="미디어">
        <button role="tab" aria-selected={tab === 'media'} className="tab" onClick={() => setTab('media')}>
          Media
        </button>
        <button role="tab" aria-selected={tab === 'playlist'} className="tab" onClick={() => setTab('playlist')}>
          Playlist
        </button>
        {includeLayers && <button role="tab" aria-selected={tab === 'layers'} className="tab"
          onClick={() => setTab('layers')}>Layers</button>}
      </div></ContextToolbar>
      <input
        ref={audioInput}
        hidden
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
        hidden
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
        hidden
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
        hidden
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
        hidden
        data-testid="snapshot-input"
        type="file"
        accept="application/json,.json"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void file.text().then((text) => controller.importSnapshotJson(text));
          event.target.value = '';
        }}
      />

      {tab === 'layers' && <LayerList controller={controller} state={state} />}
      {tab === 'media' && (
        <div className="left-body" style={{ flex: 1, minHeight: 0 }}>
          {!panelControls && <div
            className={`drop-zone compact-drop ${dragOver ? 'over' : ''}`}
            onDragOver={(event) => { event.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragOver(false);
              void handleFiles(event.dataTransfer.files);
            }}
            data-testid="media-drop"
          >음원 · 배경 드래그 앤 드롭</div>}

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
                    {onLibrary ? 'SONA Library에서 곡을 가져오세요.' : '음원을 추가하거나 샘플을 열어 보세요.'}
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
