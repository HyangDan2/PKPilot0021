import { Icons } from '../../components/Icons';

export interface EditorToolsProps {
  mediaOpen: boolean;
  editingOpen: boolean;
  timelineOpen?: boolean;
  onToggleMedia: () => void;
  onToggleEditing: () => void;
  onToggleTimeline?: () => void;
  onTemplates?: () => void;
  onSamples?: () => void;
  onEffects?: () => void;
}

export function EditorTools({ mediaOpen, editingOpen, timelineOpen, onToggleMedia, onToggleEditing, onToggleTimeline,
  onTemplates, onSamples, onEffects }: EditorToolsProps) {
  return <>
    {onTemplates && <button className="btn ghost" data-testid="open-templates-modal" onClick={onTemplates}><Icons.layers size={14} /> 템플릿</button>}
    {onSamples && <button className="btn ghost" data-testid="open-samples-modal" onClick={onSamples}><Icons.music size={14} /> 샘플</button>}
    {onEffects && <button className="btn ghost" data-testid="open-effects-modal" onClick={onEffects}><Icons.spark size={14} /> VFX</button>}
    <button className="btn ghost" aria-pressed={mediaOpen} onClick={onToggleMedia} data-testid="toggle-left-panel">Media</button>
    {onToggleTimeline && <button className="btn ghost" aria-pressed={timelineOpen} onClick={onToggleTimeline} data-testid="toggle-timeline-panel">Timeline</button>}
    <button className="btn ghost" aria-pressed={editingOpen} onClick={onToggleEditing} data-testid="toggle-right-panel">Editor</button>
  </>;
}
