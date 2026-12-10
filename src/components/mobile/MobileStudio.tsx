import { useCallback, useEffect, useState } from 'react';
import type { StudioController } from '../../app/controller';
import type { StudioState } from '../../core/project/store';
import { PreviewStage } from '../PreviewStage';
import { Timeline } from '../Timeline';
import { Transport } from '../Transport';
import { LeftPanel } from '../LeftPanel';
import { Inspector } from '../Inspector';
import { Icons } from '../Icons';
import { ThemeToggle } from '../ThemeToggle';
import { SampleProjectButton } from '../QuickStart';
import { useTheme } from '../../hooks/useTheme';
import { Sheet } from './Sheet';

interface Props {
  controller: StudioController;
  state: StudioState;
  busy: boolean;
  onOpen: () => void;
  onSave: () => void;
  onExport: () => void;
  onAbout: () => void;
  onProduction?: () => void;
  /** Both galleries live in App; the phone shell only opens them. */
  onOpenSamples?: () => void;
  onOpenTemplates?: () => void;
}

type MobilePanel = 'media' | 'scene' | 'style' | 'timeline';

const PANEL_LABEL: Record<MobilePanel, string> = {
  media: 'Media',
  scene: 'Scene',
  style: 'Style',
  timeline: 'Timeline',
};

/**
 * Phone shell — WO-03 / WO-04 / WO-05 / WO-06.
 *
 * A single 100dvh app shell that never scrolls at page level:
 *
 *   compact header → preview viewport → one-row playback → context panel → nav
 *
 * The preview keeps the height the other rows leave over; the four bottom tabs
 * swap the *content* of one context panel (never stacked panels), and only that
 * panel scrolls inside itself. The project menu is the one modal left, because
 * it is a list of actions rather than an editor.
 */
export function MobileStudio({ controller, state, busy, onOpen, onSave, onExport, onAbout, onProduction, onOpenSamples }: Props) {
  const [panel, setPanel] = useState<MobilePanel>('media');
  // WO-03: on a short phone the preview and the nav bar come first; the context
  // panel opens when its tab is pressed. Tall phones keep it open.
  const [panelOpen, setPanelOpen] = useState(() => typeof window === 'undefined' || window.innerHeight >= 700);
  const [panelTall, setPanelTall] = useState(false);
  const [timelineCollapsed, setTimelineCollapsed] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [name, setName] = useState(state.project.name);
  const { theme, toggleTheme } = useTheme();

  useEffect(() => setName(state.project.name), [state.project.name, state.project.id]);

  const commitName = () => {
    if (name.trim() && name.trim() !== state.project.name) controller.setProjectName(name);
    else setName(state.project.name);
  };

  const selectPanel = useCallback(
    (next: MobilePanel) => {
      if (next === 'style') {
        // Style edits the visualizer; pick one so the panel is never empty.
        const selected = state.project.layers.find((layer) => layer.id === state.selection[0]);
        if (!selected || selected.type !== 'visualizer') {
          const visualizer = [...state.project.layers].sort((a, b) => b.z - a.z).find((layer) => layer.type === 'visualizer');
          if (visualizer) controller.selectLayer(visualizer.id);
        }
      }
      setPanel((current) => {
        if (panelOpen && current === next) {
          return current;
        }
        return next;
      });
      setPanelOpen((open) => !(open && panel === next));
    },
    [controller, panelOpen, state.project.layers, state.selection],
  );

  const visualizerCount = state.project.layers.filter((layer) => layer.type === 'visualizer').length;
  const timelineOpen = panelOpen && panel === 'timeline';
  const panelHeight = !panelOpen ? '0px' : timelineOpen && timelineCollapsed ? 'auto' : panelTall ? '60dvh' : '38dvh';

  return (
    <div className={`app m-app ${panelOpen ? 'has-panel' : 'no-panel'}`} data-layout="mobile">
      <header className="m-topbar">
        <button
          className="btn icon m-hamburger"
          onClick={() => setMenuOpen(true)}
          aria-label="프로젝트 메뉴"
          aria-haspopup="dialog"
          data-testid="mobile-menu-button"
        >
          <Icons.menu size={20} />
        </button>
        <div className="brand m-brand">
          <span className="brand-mark">
            <img src={`${import.meta.env.BASE_URL}favicon.svg`} width="20" height="20" alt="" />
          </span>
          <div className="brand-name">SONALUX</div>
        </div>
        <div className="topbar-spacer" />
        {busy && <span className="spinner" aria-label="불러오는 중" />}
        <ThemeToggle theme={theme} onToggle={toggleTheme} size="compact" />
        <button className="btn primary m-export" onClick={onExport} data-testid="export-button" title="영상 내보내기 설정" aria-label="영상 내보내기">
          <Icons.export size={16} />
          <span className="m-export-label">Export</span>
        </button>
      </header>

      <div className="m-main">
        <PreviewStage controller={controller} state={state} mode="mobile" />
        <Transport controller={controller} state={state} compact />
      </div>

      <section
        className={`m-context ${panelOpen ? 'open' : ''} ${panelTall ? 'tall' : ''}`}
        style={{ ['--m-panel-h' as string]: panelHeight }}
        aria-label="컨텍스트 패널"
        data-testid="m-context"
        data-panel={panelOpen ? panel : 'closed'}
      >
        {panelOpen && (
          <>
            <header className="m-context-head">
              <button
                className="m-context-grip"
                onClick={() => setPanelTall((value) => !value)}
                aria-label={panelTall ? '패널 높이 줄이기' : '패널 높이 늘리기'}
                aria-expanded={panelTall}
                data-testid="m-context-resize"
              >
                <span />
              </button>
              <span className="m-context-title">
                {PANEL_LABEL[panel]}
                {panel === 'scene' && <em>{state.project.layers.length} layers</em>}
                {panel === 'style' && <em>{visualizerCount} visualizer</em>}
                {panel === 'media' && <em>{state.project.tracks.length}곡</em>}
              </span>
              <button className="btn icon tiny m-context-close" onClick={() => setPanelOpen(false)} aria-label="패널 접기" data-testid="m-context-collapse">
                <Icons.chevronDown size={16} />
              </button>
            </header>
            <div className="m-context-body" data-panel={panel}>
              {panel === 'media' && <LeftPanel controller={controller} state={state} onOpenSamples={onOpenSamples} />}
              {panel === 'scene' && <Inspector controller={controller} state={state} />}
              {panel === 'style' && <Inspector controller={controller} state={state} mode="style" />}
              {panel === 'timeline' && (
                <Timeline
                  controller={controller}
                  state={state}
                  collapsed={timelineCollapsed}
                  onToggleCollapse={() => {
                    setTimelineCollapsed((value) => {
                      const next = !value;
                      setPanelTall(next);
                      return next;
                    });
                  }}
                  showZoomButtons
                />
              )}
            </div>
          </>
        )}
      </section>

      <nav className="m-nav" aria-label="모바일 패널">
        {(['media', 'scene', 'style', 'timeline'] as MobilePanel[]).map((id) => (
          <button
            key={id}
            className={`m-nav-btn ${panelOpen && panel === id ? 'active' : ''}`}
            onClick={() => selectPanel(id)}
            aria-pressed={panelOpen && panel === id}
            data-testid={`mnav-${id}`}
          >
            {id === 'media' && <Icons.music size={20} />}
            {id === 'scene' && <Icons.layers size={20} />}
            {id === 'style' && <Icons.wand size={20} />}
            {id === 'timeline' && <Icons.film size={20} />}
            <span>{PANEL_LABEL[id]}</span>
          </button>
        ))}
      </nav>

      <Sheet open={menuOpen} title="프로젝트" onClose={() => setMenuOpen(false)} size="half" testId="mobile-menu">
        <div className="sheet-form">
          <label className="mini-field wide">
            프로젝트 이름
            <input
              value={name}
              aria-label="프로젝트 이름"
              onChange={(event) => setName(event.target.value)}
              onBlur={commitName}
              onKeyDown={(event) => {
                if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
              }}
            />
          </label>
          <div className="sheet-menu">
            <button
              className="menu-item"
              onClick={() => {
                setMenuOpen(false);
                controller.newProject();
              }}
              data-testid="mobile-new-project"
            >
              <Icons.plus size={16} /> 새 프로젝트
            </button>
            <SampleProjectButton
              controller={controller}
              state={state}
              variant="compact"
              className="sheet-sample"
            />
            <button
              className="menu-item"
              onClick={() => {
                setMenuOpen(false);
                onOpen();
              }}
              data-testid="mobile-open-project"
            >
              <Icons.folder size={16} /> 프로젝트 열기…
            </button>
            <button
              className="menu-item"
              onClick={() => {
                setMenuOpen(false);
                onSave();
              }}
              data-testid="mobile-save-project"
            >
              <Icons.save size={16} /> 프로젝트 저장 (JSON)
            </button>
            <button
              className="menu-item"
              onClick={() => {
                setMenuOpen(false);
                onExport();
              }}
              data-testid="mobile-menu-export"
            >
              <Icons.export size={16} /> 영상 내보내기
            </button>
            {onProduction && <button className="menu-item" onClick={() => { setMenuOpen(false); onProduction(); }}>
              <Icons.folder size={16} /> Production Manager
            </button>}
            <div className="menu-sep" />
            <button
              className="menu-item"
              onClick={() => {
                setMenuOpen(false);
                onAbout();
              }}
              data-testid="mobile-about"
            >
              <Icons.sparkle size={16} /> 정보 (About SONALUX)
            </button>
          </div>
          {!onProduction && <p className="tiny-note">
            모바일에서는 편집과 프로젝트 저장을 그대로 할 수 있고, MP4 내보내기는 로컬 Rendering Companion(FFmpeg)이 연결된 데스크톱에서
            실행합니다.
          </p>}
        </div>
      </Sheet>
    </div>
  );
}
