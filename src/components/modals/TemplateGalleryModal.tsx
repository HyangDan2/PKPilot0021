import { useRef, useState } from 'react';
import type { StudioController } from '../../app/controller';
import type { StudioState } from '../../core/project/store';
import { compOf } from '../../core/scene/defaults';
import { SCENE_PRESETS } from '../../core/scene/presets';
import {
  TEMPLATES,
  exportCustomTemplates,
  importCustomTemplates,
  loadCustomTemplates,
  saveCustomTemplates,
  type CustomTemplate,
} from '../../core/scene/templates';
import { StudioModal } from '../StudioModal';
import { Icons } from '../Icons';

interface Props {
  controller: StudioController;
  state: StudioState;
  onClose: () => void;
}

type Tab = 'builtin' | 'layout' | 'custom';

export function TemplateGalleryModal({ controller, state, onClose }: Props) {
  const [tab, setTab] = useState<Tab>('builtin');
  const [customTemplates, setCustomTemplates] = useState<CustomTemplate[]>(() => loadCustomTemplates());
  const [templateName, setTemplateName] = useState('');
  const importInput = useRef<HTMLInputElement>(null);

  const storeTemplates = (list: CustomTemplate[]) => {
    setCustomTemplates(list);
    saveCustomTemplates(list);
  };

  const applyPreset = (presetId: string) => {
    const preset = SCENE_PRESETS.find((item) => item.id === presetId);
    if (!preset) return;
    controller.store.commit((current) => ({
      ...current,
      layers: preset.apply(current.layers, compOf(current.aspect), current.aspect),
    }));
    onClose();
  };

  const saveTemplate = () => {
    const template = controller.saveCustomTemplate(templateName);
    storeTemplates([template, ...customTemplates].slice(0, 24));
    setTemplateName('');
    controller.message('info', `사용자 템플릿 “${template.name}”을 저장했습니다.`);
  };

  const exportTemplates = () => {
    const json = exportCustomTemplates(customTemplates);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'ljoma-templates.json';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const importTemplates = async (file: File) => {
    const report = importCustomTemplates(await file.text());
    if (report.error) {
      controller.message('error', `템플릿을 가져오지 못했습니다: ${report.error}`);
      return;
    }
    storeTemplates([...report.templates, ...customTemplates].slice(0, 24));
    controller.message('info', `사용자 템플릿 ${report.templates.length}개를 가져왔습니다.`);
  };

  return (
    <StudioModal
      title="Template Gallery"
      subtitle="배경 · 비주얼라이저 · 타이포 · 이펙트 조합을 한 번에 적용합니다. (Undo로 되돌리기 가능)"
      size="xl"
      testId="template-gallery-modal"
      tabs={[
        { id: 'builtin', label: '기본 템플릿', badge: TEMPLATES.length },
        { id: 'layout', label: '빠른 배치', badge: SCENE_PRESETS.length },
        { id: 'custom', label: '내 템플릿', badge: customTemplates.length },
      ]}
      activeTab={tab}
      onTabChange={(id) => setTab(id as Tab)}
      onClose={onClose}
    >
      {tab === 'builtin' && (
        <div className="modal-card-grid">
          {TEMPLATES.map((template) => (
            <button
              key={template.id}
              className={`modal-template-card ${state.project.templateId === template.id ? 'active' : ''}`}
              onClick={() => {
                controller.applyTemplate(template.id);
                onClose();
              }}
              data-testid={`template-${template.id}`}
            >
              <div
                className="modal-template-swatch"
                style={{
                  background: `linear-gradient(135deg, ${template.swatches[0]}, ${template.swatches[1]} 58%, ${template.swatches[2]})`,
                }}
              >
                <span className="swatch-cover" />
                <span className="swatch-bar" />
              </div>
              <div className="modal-template-meta">
                <strong>{template.name}</strong>
                <small>{template.note}</small>
              </div>
            </button>
          ))}
        </div>
      )}

      {tab === 'layout' && (
        <div className="modal-card-grid">
          {SCENE_PRESETS.map((preset) => (
            <button
              key={preset.id}
              className="modal-template-card"
              onClick={() => applyPreset(preset.id)}
              data-testid={`preset-${preset.id}`}
            >
              <div
                className="modal-template-swatch"
                style={{ background: `linear-gradient(135deg, ${preset.swatch[0]}, ${preset.swatch[1]})` }}
              >
                <span className="swatch-cover" />
                <span className="swatch-bar" />
              </div>
              <div className="modal-template-meta">
                <strong>{preset.name}</strong>
                <small>{preset.note}</small>
              </div>
            </button>
          ))}
        </div>
      )}

      {tab === 'custom' && (
        <div className="modal-custom-templates">
          <div className="field-row" style={{ gap: 8, marginBottom: 12 }}>
            <input
              style={{ flex: 1 }}
              placeholder="현재 구성을 저장할 템플릿 이름"
              value={templateName}
              onChange={(event) => setTemplateName(event.target.value)}
              aria-label="사용자 템플릿 이름"
              data-testid="template-name"
            />
            <button className="btn accent" onClick={saveTemplate} data-testid="template-save">
              <Icons.save size={13} /> 현재 구성 저장
            </button>
            <button className="btn ghost" onClick={exportTemplates} disabled={!customTemplates.length} data-testid="template-export">
              <Icons.download size={13} /> Export
            </button>
            <button className="btn ghost" onClick={() => importInput.current?.click()} data-testid="template-import">
              <Icons.folder size={13} /> Import
            </button>
            <input
              ref={importInput}
              className="sr-only"
              type="file"
              accept="application/json,.json"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void importTemplates(file);
                event.target.value = '';
              }}
            />
          </div>

          {customTemplates.length === 0 ? (
            <div className="empty-note">저장된 사용자 템플릿이 없습니다. 위 입력란에 이름을 적어 현재 구성을 저장하세요.</div>
          ) : (
            <div className="clip-list">
              {customTemplates.map((template) => (
                <div className="clip-row" key={template.id} data-testid={`custom-template-${template.id}`}>
                  <span className="drag-handle">◆</span>
                  <span
                    className="row-main"
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      controller.applyCustomTemplate(template);
                      onClose();
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        controller.applyCustomTemplate(template);
                        onClose();
                      }
                    }}
                  >
                    <span className="row-title">{template.name}</span>
                    <span className="row-sub">
                      {template.aspect} · 레이어 {template.layers.length} · seed {template.effects?.seed}
                    </span>
                  </span>
                  <button
                    className="btn icon tiny"
                    title="삭제"
                    onClick={() => storeTemplates(customTemplates.filter((item) => item.id !== template.id))}
                  >
                    <Icons.close size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </StudioModal>
  );
}
