import { useRef, useState } from 'react';
import type { StudioController } from '../../app/controller';
import type { StudioState } from '../../core/project/store';
import { PreviewStage } from '../PreviewStage';
import { Transport } from '../Transport';
import { LeftPanel } from '../LeftPanel';
import { CoverLayoutPanel } from '../CoverLayoutPanel';
import { CoverLyricsPanel } from '../CoverLyricsPanel';
import { Inspector, LayerList } from '../Inspector';
import { Timeline } from '../Timeline';
import { useEngineTime } from '../../hooks/useStudio';
import { formatTime } from '../../core/audio/timeline';
import { Icons } from '../Icons';
import { StudioActions, type SaveState } from '../../ui/shell/StudioActions';

const panels = [
  { id: 'media', name: 'Media', Icon: Icons.music },
  { id: 'cover', name: 'Cover', Icon: Icons.image },
  { id: 'visual', name: 'Visual', Icon: Icons.wand },
  { id: 'lyrics', name: 'Lyrics', Icon: Icons.text },
  { id: 'more', name: 'More', Icon: Icons.layers },
] as const;
type Panel = typeof panels[number]['id'];
type Advanced = 'layers' | 'timeline' | 'properties';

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
  onOpenSamples: () => void;
  onOpenTemplates: () => void;
  onOpenEffects: () => void;
  onEditClip: (id: string) => void;
}

export function MobileStudio({ controller, state, busy, server, saveState, renderIssue, onSave, onExport,
  onLibrary, onOpenSamples, onOpenTemplates, onOpenEffects, onEditClip }: Props) {
  const [panel, setPanel] = useState<Panel | null>('media');
  const panelScroll = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [focus, setFocus] = useState(false);
  const [advanced, setAdvanced] = useState<Advanced>('layers');
  const expandedPanel = panel !== null && !focus;
  const select = (next: Panel) => {
    setPanel(focus || next !== panel ? next : null);
    setFocus(false);
    panelScroll.current?.scrollTo(0, 0);
  };

  return <div className="phone-editor" data-layout="mobile" data-panel={expandedPanel ? expanded ? 'expanded' : 'standard' : 'closed'}>
    <StudioActions {...{ controller, state, busy, server, saveState, renderIssue, onSave, onExport }} />
    <div className="phone-preview">
      <PreviewStage mode="mobile" controller={controller} state={state} focused={focus}
        onFocus={() => setFocus((current) => !current)} />
      <Transport compact controller={controller} state={state} />
    </div>
    {expandedPanel && <section className="phone-context" aria-label="컨텍스트 패널" data-testid="context-panel">
      <div className="phone-context-controls">
        <button className="btn ghost" onClick={() => setExpanded((value) => !value)} aria-expanded={expanded} data-testid="context-expand">
          {expanded ? <Icons.chevronDown size={16} /> : <Icons.chevronUp size={16} />}{expanded ? '기본 높이' : '패널 확장'}
        </button>
        <button className="btn ghost icon" onClick={() => setPanel(null)} aria-label="패널 접기" data-testid="context-collapse"><Icons.close size={17} /></button>
      </div>
      <div className="phone-context-body" ref={panelScroll}>
        {panel === 'media' && <LeftPanel {...{ controller, state, onOpenSamples, onOpenTemplates, onEditClip, onLibrary }} />}
        {panel === 'cover' && <CoverLayoutPanel controller={controller} state={state} includeLyrics={false} />}
        {panel === 'visual' && <Inspector controller={controller} state={state} mode="style" />}
        {panel === 'lyrics' && <><CoverLyricsPanel controller={controller} state={state} /><LyricsSync controller={controller} /></>}
        {panel === 'more' && <>
          <div className="phone-advanced" role="group" aria-label="고급 편집">
            {(['layers', 'timeline', 'properties'] as const).map((key) => <button key={key} className="btn" aria-pressed={advanced === key}
              onClick={() => setAdvanced(key)}>{key === 'layers' ? 'Layers' : key === 'timeline' ? 'Timeline' : '속성 · 키프레임'}</button>)}
            <button className="btn" onClick={onOpenEffects}>VFX</button>
          </div>
          {advanced === 'layers' && <LayerList controller={controller} state={state} />}
          {advanced === 'timeline' && <Timeline controller={controller} state={state} showZoomButtons />}
          {advanced === 'properties' && <Inspector controller={controller} state={state} mode="selected" onOpenEffects={onOpenEffects} />}
        </>}
      </div>
    </section>}
    <nav className="phone-nav" aria-label="모바일 편집">
      {panels.map(({ id, name, Icon }) => <button key={id} className="phone-nav-item" aria-pressed={expandedPanel && panel === id}
        data-testid={`phone-nav-${id}`} onClick={() => select(id)}><Icon size={19} /><span>{name}</span></button>)}
    </nav>
  </div>;
}

function LyricsSync({ controller }: { controller: StudioController }) {
  const time = useEngineTime(controller, 8);
  const active = controller.activeClipAt(time);
  return <div className="section-body lyrics-sync">
    <strong>LRC 동기화</strong>
    <span>{formatTime(time)} · {active?.lyrics ? active.title : '현재 곡에 연결된 LRC가 없습니다.'}</span>
  </div>;
}
