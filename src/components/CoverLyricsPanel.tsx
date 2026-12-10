import { useEffect, useRef, useState } from 'react';
import { useEngineTime } from '../hooks/useStudio';
import { formatTimecode } from '../core/audio/timeline';
import { ContextToolbar, type PanelControls } from './ContextToolbar';
import type { StudioController } from '../app/controller';
import type { StudioState } from '../core/project/store';
import { readCoverLyrics } from '../core/cover/apply';
import { LYRICS_PRESENTATIONS, type LyricsPresentationId } from '../core/cover/lyrics';
import type { LyricsData } from '../core/scene/types';
import { ColorField, Slider } from './controls';

/**
 * The four lyric presentations, as a row of chips. Shared by the Cover tab and
 * the Lyrics layer's own controls, so a person picks the same four layouts
 * wherever they think about lyrics.
 */
export function LyricsPresentationChips({
  value,
  onPick,
  testPrefix = 'lyrics-presentation',
  thumbnails = false,
}: {
  value: LyricsPresentationId;
  onPick: (id: LyricsPresentationId) => void;
  testPrefix?: string;
  thumbnails?: boolean;
}) {
  return (
    <div className={thumbnails ? 'lyrics-styles' : 'cover-chips'} role="radiogroup" aria-label="가사 레이아웃">
      {LYRICS_PRESENTATIONS.map((entry) => (
        <button
          key={entry.id}
          type="button"
          role="radio"
          aria-checked={value === entry.id}
          className={`cover-chip ${value === entry.id ? 'active' : ''}`}
          title={entry.note}
          data-testid={`${testPrefix}-${entry.id}`}
          onClick={() => onPick(entry.id)}
        >
          {thumbnails && <span className="lyrics-style-frame" data-presentation={entry.id} aria-hidden="true">
            <i /><i /><i /><i /><i />
          </span>}
          {entry.label}
        </button>
      ))}
    </div>
  );
}

const lyricTabs = ['Lyrics', 'Style', 'Advanced'] as const;

export function CoverLyricsPanel({ controller, state, panelControls }: {
  controller: StudioController;
  state: StudioState;
  panelControls?: PanelControls;
}) {
  const [tab, setTab] = useState<typeof lyricTabs[number]>('Lyrics');
  const lyrics = readCoverLyrics(state.project);
  return <div className="lyrics-panel" data-testid="cover-lyrics-panel">
    <ContextToolbar panel={panelControls}>
      <div className="context-tabs" role="tablist" aria-label="가사 도구">
        {lyricTabs.map((name) => <button key={name} type="button" role="tab" className="tab"
          aria-selected={tab === name} onClick={() => setTab(name)}>{name}</button>)}
      </div>
    </ContextToolbar>
    {tab === 'Lyrics' ? <LyricsContent controller={controller} /> : <div className="section-body">
      {!lyrics.data ? <button className="btn accent" data-testid="cover-lyrics-add" onClick={() => controller.addLayer('lyrics')}>
        가사 레이어 추가
      </button> : tab === 'Style' ? <>
        <label className="switch">
          <span>가사 표시</span>
          <input type="checkbox" checked={lyrics.visible} data-testid="cover-lyrics-visible"
            onChange={(event) => controller.setLyricsVisible(event.target.checked)} />
        </label>
        <LyricsPresentationChips thumbnails value={lyrics.presentation} onPick={(id) => controller.applyLyricsPresentation(id)} />
      </> : <LyricsAdvanced controller={controller} lyrics={lyrics} data={lyrics.data} />}
    </div>}
  </div>;
}

function LyricsContent({ controller }: { controller: StudioController }) {
  const time = useEngineTime(controller, 15);
  const clip = controller.activeClipAt(time);
  const view = controller.lyricsViewAt(time);
  return <div className="lyrics-content">
    <div className="lyrics-track"><strong>{clip?.title ?? '현재 재생 중인 곡이 없습니다.'}</strong>
      {clip && <small>{view ? 'LRC 연결됨' : '연결된 LRC 없음'}</small>}
    </div>
    {clip && view && <TimedLyrics key={clip.id} controller={controller} clip={clip} view={view} />}
  </div>;
}

function TimedLyrics({ controller, clip, view }: {
  controller: StudioController;
  clip: NonNullable<ReturnType<StudioController['activeClipAt']>>;
  view: NonNullable<ReturnType<StudioController['lyricsViewAt']>>;
}) {
  const list = useRef<HTMLOListElement>(null);
  const activeLine = useRef<HTMLButtonElement>(null);
  const manual = useRef(false);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const autoScrollTop = useRef<number | null>(null);
  useEffect(() => {
    const panel = list.current?.closest('.phone-context-body, .inspector-body');
    if (!panel) return;
    const suspendFollow = () => {
      manual.current = true;
      clearTimeout(idleTimer.current);
      idleTimer.current = setTimeout(() => { manual.current = false; }, 2500);
    };
    const onScroll = () => {
      if (autoScrollTop.current !== panel.scrollTop) suspendFollow();
      autoScrollTop.current = null;
    };
    panel.addEventListener('wheel', suspendFollow, { passive: true });
    panel.addEventListener('touchmove', suspendFollow, { passive: true });
    panel.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      clearTimeout(idleTimer.current);
      panel.removeEventListener('wheel', suspendFollow);
      panel.removeEventListener('touchmove', suspendFollow);
      panel.removeEventListener('scroll', onScroll);
    };
  }, []);

  useEffect(() => {
    const line = activeLine.current;
    const panel = list.current?.closest('.phone-context-body, .inspector-body');
    if (manual.current || !line || !panel) return;
    const viewport = panel.getBoundingClientRect();
    const row = line.getBoundingClientRect();
    const toolbar = list.current?.closest('.lyrics-panel')?.querySelector('.context-toolbar');
    const top = Math.max(viewport.top, toolbar?.getBoundingClientRect().bottom ?? viewport.top);
    const center = (top + viewport.bottom) / 2;
    const target = row.top + row.height / 2;
    if (Math.abs(target - center) > row.height / 2) {
      panel.scrollTop += target - center;
      autoScrollTop.current = panel.scrollTop;
    }
  }, [view.active]);

  const next = controller.timeline().clips.find((track) => track.id !== clip.id && track.start >= clip.start);
  const audibleEnd = Math.min(clip.end, next?.start ?? clip.end);

  return <ol className="lyrics-lines" ref={list}>
    {view.lines.map((line, index) => {
      const timestamp = view.times[index];
      const current = index === view.active;
      const cue = clip.start + timestamp - clip.trimStart;
      const available = cue >= clip.start - 0.0005 && cue < audibleEnd;
      const position = current ? 'current' : index === view.active + 1 ? 'next'
        : index === view.active - 1 && view.active >= 0 ? 'previous' : undefined;
      return <li key={index}>
        <button className="lyrics-line" ref={current ? activeLine : undefined} type="button" disabled={!available}
          aria-current={current ? 'true' : undefined} data-position={position} data-time={timestamp}
          onClick={() => { manual.current = false; clearTimeout(idleTimer.current); controller.seek(cue); }}>
          <time>{formatTimecode(timestamp).slice(0, -1)}</time><span>{line}</span>
        </button>
      </li>;
    })}
  </ol>;
}

function LyricsAdvanced({ controller, lyrics, data }: {
  controller: StudioController;
  lyrics: ReturnType<typeof readCoverLyrics>;
  data: LyricsData;
}) {
  const set = (patch: Partial<LyricsData>) => controller.updateLyricsStyle(patch);
  return <div className="lyrics-advanced">
    <details><summary>Typography</summary><div className="section-body">
      <label className="switch">
        <span>제목 타이포그래피 따르기 (패밀리·굵기·자간·색)</span>
        <input
          type="checkbox"
          checked={lyrics.followCover}
          data-testid="cover-lyrics-follow"
          onChange={(event) => controller.setLyricsFollowCover(event.target.checked)}
        />
      </label>

      <div className="field-grid">
        <label className="mini-field">
          Font Weight
          <select value={data.weight} data-testid="cover-lyrics-weight" onChange={(event) => set({ weight: Number(event.target.value) })}>
            {[400, 500, 600, 700].map((weight) => (
              <option key={weight} value={weight}>
                {weight}
              </option>
            ))}
          </select>
        </label>
        <label className="mini-field">
          Alignment
          <select value={data.align} data-testid="cover-lyrics-align" onChange={(event) => set({ align: event.target.value as LyricsData['align'] })}>
            <option value="left">왼쪽</option>
            <option value="center">가운데</option>
            <option value="right">오른쪽</option>
          </select>
        </label>
      </div>

      <Slider label="Font Size" value={data.size} min={10} max={120} step={1} onChange={(value) => set({ size: value })} testId="cover-lyrics-size" />
      <Slider
        label="Letter Spacing"
        value={data.letterSpacing ?? 0}
        min={-4}
        max={12}
        step={0.1}
        onChange={(value) => set({ letterSpacing: value })}
        testId="cover-lyrics-letter-spacing"
      />
      <Slider
        label="Line Height"
        value={data.lineHeight}
        min={1.1}
        max={2.2}
        step={0.01}
        onChange={(value) => set({ lineHeight: value })}
        testId="cover-lyrics-line-height"
      />
    </div></details>
    <details><summary>Color & Opacity</summary><div className="section-body">
      <Slider
        label="앞뒤 줄 불투명도"
        value={data.contextOpacity ?? 0.72}
        min={0}
        max={1}
        step={0.01}
        onChange={(value) => set({ contextOpacity: value })}
        testId="cover-lyrics-context-opacity"
      />
      <div className="field-grid">
        <ColorField label="현재 줄 색" value={data.activeColor} onChange={(value) => set({ activeColor: value })} />
        <ColorField label="앞뒤 줄 색" value={data.color} onChange={(value) => set({ color: value })} />
      </div>

      <div className="field-row">
        <label className="switch" style={{ flex: 1 }}>
          <span>그림자</span>
          <input type="checkbox" checked={data.shadow} data-testid="cover-lyrics-shadow" onChange={(event) => set({ shadow: event.target.checked })} />
        </label>
        <label className="switch" style={{ flex: 1 }}>
          <span>배경 판</span>
          <input type="checkbox" checked={data.box} data-testid="cover-lyrics-box" onChange={(event) => set({ box: event.target.checked })} />
        </label>
      </div>
      {data.box && (
        <div className="field-grid">
          <ColorField label="판 색" value={data.boxColor} onChange={(value) => set({ boxColor: value })} />
          <Slider
            label="판 불투명도"
            value={data.boxOpacity}
            min={0}
            max={1}
            step={0.01}
            onChange={(value) => set({ boxOpacity: value })}
            testId="cover-lyrics-box-opacity"
          />
        </div>
      )}
    </div></details>
    <details><summary>Transition</summary><div className="section-body">
      <div className="field-grid">
        <label className="mini-field">
          전환
          <select value={data.transition} data-testid="cover-lyrics-transition" onChange={(event) => set({ transition: event.target.value as LyricsData['transition'] })}>
            <option value="fade">fade · 크로스페이드</option>
            <option value="scroll">scroll · 스크롤</option>
          </select>
        </label>
        <label className="mini-field">
          컨텍스트 줄
          <input
            type="number"
            min={0}
            max={3}
            value={data.contextLines}
            data-testid="cover-lyrics-context"
            onChange={(event) => set({ contextLines: Math.max(0, Math.min(3, Number(event.target.value))) })}
          />
        </label>
      </div>

      <Slider
        label="Fade (s)"
        value={data.crossfade}
        min={0}
        max={1.5}
        step={0.05}
        onChange={(value) => set({ crossfade: value })}
        testId="cover-lyrics-crossfade"
      />
    </div></details>
    <details><summary>Position & Size</summary><div className="section-body">
      <Slider
        label="Position Y"
        value={lyrics.slot.y}
        min={0}
        max={1}
        step={0.005}
        onChange={(value) => controller.updateLyricsPlacement({ y: value })}
        testId="cover-lyrics-y"
      />
      <Slider
        label="Box Width"
        value={lyrics.slot.w}
        min={0.2}
        max={1}
        step={0.005}
        onChange={(value) => controller.updateLyricsPlacement({ w: value })}
        testId="cover-lyrics-w"
      />
      <Slider
        label="Box Height"
        value={lyrics.slot.h}
        min={0.04}
        max={0.6}
        step={0.005}
        onChange={(value) => controller.updateLyricsPlacement({ h: value })}
        testId="cover-lyrics-h"
      />
    </div></details>
  </div>;
}
