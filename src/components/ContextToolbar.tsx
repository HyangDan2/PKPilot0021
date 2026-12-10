import type { ReactNode } from 'react';
import { Icons } from './Icons';

export interface PanelControls {
  expanded: boolean;
  onExpand: () => void;
  onClose: () => void;
}

export function ContextToolbar({ children, actions, panel }: {
  children: ReactNode;
  actions?: ReactNode;
  panel?: PanelControls;
}) {
  const expandLabel = panel?.expanded ? '기본 높이' : '패널 확장';
  return <div className="context-toolbar">
    <div className="context-toolbar-label">{children}</div>
    {actions && <div className="context-toolbar-actions">{actions}</div>}
    {panel && <div className="context-toolbar-actions">
      <button className="context-icon" type="button" onClick={panel.onExpand} aria-expanded={panel.expanded}
        title={expandLabel} aria-label={expandLabel} data-testid="context-expand">
        {panel.expanded ? <Icons.chevronDown size={18} /> : <Icons.chevronUp size={18} />}
      </button>
      <button className="context-icon" type="button" onClick={panel.onClose}
        title="패널 닫기" aria-label="패널 닫기" data-testid="context-collapse"><Icons.close size={18} /></button>
    </div>}
  </div>;
}
