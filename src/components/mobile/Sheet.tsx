import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icons } from '../Icons';

export type SheetSize = 'half' | 'tall' | 'full';

interface Props {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** How much of the screen the sheet may cover. */
  size?: SheetSize;
  /** Shown next to the title, e.g. the current tab or a count. */
  meta?: ReactNode;
  testId?: string;
  /** Extra controls inside the sheet header. */
  actions?: ReactNode;
}

/**
 * Bottom sheet used by the mobile shell.
 *
 * It is a modal dialog: the backdrop and Escape close it, the grab handle can be
 * dragged down (touch or mouse) to dismiss, and it never grows wider than the
 * viewport so the page itself cannot scroll sideways.
 */
export function Sheet({ open, title, onClose, children, size = 'tall', meta, testId, actions }: Props) {
  const [dragY, setDragY] = useState(0);
  const drag = useRef<{ startY: number; active: boolean }>({ startY: 0, active: false });
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) {
      setDragY(0);
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;

  return (
    <div className="sheet-layer" data-testid={testId ? `${testId}-layer` : undefined}>
      <button className="sheet-backdrop" aria-label="닫기" onClick={onClose} tabIndex={-1} />
      <section
        className={`sheet sheet-${size}${dragY > 0 ? ' dragging' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid={testId}
        style={dragY ? { transform: `translateY(${dragY}px)` } : undefined}
      >
        <header
          className="sheet-head"
          onPointerDown={(event) => {
            // Let the header's own buttons (close, actions) keep their clicks:
            // capturing the pointer here would swallow the following click.
            if ((event.target as HTMLElement).closest('button')) return;
            if (event.button !== 0 && event.pointerType === 'mouse') return;
            drag.current = { startY: event.clientY, active: true };
            (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            if (!drag.current.active) return;
            const delta = Math.max(0, event.clientY - drag.current.startY);
            setDragY(delta);
          }}
          onPointerUp={(event) => {
            if (!drag.current.active) return;
            const delta = Math.max(0, event.clientY - drag.current.startY);
            drag.current.active = false;
            setDragY(0);
            if (delta > 96) onClose();
          }}
          onPointerCancel={() => {
            drag.current.active = false;
            setDragY(0);
          }}
        >
          <span className="sheet-grip" aria-hidden="true" />
          <div className="sheet-title">
            <b>{title}</b>
            {meta ? <span className="pill">{meta}</span> : null}
          </div>
          <div className="sheet-actions">
            {actions}
            <button className="btn icon" onClick={onClose} aria-label="닫기" data-testid={testId ? `${testId}-close` : undefined}>
              <Icons.close size={16} />
            </button>
          </div>
        </header>
        <div className="sheet-body">{children}</div>
      </section>
    </div>
  );
}
