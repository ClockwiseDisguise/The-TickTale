import { useLayoutEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { useCopy } from '../i18n';
import { animateModalExit } from './modalExit';

export function Modal({ title, headingAction, onClose, children, footer, period, dismissible = true }: {
  title: string; headingAction?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; dismissible?: boolean; period?: 'day' | 'night' | 'theme';
}) {
  const { common } = useCopy();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      if (dialog) animateModalExit(dialog);
      dialog?.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, []);
  return <dialog ref={dialogRef} className="modal" data-period={period} aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); if (dismissible) onClose(); }}
    onClick={event => {
      if (event.target !== event.currentTarget || !dismissible) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
    }}>
    <div className="modal__heading"><h2 id={titleId}>{title}</h2>
      {headingAction}
      {dismissible && <button type="button" className="icon-button" aria-label={common.dismiss} onClick={onClose}><X size={20} /></button>}
    </div>
    <div className="modal__body">{children}</div>
    {footer && <div className="modal__footer">{footer}</div>}
  </dialog>;
}
