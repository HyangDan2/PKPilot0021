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
}: {
  value: LyricsPresentationId;
  onPick: (id: LyricsPresentationId) => void;
  testPrefix?: string;
}) {
  return (
    <div className="cover-chips" role="radiogroup" aria-label="가사 레이아웃">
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
          {entry.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Cover Layout — Lyrics.
 *
 * Everything here writes the existing lyric layer through the controller: the
 * presentation re-runs the current layout's lyrics-aware numbers, the sliders
 * move the block and dress its type. Nothing is drawn by this panel; the frame,
 * the saved project and the exported MP4 all read the same layer data.
 */
export function CoverLyricsPanel({ controller, state }: { controller: StudioController; state: StudioState }) {
  const lyrics = readCoverLyrics(state.project);
  const data = lyrics.data;
  if (!data) {
    return (
      <div className="section-body">
        <div className="empty-note">이 씬에는 가사 레이어가 없습니다. Layers의 “가” 버튼으로 추가하면 여기서 배치와 스타일을 잡을 수 있습니다.</div>
        <button className="btn accent" data-testid="cover-lyrics-add" onClick={() => controller.addLayer('lyrics')}>
          가사 레이어 추가
        </button>
      </div>
    );
  }

  const set = (patch: Partial<LyricsData>) => controller.updateLyricsStyle(patch);

  return (
    <div className="section-body" data-testid="cover-lyrics-panel">
      <LyricsPresentationChips value={lyrics.presentation} onPick={(id) => controller.applyLyricsPresentation(id)} />

      <label className="switch">
        <span>가사 표시 (LRC가 있는 곡에서만 그려집니다)</span>
        <input
          type="checkbox"
          checked={lyrics.visible}
          data-testid="cover-lyrics-visible"
          onChange={(event) => controller.setLyricsVisible(event.target.checked)}
        />
      </label>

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
      <Slider
        label="앞뒤 줄 불투명도"
        value={data.contextOpacity ?? 0.72}
        min={0}
        max={1}
        step={0.01}
        onChange={(value) => set({ contextOpacity: value })}
        testId="cover-lyrics-context-opacity"
      />
      <Slider
        label="Fade (s)"
        value={data.crossfade}
        min={0}
        max={1.5}
        step={0.05}
        onChange={(value) => set({ crossfade: value })}
        testId="cover-lyrics-crossfade"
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

      <div className="tiny-note">
        가사가 없는 곡에서는 이 레이어가 <b>아무것도 그리지 않습니다</b> — placeholder도 빈 판도 남기지 않고, 곡이 바뀌면 그 곡의 LRC로 이어집니다.
      </div>
    </div>
  );
}
