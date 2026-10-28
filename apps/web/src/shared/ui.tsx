import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Check, ChevronDown, CircleAlert, Info, LogOut, UserRound, X } from 'lucide-react';
import type { UserProfile } from './types';
import { haptic } from './feedback';

export function Field({ label, error, hint, children }: {
  label: string; error?: string; hint?: string; children: ReactNode;
}) {
  return <label className={`field${error ? ' field--error' : ''}`}>
    <span className="field__label">{label}</span>
    {children}
    {error ? <span className="field__error" role="alert">{error}</span>
      : hint ? <span className="field__hint">{hint}</span> : null}
  </label>;
}

export function Modal({ title, onClose, children, footer, dismissible = true }: {
  title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; dismissible?: boolean;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      dialog?.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, []);
  return <dialog ref={dialogRef} className="modal" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); if (dismissible) onClose(); }}
    onClick={event => {
      if (event.target !== event.currentTarget || !dismissible) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
    }}>
    <div className="modal__heading"><h2 id={titleId}>{title}</h2>
      {dismissible && <button type="button" className="icon-button" aria-label="关闭弹窗" onClick={onClose}><X size={20} /></button>}
    </div>
    <div className="modal__body">{children}</div>
    {footer && <div className="modal__footer">{footer}</div>}
  </dialog>;
}

export function EmptyState({ title, description, icon }: { title: string; description?: string; icon?: ReactNode }) {
  return <div className="empty-state">
    {icon && <div className="empty-state__icon" aria-hidden="true">{icon}</div>}
    <h3>{title}</h3>{description && <p>{description}</p>}
  </div>;
}

export function Avatar({ profile, size = 40 }: { profile: Pick<UserProfile, 'displayName' | 'avatar'>; size?: number }) {
  const [failedUrl, setFailedUrl] = useState<string>();
  return <span className="avatar" style={{ width: size, height: size }} aria-hidden="true">
    {profile.avatar && profile.avatar !== failedUrl
      ? <img src={profile.avatar} alt="" onError={() => setFailedUrl(profile.avatar)} />
      : <span>{Array.from(profile.displayName)[0] ?? '客'}</span>}
  </span>;
}

export function AppHeader({ profile, onHome, onProfile, onLogout }: {
  profile?: UserProfile | null; onHome: () => void; onProfile: () => void; onLogout: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  useEffect(() => {
    if (!menuOpen) return;
    const outside = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setMenuOpen(false); triggerRef.current?.focus(); }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [menuOpen]);
  return <header className="app-header">
    <button type="button" className="brand" onClick={onHome} aria-label="The TickTale，返回大厅">
      <img src="/icon.webp" width="40" height="40" alt="" />
      <span className="brand__wordmark">The TickTale</span>
      <span className="brand__divider" /><span className="brand__subtitle">血染钟楼</span>
    </button>
    <div className="app-header__right">
      <span className="header-note">每个故事，都有另一面。</span>
      {profile && <div className="account-menu" ref={menuRef}>
        <button ref={triggerRef} type="button" className="account-menu__trigger" onClick={() => setMenuOpen(!menuOpen)}
          aria-expanded={menuOpen} aria-controls={menuId} aria-label={`${profile.displayName}，个人菜单`}>
          <Avatar profile={profile} /><span className="account-menu__name" title={profile.displayName}>{profile.displayName}</span>
          <ChevronDown size={15} aria-hidden="true" />
        </button>
        {menuOpen && <div id={menuId} className="account-menu__panel">
          <p className="account-menu__label" title={profile.displayName}>{profile.displayName}</p>
          <button type="button" onClick={() => { setMenuOpen(false); onProfile(); }}><UserRound size={17} />个人主页</button>
          <button type="button" onClick={() => { setMenuOpen(false); onLogout(); }}><LogOut size={17} />登出</button>
          <button type="button" className="account-menu__mobile-close" onClick={() => setMenuOpen(false)}>关闭菜单</button>
        </div>}
      </div>}
    </div>
  </header>;
}

export function useToast() {
  const [current, setCurrent] = useState<{ message: string; tone: 'success' | 'error' | 'info'; id: number } | null>(null);
  const timeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const counter = useRef(0);
  useEffect(() => () => clearTimeout(timeout.current), []);
  function notify(message: string, tone: 'success' | 'error' | 'info' = 'info') {
    if (tone !== 'info') haptic(tone);
    clearTimeout(timeout.current);
    setCurrent({ message, tone, id: ++counter.current });
    timeout.current = setTimeout(() => setCurrent(null), tone === 'error' ? 5000 : 3000);
  }
  const toast = <div className="toast-region" aria-live="polite" aria-atomic="true">
    {current && <div className={`toast toast--${current.tone}`} key={current.id} role={current.tone === 'error' ? 'alert' : 'status'}>
      {current.tone === 'success' ? <Check size={19} /> : current.tone === 'error' ? <CircleAlert size={19} /> : <Info size={19} />}
      <span>{current.message}</span>
      <button type="button" className="icon-button" aria-label="关闭提示" onClick={() => setCurrent(null)}><X size={17} /></button>
    </div>}
  </div>;
  return { notify, toast };
}
