import { useState } from 'react';
import type { StudioController } from '../app/controller';
import type { StudioState } from '../core/project/store';
import { readCoverState } from '../core/cover/apply';
import { readCoverLyrics } from '../core/cover/apply';
import { LYRICS_PRESENTATIONS } from '../core/cover/lyrics';
import { COVER_BACKGROUND_MODES, COVER_FONT_FAMILIES, COVER_FRAME_STYLES, COVER_PRESETS_META, COVER_TEXT_ROLES } from '../core/cover/types';
import type { CoverArtState, CoverBackdropState, CoverTextRole, CoverTextState } from '../core/cover/types';
import { ColorField, Slider } from './controls';
import { Icons } from './Icons';
import { ContextToolbar, type PanelControls } from './ContextToolbar';
import { CoverLyricsPanel } from './CoverLyricsPanel';

interface Props {
  controller: StudioController;
  state: StudioState;
  includeLyrics?: boolean;
  panelControls?: PanelControls;
}

function Group({ title, note, children, open = true }: { title: string; note?: string; children: React.ReactNode; open?: boolean }) {
  const [expanded, setExpanded] = useState(open);
  return (
    <div className={`section accordion ${expanded ? 'open' : ''}`}>
      <button type="button" className="section-head accordion-trigger" onClick={() => setExpanded((value) => !value)} aria-expanded={expanded}>
        <span className="accordion-caret">{expanded ? '▾' : '▸'}</span>
        <span>{title}</span>
        {note && <span className="pill" style={{ marginLeft: 'auto' }}>{note}</span>}
      </button>
      {expanded && <div className="section-body">{children}</div>}
    </div>
  );
}

function Chips<T extends string>({
  items,
  value,
  onPick,
  testPrefix,
}: {
  items: Array<{ id: T; label: string; note?: string }>;
  value: T;
  onPick: (id: T) => void;
  testPrefix: string;
}) {
  return (
    <div className="cover-chips" role="radiogroup">
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="radio"
          aria-checked={value === item.id}
          className={`cover-chip ${value === item.id ? 'active' : ''}`}
          title={item.note}
          data-testid={`${testPrefix}-${item.id}`}
          onClick={() => onPick(item.id)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Cover Layout — the module's panel.
 *
 * Everything here reads the scene through `readCoverState` and writes it back
 * through the controller, so the panel, the canvas and the exported frame can
 * never disagree. Controls are grouped exactly as the work order asks:
 * Background, Album Art, Typography, with the four layouts above them.
 */
export function CoverLayoutPanel({ controller, state, includeLyrics = true, panelControls }: Props) {
  const cover = readCoverState(state.project);
  const [role, setRole] = useState<CoverTextRole>('title');
  const text = cover.text[role];
  const activePreset = cover.preset;
  const presetLabel = activePreset ? COVER_PRESETS_META.find((preset) => preset.id === activePreset)?.label ?? activePreset : '사용자 조정';

  const setBackdrop = (patch: Partial<CoverBackdropState>) => controller.updateCoverBackdrop(patch);
  const setArt = (patch: Partial<CoverArtState>) => controller.updateCoverArt(patch);
  const lyrics = readCoverLyrics(state.project);
  const lyricsLabel = LYRICS_PRESENTATIONS.find((entry) => entry.id === lyrics.presentation)?.label ?? '—';

  const presetBadge = <span className="pill" data-testid="cover-active-preset">{presetLabel}</span>;
  return (
    <>
      {panelControls && <ContextToolbar panel={panelControls}>Cover {presetBadge}</ContextToolbar>}
      <div className="section" data-testid="cover-layout-panel">
        {!panelControls && <div className="section-head"><Icons.image size={12} /> Cover Layout {presetBadge}</div>}
        <div className="section-body">
          <div className="cover-presets">
            {COVER_PRESETS_META.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`cover-preset ${activePreset === preset.id ? 'active' : ''}`}
                data-testid={`cover-preset-${preset.id}`}
                onClick={() => controller.applyCoverPreset(preset.id)}
              >
                <span className={`cover-preset-art frame-${preset.id}`} aria-hidden="true" />
                <span className="cover-preset-label">{preset.label}</span>
                <span className="cover-preset-note">{preset.note}</span>
              </button>
            ))}
          </div>
          <div className="tiny-note">
            레이아웃을 고르면 배경 처리 · 앨범아트 프레임 · Title/Subtitle/Meta 배치가 한 번에 적용됩니다. 이후 값은 아래에서 직접 조정할 수 있습니다. 가사 레이어의 표시 상태는 그대로 두고, 켜져 있으면 가사까지 겹치지 않는 변형 배치로 잡습니다.
          </div>
        </div>
      </div>

      {includeLyrics && <Group title="Lyrics" note={lyricsLabel}>
        <CoverLyricsPanel controller={controller} state={state} />
      </Group>}

      <Group title="Background" note={COVER_BACKGROUND_MODES.find((mode) => mode.id === cover.backdrop.mode)?.label}>
        <Chips
          items={COVER_BACKGROUND_MODES}
          value={cover.backdrop.mode}
          onPick={(id) => controller.setCoverBackgroundMode(id)}
          testPrefix="cover-mode"
        />
        <Slider label="Blur Amount" value={cover.backdrop.blur} min={0} max={80} step={1} onChange={(value) => setBackdrop({ blur: value })} testId="cover-blur" />
        <Slider label="Dim Amount" value={cover.backdrop.dim} min={0} max={1} step={0.01} onChange={(value) => setBackdrop({ dim: value })} testId="cover-dim" />
        <div className="field-grid">
          <ColorField label="Tint Color" value={cover.backdrop.tintColor} onChange={(value) => setBackdrop({ tintColor: value })} />
          <Slider label="Tint Opacity" value={cover.backdrop.tintOpacity} min={0} max={1} step={0.01} onChange={(value) => setBackdrop({ tintOpacity: value })} testId="cover-tint-opacity" />
        </div>
        <Slider label="Vignette" value={cover.backdrop.vignette} min={0} max={1} step={0.01} onChange={(value) => setBackdrop({ vignette: value })} testId="cover-vignette" />
        <Slider label="Bottom Scrim" value={cover.backdrop.scrim} min={0} max={1} step={0.01} onChange={(value) => setBackdrop({ scrim: value })} testId="cover-scrim" />
        <Slider label="Background Scale" value={cover.backdrop.scale} min={1} max={1.6} step={0.01} onChange={(value) => setBackdrop({ scale: value })} testId="cover-bg-scale" />
        <Slider label="Position X" value={cover.backdrop.positionX} min={-0.5} max={0.5} step={0.01} onChange={(value) => setBackdrop({ positionX: value })} testId="cover-bg-x" />
        <Slider label="Position Y" value={cover.backdrop.positionY} min={-0.5} max={0.5} step={0.01} onChange={(value) => setBackdrop({ positionY: value })} testId="cover-bg-y" />
        <label className="switch">
          <span>밝은 배경 자동 보정 (가독성 보호)</span>
          <input
            type="checkbox"
            checked={cover.backdrop.readability}
            data-testid="cover-readability"
            onChange={(event) => setBackdrop({ readability: event.target.checked })}
          />
        </label>
        <div className="tiny-note">흐림은 저해상도 확대 노이즈를 줄이는 2단계(축소 → 블러) 방식으로 처리되고, 미리보기와 내보내기가 같은 경로를 씁니다.</div>
      </Group>

      <Group title="Album Art" note={COVER_FRAME_STYLES.find((frame) => frame.id === cover.art.frame)?.label}>
        <Chips items={COVER_FRAME_STYLES} value={cover.art.frame} onPick={(id) => setArt({ frame: id })} testPrefix="cover-frame" />
        <Slider label="Corner Radius" value={cover.art.radius} min={0} max={120} step={1} onChange={(value) => setArt({ radius: value })} testId="cover-art-radius" />
        <Slider label="Border Width" value={cover.art.borderWidth} min={0} max={4} step={0.5} onChange={(value) => setArt({ borderWidth: value })} testId="cover-art-border" />
        <Slider label="Shadow Intensity" value={cover.art.shadow} min={0} max={1} step={0.01} onChange={(value) => setArt({ shadow: value })} testId="cover-art-shadow" />
        <Slider label="Padding" value={cover.art.padding} min={0} max={60} step={1} onChange={(value) => setArt({ padding: value })} testId="cover-art-padding" />
        <Slider label="Scale" value={cover.art.scale} min={0.08} max={0.8} step={0.005} onChange={(value) => setArt({ scale: value })} testId="cover-art-scale" />
        <Slider label="Position X" value={cover.art.x} min={0} max={1} step={0.005} onChange={(value) => setArt({ x: value })} testId="cover-art-x" />
        <Slider label="Position Y" value={cover.art.y} min={0} max={1} step={0.005} onChange={(value) => setArt({ y: value })} testId="cover-art-y" />
        <label className="mini-field wide">
          Fit
          <select value={cover.art.fit} data-testid="cover-art-fit" onChange={(event) => setArt({ fit: event.target.value as CoverArtState['fit'] })}>
            <option value="cover">Cover (채우기)</option>
            <option value="contain">Contain (전체 보이기)</option>
          </select>
        </label>
      </Group>

      <Group title="Typography" note={COVER_TEXT_ROLES.find((entry) => entry.id === role)?.label}>
        <div className="tabs cover-role-tabs" role="tablist" aria-label="Typography 역할">
          {COVER_TEXT_ROLES.map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={role === entry.id}
              className={`tab ${role === entry.id ? 'active' : ''}`}
              data-testid={`cover-role-${entry.id}`}
              onClick={() => setRole(entry.id)}
            >
              {entry.label}
            </button>
          ))}
        </div>
        <label className="mini-field wide">
          Font Family
          <select
            value={COVER_FONT_FAMILIES.find((family) => text.family.startsWith(family.stack.split(',')[0]))?.id ?? 'pretendard'}
            data-testid="cover-font-family"
            onChange={(event) => {
              const family = COVER_FONT_FAMILIES.find((entry) => entry.id === event.target.value);
              if (family) controller.updateCoverText(role, { family: family.stack });
            }}
          >
            {COVER_FONT_FAMILIES.map((family) => (
              <option key={family.id} value={family.id}>
                {family.label}
              </option>
            ))}
          </select>
        </label>
        <div className="field-grid">
          <label className="mini-field">
            Font Weight
            <select value={text.weight} data-testid="cover-font-weight" onChange={(event) => controller.updateCoverText(role, { weight: Number(event.target.value) })}>
              {/* Only the weights the export can draw identically: Pretendard
                  ships Regular/Medium/SemiBold/Bold, and a weight it does not
                  have would be synthesised differently in the MP4. */}
              {[400, 500, 600, 700].map((weight) => (
                <option key={weight} value={weight}>
                  {weight}
                </option>
              ))}
            </select>
          </label>
          <label className="mini-field">
            Text Alignment
            <select value={text.align} data-testid="cover-text-align" onChange={(event) => controller.updateCoverText(role, { align: event.target.value as CoverTextState['align'] })}>
              <option value="left">왼쪽</option>
              <option value="center">가운데</option>
              <option value="right">오른쪽</option>
            </select>
          </label>
        </div>
        <Slider label="Font Size" value={text.size} min={8} max={140} step={1} onChange={(value) => controller.updateCoverText(role, { size: value })} testId="cover-font-size" />
        <Slider label="Letter Spacing" value={text.letterSpacing} min={-6} max={16} step={0.1} onChange={(value) => controller.updateCoverText(role, { letterSpacing: value })} testId="cover-letter-spacing" />
        <Slider label="Line Height" value={text.lineHeight} min={0.9} max={2.2} step={0.01} onChange={(value) => controller.updateCoverText(role, { lineHeight: value })} testId="cover-line-height" />
        <Slider label="Box Width" value={text.width} min={0.1} max={1} step={0.005} onChange={(value) => controller.updateCoverText(role, { width: value })} testId="cover-text-width" />
        <Slider label="Position X" value={text.x} min={0} max={1} step={0.005} onChange={(value) => controller.updateCoverText(role, { x: value })} testId="cover-text-x" />
        <Slider label="Position Y" value={text.y} min={0} max={1} step={0.005} onChange={(value) => controller.updateCoverText(role, { y: value })} testId="cover-text-y" />
        <div className="field-grid">
          <ColorField label="Text Color" value={text.color} onChange={(value) => controller.updateCoverText(role, { color: value })} />
          <label className="switch">
            <span>Soft Shadow</span>
            <input type="checkbox" checked={text.shadow} data-testid="cover-text-shadow" onChange={(event) => controller.updateCoverText(role, { shadow: event.target.checked })} />
          </label>
        </div>
        <label className="switch">
          <span>Backplate</span>
          <input type="checkbox" checked={text.backplate} data-testid="cover-text-backplate" onChange={(event) => controller.updateCoverText(role, { backplate: event.target.checked })} />
        </label>
        {text.backplate && (
          <div className="field-grid">
            <ColorField label="Plate Color" value={text.backplateColor} onChange={(value) => controller.updateCoverText(role, { backplateColor: value })} />
            <Slider
              label="Plate Opacity"
              value={text.backplateOpacity}
              min={0}
              max={1}
              step={0.01}
              onChange={(value) => controller.updateCoverText(role, { backplateOpacity: value })}
            />
          </div>
        )}
        <label className="switch">
          <span>Uppercase</span>
          <input type="checkbox" checked={text.uppercase} data-testid="cover-text-uppercase" onChange={(event) => controller.updateCoverText(role, { uppercase: event.target.checked })} />
        </label>
        <button className="btn ghost tiny" data-testid="cover-text-reset" onClick={() => controller.resetCoverText(role)}>
          {role} 기본 타이포로
        </button>
      </Group>
    </>
  );
}
