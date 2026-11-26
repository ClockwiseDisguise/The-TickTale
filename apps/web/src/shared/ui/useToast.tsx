import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

type ToastTone = 'success' | 'error' | 'info';
type Toast = { id: number; message: string; tone: ToastTone; updatedAt: number };
type ToastSnapshot = { queue: readonly Toast[]; outlet?: symbol };
export type Notify = (message: string, tone?: ToastTone) => void;

const emptySnapshot: ToastSnapshot = { queue: [] };
let snapshot = emptySnapshot;
let nextId = 0;
let expiryTimer: number | undefined;
const listeners = new Set<() => void>();
const outlets = new Set<symbol>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function publish(next: ToastSnapshot) {
  snapshot = next;
  listeners.forEach(listener => listener());
}

function expiresAt(toast: Toast) {
  return toast.updatedAt + (toast.tone === 'error' ? 4500 : 2600);
}

function replaceQueue(queue: readonly Toast[]) {
  window.clearTimeout(expiryTimer);
  if (queue.length) {
    const deadline = Math.min(...queue.map(expiresAt));
    expiryTimer = window.setTimeout(() => {
      const now = Date.now();
      replaceQueue(snapshot.queue.filter(item => expiresAt(item) > now));
    }, Math.max(0, deadline - Date.now()));
  }
  publish({ ...snapshot, queue });
}

const notify: Notify = (message, tone = 'info') => {
  const updatedAt = Date.now();
  const current = snapshot.queue.filter(item => expiresAt(item) > updatedAt);
  const duplicate = current.findLast(item => item.message === message && item.tone === tone && updatedAt - item.updatedAt <= 1000);
  if (duplicate) {
    replaceQueue(current.map(item => item.id === duplicate.id ? { ...item, updatedAt } : item));
    return;
  }
  replaceQueue([...current.slice(-1), { id: nextId++, message, tone, updatedAt }]);
};

function ToastViewport({ queue }: { queue: readonly Toast[] }) {
  const [dialog, setDialog] = useState<HTMLDialogElement>();
  const ref = useRef<HTMLDivElement>(null);
  const inTopLayer = !!dialog && typeof HTMLElement.prototype.showPopover === 'function';
  useLayoutEffect(() => {
    const followDialog = () => setDialog(document.activeElement?.closest<HTMLDialogElement>('dialog[open]')
      ?? Array.from(document.querySelectorAll<HTMLDialogElement>('dialog[open]')).at(-1));
    followDialog();
    const observer = new MutationObserver(followDialog);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] });
    document.addEventListener('focusin', followDialog);
    return () => { observer.disconnect(); document.removeEventListener('focusin', followDialog); };
  }, []);

  useLayoutEffect(() => {
    const viewport = ref.current;
    if (!inTopLayer || !viewport?.isConnected || !dialog?.open) return;
    try { viewport.showPopover(); } catch { viewport.removeAttribute('popover'); }
    return () => { if (viewport.isConnected && viewport.matches(':popover-open')) viewport.hidePopover(); };
  }, [dialog, inTopLayer]);

  return createPortal(<div ref={ref} className="toast-viewport" popover={inTopLayer ? 'manual' : undefined}
    role={queue.length ? 'status' : undefined} aria-live="polite" aria-atomic="false">
    {queue.map(item => <div key={item.id} className={`toast-item toast-item--${item.tone}`}>
      <span>{item.message}</span>
      <button type="button" className="icon-button toast-item__dismiss" aria-label={`关闭提示：${item.message}`}
        onClick={() => replaceQueue(snapshot.queue.filter(other => other.id !== item.id))}>
        <X size={16} aria-hidden="true" />
      </button>
    </div>)}
  </div>, dialog ?? document.body);
}

function ToastOutlet() {
  const [id] = useState(() => Symbol());
  const current = useSyncExternalStore(subscribe, () => snapshot, () => emptySnapshot);
  useLayoutEffect(() => {
    outlets.add(id);
    if (!snapshot.outlet) publish({ ...snapshot, outlet: id });
    return () => {
      outlets.delete(id);
      if (snapshot.outlet !== id) return;
      const outlet = outlets.values().next().value;
      if (outlet) publish({ ...snapshot, outlet });
      else {
        window.clearTimeout(expiryTimer);
        publish(emptySnapshot);
      }
    };
  }, [id]);
  return current.outlet === id ? <ToastViewport queue={current.queue} /> : null;
}

export function useToast() {
  return { notify, toast: <ToastOutlet /> };
}
