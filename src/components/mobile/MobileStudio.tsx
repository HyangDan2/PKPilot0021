import { useCallback, useEffect, useState } from 'react';
import type { StudioController } from '../../app/controller';
import type { StudioState } from '../../core/project/store';
import { PreviewStage } from '../PreviewStage';
import { Timeline } from '../Timeline';
import { Transport } from '../Transport';
import { LeftPanel } from '../LeftPanel';
import { Inspector } from '../Inspector';
import { Icons } from '../Icons';
import { Sheet } from './Sheet';

interface Props {
  controller: StudioController;
  state: StudioState;
  busy: boolean;
  onOpen: () => void;
  onSave: () => void;
  onExport: () => void;
  onAbout: () => void;
}

type MobileSheet = 'media' | 'scene' | 'style' | 'menu' | null;

/**
 * Phone shell — WO-02/WO-03.
 *
 * Top: logo, hamburger, Export. Middle: the 16:9 preview with the transport and
 * a collapsible timeline under it. Bottom: four tabs that open the editor panels
 * as bottom sheets, so the preview never leaves the screen.
 */
export function MobileStudio({ controller, state, busy, onOpen, onSave, onExport, onAbout }: Props) {
  const [sheet, setSheet] = useState<MobileSheet>(null);
  const [collapsed, setCollapsed] = useState(true);
  const [name, setName] = useState(state.project.name);

  useEffect(() => setName(state.project.name), [state.project.name, state.project.id]);

  const commitName = () => {
    if (name.trim() && name.trim() !== state.project.name) controller.setProjectName(name);
    else setName(state.project.name);
  };

  const openSheet = useCallback(
    (next: Exclude<MobileSheet, null>) => {
      if (next === 'style') {
        // Style tab edits the visualizer; pick one so the sheet is not empty.
        const selected = state.project.layers.find((layer) => layer.id === state.selection[0]);
        if (!selected || selected.type !== 'visualizer') {
          const visualizer = [...state.project.layers].sort((a, b) => b.z - a.z).find((layer) => layer.type === 'visualizer');
          if (visualizer) controller.selectLayer(visualizer.id);
        }
      }
      setSheet(next);
    },
    [controller, state.project.layers, state.selection],
  );

  const closeSheet = useCallback(() => setSheet(null), []);

  const showTimeline = () => {
    setSheet(null);
    setCollapsed(false);
  };

  const visualizerCount = state.project.layers.filter((layer) => layer.type === 'visualizer').length;

  return (
    <div className="app m-app" data-layout="mobile">
      <header className="m-topbar">
        <button
          className="btn icon m-hamburger"
          onClick={() => openSheet('menu')}
          aria-label="메뉴"
          aria-haspopup="dialog"
          data-testid="mobile-menu-button"
        >
          <Icons.menu size={20} />
        </button>
        <div className="brand m-brand">
          <span className="brand-mark">
            <Icons.sparkle size={16} />
          </span>
          <div className="brand-name">LJÓMA</div>
        </div>
        <div className="topbar-spacer" />
        {busy && <span className="spinner" aria-label="불러오는 중" />}
        <button className="btn primary m-export" onClick={onExport} data-testid="export-button" title="영상 내보내기 설정">
          <Icons.export size={15} /> Export
        </button>
      </header>

      <div className="m-main">
        <PreviewStage controller={controller} state={state} />
        <Transport controller={controller} state={state} />
        <div className={`m-timeline ${collapsed ? 'collapsed' : ''}`}>
          <Timeline
            controller={controller}
            state={state}
            collapsed={collapsed}
            onToggleCollapse={() => setCollapsed((value) => !value)}
            showZoomButtons
          />
        </div>
      </div>

      <nav className="m-nav" aria-label="모바일 패널">
        <button className={`m-nav-btn ${sheet === 'media' ? 'active' : ''}`} onClick={() => openSheet('media')} data-testid="mnav-media">
          <Icons.music size={18} />
          <span>Media</span>
        </button>
        <button className={`m-nav-btn ${sheet === 'scene' ? 'active' : ''}`} onClick={() => openSheet('scene')} data-testid="mnav-scene">
          <Icons.layers size={18} />
          <span>Scene</span>
        </button>
        <button className={`m-nav-btn ${sheet === 'style' ? 'active' : ''}`} onClick={() => openSheet('style')} data-testid="mnav-style">
          <Icons.wand size={18} />
          <span>Style</span>
        </button>
        <button className={`m-nav-btn ${!collapsed ? 'active' : ''}`} onClick={showTimeline} data-testid="mnav-timeline">
          <Icons.film size={18} />
          <span>Timeline</span>
        </button>
      </nav>

      <Sheet open={sheet === 'menu'} title="프로젝트" onClose={closeSheet} size="half" testId="mobile-menu">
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
            <button className="menu-item" onClick={() => { closeSheet(); controller.newProject(); }} data-testid="mobile-new-project">
              <Icons.plus size={16} /> 새 프로젝트
            </button>
            <button className="menu-item" onClick={() => { closeSheet(); onOpen(); }} data-testid="mobile-open-project">
              <Icons.folder size={16} /> 프로젝트 열기…
            </button>
            <button className="menu-item" onClick={() => { closeSheet(); onSave(); }} data-testid="mobile-save-project">
              <Icons.save size={16} /> 프로젝트 저장 (JSON)
            </button>
            <button className="menu-item" onClick={() => { closeSheet(); onExport(); }} data-testid="mobile-menu-export">
              <Icons.export size={16} /> 영상 내보내기
            </button>
            <div className="menu-sep" />
            <button className="menu-item" onClick={() => { closeSheet(); onAbout(); }} data-testid="mobile-about">
              <Icons.sparkle size={16} /> 정보 (About LJÓMA)
            </button>
          </div>
          <p className="tiny-note">
            모바일에서는 편집과 프로젝트 저장을 그대로 할 수 있고, MP4 내보내기는 로컬 Rendering Companion(FFmpeg)이 연결된
            데스크톱에서 실행합니다.
          </p>
        </div>
      </Sheet>

      <Sheet
        open={sheet === 'media'}
        title="Media"
        meta={`${state.project.tracks.length}곡`}
        onClose={closeSheet}
        size="tall"
        testId="sheet-media"
      >
        <LeftPanel controller={controller} state={state} />
      </Sheet>

      <Sheet
        open={sheet === 'scene'}
        title="Scene"
        meta={state.project.layers.length ? `${state.project.layers.length} layers` : 'Scene'}
        onClose={closeSheet}
        size="tall"
        testId="sheet-scene"
      >
        <Inspector controller={controller} state={state} />
      </Sheet>

      <Sheet
        open={sheet === 'style'}
        title="Style"
        meta={visualizerCount ? `${visualizerCount} visualizer` : 'Visualizer'}
        onClose={closeSheet}
        size="tall"
        testId="sheet-style"
      >
        <Inspector controller={controller} state={state} mode="style" />
      </Sheet>
    </div>
  );
}
