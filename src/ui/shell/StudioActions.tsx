import type { ReactNode } from 'react';
import type { StudioController } from '../../app/controller';
import type { StudioState } from '../../core/project/store';
import { Icons } from '../../components/Icons';

export type SaveState = 'Unsaved' | 'Saving' | 'Saved' | 'Save Failed';
interface Props {
  controller: StudioController;
  state: StudioState;
  server: boolean;
  saveState: SaveState;
  busy?: boolean;
  renderIssue?: string | null;
  onSave: () => void;
  onExport: () => void;
  children?: ReactNode;
}

const saveText: Record<SaveState, string> = { Unsaved: '저장 필요', Saving: '저장 중', Saved: '저장됨', 'Save Failed': '저장 실패' };

export function StudioActions({ controller, state, server, saveState, busy, renderIssue, onSave, onExport, children }: Props) {
  return <div className="studio-actions">
    <div className="studio-document">
      <input className="document-name" key={state.project.id + state.project.name} defaultValue={state.project.name} maxLength={180}
        aria-label="프로젝트 이름" onBlur={(event) => {
          const name = event.currentTarget.value.trim();
          if (name && name !== controller.project.name) controller.setProjectName(name);
          else event.currentTarget.value = controller.project.name;
        }} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
      {server && <span className="save-state" role="status" data-save={saveState}>{saveText[saveState]}</span>}
    </div>
    {renderIssue && <span id="render-readiness" className="render-readiness" role="status">{renderIssue}</span>}
    {children && <div className="studio-tools">{children}</div>}
    <div className="studio-document-actions">
      <button className="btn" disabled={busy || saveState === 'Saving'} onClick={onSave} data-testid="studio-save">
        <Icons.save size={15} /> Save
      </button>
      <button className="btn primary" disabled={busy || saveState === 'Saving'} title={renderIssue ?? undefined}
        aria-describedby={renderIssue ? 'render-readiness' : undefined} onClick={onExport} data-testid="export-button">
        <Icons.export size={15} /> Export
      </button>
    </div>
  </div>;
}
