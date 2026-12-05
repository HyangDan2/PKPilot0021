import { useEffect, type ReactNode } from 'react';
import { Icons } from './Icons';

export interface StudioModalTab {
  id: string;
  label: string;
  badge?: string | number;
}

interface Props {
  title: string;
  subtitle?: string;
  tabs?: StudioModalTab[];
  activeTab?: string;
  onTabChange?: (id: string) => void;
  onClose: () => void;
  size?: 'md' | 'lg' | 'xl';
  footer?: ReactNode;
  testId?: string;
  children: ReactNode;
}

export function StudioModal({
  title,
  subtitle,
  tabs,
  activeTab,
  onTabChange,
  onClose,
  size = 'lg',
  footer,
  testId,
  children,
}: Props) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="modal-backdrop studio-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-testid={testId}
      onClick={onClose}
    >
      <div className={`studio-modal studio-modal-${size}`} onClick={(event) => event.stopPropagation()}>
        <div className="studio-modal-head">
          <div className="studio-modal-title-wrap">
            <h2 className="studio-modal-title">{title}</h2>
            {subtitle && <p className="studio-modal-sub">{subtitle}</p>}
          </div>
          <button className="btn icon studio-modal-close" onClick={onClose} aria-label="닫기" data-testid="studio-modal-close">
            <Icons.close size={15} />
          </button>
        </div>

        {tabs && tabs.length > 0 && (
          <div className="studio-modal-tabs" role="tablist">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                role="tab"
                aria-selected={activeTab === tab.id}
                className={`studio-modal-tab ${activeTab === tab.id ? 'active' : ''}`}
                onClick={() => onTabChange?.(tab.id)}
                data-testid={`modal-tab-${tab.id}`}
              >
                {tab.label}
                {tab.badge !== undefined && tab.badge !== '' && <span className="pill">{tab.badge}</span>}
              </button>
            ))}
          </div>
        )}

        <div className="studio-modal-body">{children}</div>

        {footer && <div className="studio-modal-foot">{footer}</div>}
      </div>
    </div>
  );
}
