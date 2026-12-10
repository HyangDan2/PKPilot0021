import { useEffect, useRef, useState } from 'react';
import type { StudioController } from '../app/controller';
import type { StudioState } from '../core/project/store';
import { Icons } from './Icons';
import { ThemeToggle } from './ThemeToggle';
import { SampleProjectButton } from './QuickStart';
import { useTheme } from '../hooks/useTheme';
import { APP_INFO } from '../core/appInfo';

interface Props {
  controller: StudioController;
  state: StudioState;
  busy: boolean;
  onOpen: () => void;
  onSave: () => void;
  onExport: () => void;
  onAbout: () => void;
  onProduction?: () => void;
  onOpenTemplates?: () => void;
  onOpenSamples?: () => void;
  onOpenEffects?: () => void;
  /** Desktop & tablet panel collapse toggles. */
  panels?: {
    leftOpen: boolean;
    rightOpen: boolean;
    timelineOpen?: boolean;
    onToggleLeft: () => void;
    onToggleRight: () => void;
    onToggleTimeline?: () => void;
  };
}

export function TopBar({
  controller,
  state,
  busy,
  onOpen,
  onSave,
  onExport,
  onAbout,
  onProduction,
  onOpenTemplates,
  onOpenSamples,
  onOpenEffects,
  panels,
}: Props) {
  const [name, setName] = useState(state.project.name);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const { theme, toggleTheme } = useTheme();
  useEffect(() => setName(state.project.name), [state.project.name, state.project.id]);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [menuOpen]);

  const commitName = () => {
    if (name.trim() !== state.project.name) controller.setProjectName(name);
    else setName(state.project.name);
  };

  const activeEffectsCount = [
    state.project.effects.rain.enabled,
    state.project.effects.snow.enabled,
    state.project.effects.particles.enabled,
    state.project.effects.grain.enabled,
    state.project.effects.glow.enabled,
    state.project.effects.vignette.enabled,
    state.project.effects.kenBurns.enabled,
    state.project.effects.reactiveZoom.enabled,
  ].filter(Boolean).length;

  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark">
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} width="21" height="21" alt="" />
        </span>
        <div>
          <div className="brand-name">SONALUX</div>
        </div>
      </div>

      <div className="menu-anchor" ref={menuRef}>
        <button className={`btn ghost ${menuOpen ? 'active' : ''}`} onClick={() => setMenuOpen((open) => !open)} title="메뉴" data-testid="menu-button">
          <Icons.menu size={14} /> 메뉴
        </button>
        {menuOpen && (
          <div className="menu-pop" role="menu">
            <button className="menu-item" onClick={() => { setMenuOpen(false); controller.newProject(); }} data-testid="menu-new-project">
              <Icons.plus size={13} /> 새 프로젝트
            </button>
            <SampleProjectButton controller={controller} state={state} variant="compact" className="menu-sample" />
            <button className="menu-item" onClick={() => { setMenuOpen(false); onOpen(); }} data-testid="menu-open-project">
              <Icons.folder size={13} /> 프로젝트 열기…
            </button>
            <button className="menu-item" onClick={() => { setMenuOpen(false); onSave(); }} data-testid="menu-save-project">
              <Icons.save size={13} /> 프로젝트 저장 (JSON)
            </button>
            <button
              className="menu-item"
              onClick={() => {
                setMenuOpen(false);
                onExport();
              }}
            >
              <Icons.export size={13} /> 영상 내보내기
            </button>
            {onProduction && <button className="menu-item" onClick={() => { setMenuOpen(false); onProduction(); }}>
              <Icons.folder size={13} /> Production Manager
            </button>}
            <div className="menu-sep" />
            <button className="menu-item" onClick={() => { setMenuOpen(false); onAbout(); }} data-testid="about-menu-item">
              <Icons.sparkle size={13} /> 정보 (About SONALUX {APP_INFO.version})
            </button>
            <div className="menu-sep" />
            <div className="menu-keys">
              <span><b>Space</b> 재생/정지</span>
              <span><b>Ctrl/⌘+Z</b> 실행 취소</span>
              <span><b>Ctrl/⌘+Shift+Z</b> 다시 실행</span>
              <span><b>Ctrl/⌘+S</b> 프로젝트 저장</span>
              <span><b>Delete</b> 선택 레이어 삭제</span>
              <span><b>←↑→↓</b> 1px 이동 (Shift 10px)</span>
              <span><b>Home / End</b> 처음 / 끝으로</span>
              <span><b>S</b> 타임라인 스냅 토글</span>
              <span><b>K</b> 선택 레이어 전체 키프레임</span>
              <span><b>L</b> 선택 레이어 잠금/해제</span>
              <span><b>[ / ]</b> 레이어 순서 아래/위</span>
              <span><b>F</b> 프리뷰 전체 화면</span>
            </div>
          </div>
        )}
      </div>

      <input
        className="project-name"
        value={name}
        aria-label="프로젝트 이름"
        onChange={(event) => setName(event.target.value)}
        onBlur={commitName}
        onKeyDown={(event) => {
          if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
        }}
      />

      <div className="tb-group">
        {onOpenTemplates && (
          <button className="btn ghost" onClick={onOpenTemplates} title="템플릿 · 빠른 배치 갤러리" data-testid="open-templates-modal">
            <Icons.layers size={13} /> 템플릿
          </button>
        )}
        {onOpenSamples && (
          <button className="btn ghost" onClick={onOpenSamples} title="샘플 오디오 · 샘플 배경 라이브러리" data-testid="open-samples-modal">
            <Icons.music size={13} /> 샘플
          </button>
        )}
        {onOpenEffects && (
          <button
            className={`btn ghost ${activeEffectsCount > 0 ? 'active' : ''}`}
            onClick={onOpenEffects}
            title="전역 씬 이펙트 (비 · 눈 · 파티클 · 카메라)"
            data-testid="open-effects-modal"
          >
            <Icons.sparkle size={13} /> 이펙트{activeEffectsCount > 0 ? ` (${activeEffectsCount})` : ''}
          </button>
        )}
      </div>

      <div className="tb-group">
        <button
          className="btn icon"
          onClick={() => controller.undo()}
          disabled={!state.canUndo}
          title="실행 취소 (Ctrl/Cmd+Z)"
          aria-label="실행 취소"
        >
          <Icons.undo size={14} />
        </button>
        <button
          className="btn icon"
          onClick={() => controller.redo()}
          disabled={!state.canRedo}
          title="다시 실행 (Ctrl/Cmd+Shift+Z)"
          aria-label="다시 실행"
        >
          <Icons.redo size={14} />
        </button>
      </div>

      <div className="topbar-spacer" />

      {busy && (
        <span className="field-row" style={{ color: 'var(--muted)', fontSize: 11 }}>
          <span className="spinner" /> 디코딩 중
        </span>
      )}

      {panels && (
        <div className="tb-group panel-toggles">
          <button
            className={`btn tiny ghost ${panels.leftOpen ? 'active' : ''}`}
            onClick={panels.onToggleLeft}
            aria-pressed={panels.leftOpen}
            title="왼쪽 미디어 패널 열기/접기"
            data-testid="toggle-left-panel"
          >
            Media
          </button>
          {panels.onToggleTimeline && (
            <button
              className={`btn tiny ghost ${panels.timelineOpen ? 'active' : ''}`}
              onClick={panels.onToggleTimeline}
              aria-pressed={panels.timelineOpen}
              title="하단 타임라인 열기/접기"
              data-testid="toggle-timeline-panel"
            >
              Timeline
            </button>
          )}
          <button
            className={`btn tiny ghost ${panels.rightOpen ? 'active' : ''}`}
            onClick={panels.onToggleRight}
            aria-pressed={panels.rightOpen}
            title="오른쪽 인스펙터 패널 열기/접기"
            data-testid="toggle-right-panel"
          >
            Inspector
          </button>
        </div>
      )}

      <ThemeToggle theme={theme} onToggle={toggleTheme} />
      <button className="btn primary" onClick={onExport} title="영상 내보내기 (MP4 + YouTube 패키지)" data-testid="export-button">
        <Icons.export size={14} /> Export
      </button>
    </header>
  );
}
