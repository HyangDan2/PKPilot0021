import { useEffect, useState } from 'react';
import type { StudioController } from '../../app/controller';
import type { StudioState } from '../../core/project/store';
import { StudioActions, type SaveState } from '../../ui/shell/StudioActions';
import { EditorTools } from '../../ui/shell/EditorTools';
import { PreviewStage } from '../PreviewStage';
import { Timeline } from '../Timeline';
import { Transport } from '../Transport';
import { LeftPanel } from '../LeftPanel';
import { Inspector } from '../Inspector';
import { Icons } from '../Icons';

interface Props {
  controller: StudioController;
  state: StudioState;
  busy: boolean;
  server: boolean;
  saveState: SaveState;
  renderIssue?: string | null;
  onSave: () => void;
  onExport: () => void;
  onLibrary?: () => void;
  onOpenSamples?: () => void;
  onOpenTemplates?: () => void;
  onOpenEffects?: () => void;
  onEditClip?: (id: string) => void;
}

type Drawer = 'left' | 'right' | null;

/**
 * Tablet shell — WO-01 tablet range.
 *
 * The preview and the bottom dock keep their desktop behaviour; the Media and
 * Inspector panels become drawers that open over the stage, so a 768–1199px
 * window never has to squeeze three columns into the screen.
 */
export function TabletStudio({ controller, state, busy, server, saveState, renderIssue, onSave, onExport, onLibrary, onOpenSamples, onOpenTemplates, onOpenEffects, onEditClip }: Props) {
  const [drawer, setDrawer] = useState<Drawer>(null);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDrawer(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="app tablet-app" data-layout="tablet">
      <StudioActions {...{ controller, state, busy, server, saveState, renderIssue, onSave, onExport }}>
        <EditorTools mediaOpen={drawer === 'left'} editingOpen={drawer === 'right'}
          onToggleMedia={() => setDrawer((current) => current === 'left' ? null : 'left')}
          onToggleEditing={() => setDrawer((current) => current === 'right' ? null : 'right')}
          onTemplates={onOpenTemplates} onSamples={onOpenSamples} onEffects={onOpenEffects} />
      </StudioActions>

      <div className="workspace tablet-workspace">
        <PreviewStage controller={controller} state={state} />
        {drawer && (
          <button
            className="drawer-backdrop"
            aria-label="패널 닫기"
            onClick={() => setDrawer(null)}
            tabIndex={-1}
            data-testid="tablet-drawer-backdrop"
          />
        )}
        <aside
          className={`tablet-drawer left ${drawer === 'left' ? 'open' : ''}`}
          aria-hidden={drawer !== 'left'}
          data-testid="tablet-drawer-left"
        >
          <div className="drawer-head">
            <span className="panel-title">Media · Playlist · Template</span>
            <button className="btn icon" onClick={() => setDrawer(null)} aria-label="Media 패널 닫기">
              <Icons.close size={15} />
            </button>
          </div>
          <div className="drawer-body">
            <LeftPanel {...{ controller, state, onOpenSamples, onOpenTemplates, onLibrary, onEditClip }} includeLayers />
          </div>
        </aside>
        <aside
          className={`tablet-drawer right ${drawer === 'right' ? 'open' : ''}`}
          aria-hidden={drawer !== 'right'}
          data-testid="tablet-drawer-right"
        >
          <div className="drawer-head">
            <span className="panel-title">Inspector</span>
            <button className="btn icon" onClick={() => setDrawer(null)} aria-label="Inspector 패널 닫기">
              <Icons.close size={15} />
            </button>
          </div>
          <div className="drawer-body">
            <Inspector controller={controller} state={state} onOpenEffects={onOpenEffects} />
          </div>
        </aside>
      </div>

      <div className="bottom-dock">
        <Timeline
          controller={controller}
          state={state}
          collapsed={collapsed}
          onToggleCollapse={() => setCollapsed((value) => !value)}
          showZoomButtons
        />
        <Transport controller={controller} state={state} />
      </div>
    </div>
  );
}
