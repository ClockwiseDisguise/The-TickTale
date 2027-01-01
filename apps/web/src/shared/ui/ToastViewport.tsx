import { useCopy } from '../i18n';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { CircleAlert, CircleCheck, Info } from 'lucide-react';
import { getToasts, pauseToast, resumeToast, subscribeToasts } from './useToast';
import './toast.css';

/** 单个全局出口；移入当前原生 dialog 的子树，保证可见并正确播报。 */
export function ToastViewport() {
  const { t } = useCopy();
  const entries = useSyncExternalStore(subscribeToasts, getToasts, getToasts);
  const [target, setTarget] = useState<Element>(() => document.body);
  const viewport = useRef<HTMLDivElement>(null);
  const supportsPopover = typeof HTMLElement.prototype.showPopover === 'function';

  useLayoutEffect(() => {
    const update = () => {
      const dialogs = document.querySelectorAll('dialog[open]:not([data-modal-exit])');
      setTarget(dialogs[dialogs.length - 1] ?? document.body);
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'data-modal-exit'] });
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const element = viewport.current;
    // 保存成功可能同批关闭 dialog；等观察器切回有效宿主后再进入顶层。
    if (!element?.isConnected || !supportsPopover || !entries.length) return;
    if (!element.matches(':popover-open')) element.showPopover();
  }, [entries, target, supportsPopover]);

  useEffect(() => {
    const visibility = () => {
      for (const entry of getToasts()) {
        if (document.hidden) pauseToast(entry.id, 'hidden'); else resumeToast(entry.id, 'hidden');
      }
    };
    visibility();
    document.addEventListener('visibilitychange', visibility);
    return () => document.removeEventListener('visibilitychange', visibility);
  }, []);

  if (!entries.length) return null;
  return createPortal(<div ref={viewport} className="toast-viewport" aria-label={t('通知')} popover={supportsPopover ? 'manual' : undefined}>
    {entries.map(entry => {
      const Icon = entry.tone === 'success' ? CircleCheck : entry.tone === 'error' ? CircleAlert : Info;
      return <div key={entry.id} className="toast-slot" data-exiting={entry.exiting || undefined}>
        <div className={`toast toast--${entry.tone}`} aria-hidden={entry.exiting || undefined}>
          <Icon className="toast__icon" size={19} strokeWidth={1.7} aria-hidden="true" />
          <p role={entry.tone === 'error' ? 'alert' : 'status'} aria-atomic="true">{entry.message}</p>
        </div>
      </div>;
    })}
  </div>, target);
}
