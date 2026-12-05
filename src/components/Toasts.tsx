import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { StudioController } from '../app/controller';
import { useMessages } from '../hooks/useStudio';
import { ToastQueue } from '../core/ui/toastQueue';
import { Icons } from './Icons';

/**
 * The one place notifications are drawn (FIX-04).
 *
 * Every message the controller raises is pushed through a `ToastQueue` that
 * owns the timing, de-duplication and the three-toast ceiling; this component
 * only ticks the queue, draws what it reports and lets a toast be dismissed by
 * hand. The host sits above the timeline and below the header, so on a phone it
 * never covers the bottom navigation or the transport row.
 */
export function Toasts({ controller }: { controller: StudioController }) {
  const messages = useMessages(controller);
  const queue = useMemo(() => new ToastQueue(), []);
  const items = useSyncExternalStore(queue.subscribe, queue.getSnapshot, queue.getSnapshot);
  const [, force] = useState(0);
  const pushed = useRef(0);

  useEffect(() => {
    const latest = messages[0];
    // The controller keeps the newest message first; a re-render (or a second
    // effect pass) must not raise the same message twice.
    if (!latest || pushed.current === latest.id) return;
    pushed.current = latest.id;
    queue.push(latest.tone, latest.text);
    force((value) => value + 1);
  }, [messages, queue]);

  useEffect(() => {
    const timer = setInterval(() => queue.tick(), 200);
    return () => clearInterval(timer);
  }, [queue]);

  return (
    <div className="toasts" role="status" aria-live="polite" data-testid="toast-host">
      {items.map((item) => (
        <div key={item.id} className={`toast ${item.tone}`} data-testid={`toast-${item.tone}`} data-toast-id={item.id}>
          <span className="toast-icon" aria-hidden="true">
            {item.tone === 'error' ? '!' : item.tone === 'warn' ? '!' : 'i'}
          </span>
          <span className="toast-text">{item.text}</span>
          <button
            className="toast-close"
            onClick={() => queue.dismiss(item.id)}
            aria-label="알림 닫기"
            data-testid="toast-close"
          >
            <Icons.close size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}
