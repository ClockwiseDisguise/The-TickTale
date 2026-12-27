import { useEffect, useId, useRef, useState } from 'react';
import { ArrowLeft, BookOpen, ChevronDown, CircleUserRound, LogOut, Megaphone, Settings, ShieldEllipsis, UserRound, X } from 'lucide-react';
import { FriendEntry } from '../../features/friends/FriendEntry';
import { clearRemarks, useRemarkSync } from '../../features/friends/remarkStore';
import { pendingSummary, useFriendNotifications } from '../../features/friends/useFriendNotifications';
import type { UserProfile } from '../../shared/types';
import { Avatar } from '../../shared/ui/Avatar';

export type AccountMenuProps = {
  profile: UserProfile; onProfile: () => void; onSettings?: () => void; onLogout: () => void; onFriends?: () => void; onAdmin?: () => void; onWelcome?: () => void;
};

export function AppHeader({ profile, onHome, onLogin, onReturn, returnLabel, ...menu }: Omit<AccountMenuProps, 'profile'> & {
  profile?: UserProfile | null; onHome: () => void;
  onLogin?(): void; onReturn?(): void; returnLabel?: string;
}) {
  return <header className="app-header">
    <button type="button" className="brand" onClick={onHome} aria-label="The TickTale，返回大厅">
      <img src="/compact/icon.webp" width="40" height="40" alt="" />
      <span className="brand__wordmark">The TickTale</span>
      <span className="brand__divider" /><span className="brand__subtitle">血染钟楼</span>
    </button>
    <div className="app-header__right">
      <span className="header-note">钟声之下，真假难辨。</span>
      {onReturn ? <button type="button" className="header-auth header-auth--return" onClick={onReturn}>
        <ArrowLeft size={18} strokeWidth={1.6} aria-hidden="true" />{returnLabel ?? '返回大厅'}
      </button> : onLogin ? <button type="button" className="header-auth" onClick={onLogin}>
        <CircleUserRound size={21} strokeWidth={1.55} aria-hidden="true" />登录
      </button> : profile && <AccountMenu key={profile.id} {...menu} profile={profile} showBanner />}
    </div>
  </header>;
}

export function AccountMenu({ profile, onProfile, onSettings, onLogout, onFriends, onAdmin, onWelcome, compact, showBanner }: AccountMenuProps & { compact?: boolean; showBanner?: boolean }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const counts = useFriendNotifications(!profile.guest && !!onFriends);
  useRemarkSync(profile.guest ? null : profile.id);
  useEffect(() => { if (profile.guest) clearRemarks(); }, [profile.guest]);
  const name = profile.guest ? `${profile.displayName} · 游客` : profile.displayName;
  const pendingCount = counts.requests + counts.invitations;
  const pendingLabel = pendingSummary(counts);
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
  return <>
    {showBanner && counts.banner && <HeaderBanner accountId={profile.id} {...counts.banner} />}
    <div className={`account-menu${compact ? ' account-menu--compact' : ''}`} ref={menuRef}>
        <button ref={triggerRef} type="button" className="account-menu__trigger" onClick={() => setMenuOpen(!menuOpen)}
          aria-expanded={menuOpen} aria-controls={menuId} aria-label={`${name}，个人菜单${pendingLabel ? `，${pendingLabel}` : ''}`}>
          <span className="account-menu__avatar">
            <Avatar profile={profile} />
            {pendingCount > 0 && <span className="account-menu__dot" aria-hidden="true" />}
          </span>
          {!compact && <><span className="account-menu__name" title={name}>{name}</span>
            <ChevronDown size={15} aria-hidden="true" /></>}
        </button>
        {menuOpen && <div id={menuId} className="account-menu__panel">
          <p className="account-menu__label" title={name}>{name}</p>
          {!profile.guest && <>
          {onFriends && <FriendEntry key={profile.id} counts={counts} onOpen={() => { setMenuOpen(false); onFriends(); }} />}
          <button type="button" onClick={() => { setMenuOpen(false); onProfile(); }}><UserRound size={17} />个人主页</button>
          {onWelcome && <button type="button" onClick={() => { setMenuOpen(false); onWelcome(); }}><BookOpen size={17} />新手向导</button>}
          {onSettings && <button type="button" onClick={() => { setMenuOpen(false); onSettings(); }}><Settings size={17} />设置</button>}
          {profile.role === 'admin' && <button type="button" onClick={() => { setMenuOpen(false); if (onAdmin) onAdmin(); else location.hash = 'admin'; }}><ShieldEllipsis size={17} />后台管理</button>}
          </>}
          <button type="button" onClick={() => { setMenuOpen(false); onLogout(); }}><LogOut size={17} />{profile.guest ? '退出游客' : '登出'}</button>
        </div>}
    </div>
  </>;
}

function lastClosed(key: string) {
  try {
    const value = Number(localStorage.getItem(key));
    return Number.isSafeInteger(value) ? value : 0;
  } catch { return 0; }
}

function HeaderBanner({ accountId, content, updatedAt }: { accountId: string; content: string; updatedAt: number }) {
  const key = `ticktale:banner-closed:${accountId}`;
  const [closed, setClosed] = useState(() => lastClosed(key));
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === key) setClosed(lastClosed(key));
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [key]);
  if (updatedAt <= closed) return null;
  function dismiss() {
    const latest = Math.max(updatedAt, lastClosed(key));
    setClosed(latest);
    try { localStorage.setItem(key, String(latest)); } catch { /* 本地存储不可用时，本次仍可关闭。 */ }
  }
  return <div className="header-banner">
    <Megaphone size={16} aria-hidden="true" />
    <BannerText key={updatedAt} content={content} />
    <button type="button" aria-label="关闭站内提醒" onClick={dismiss}><X size={16} /></button>
  </div>;
}

function BannerText({ content }: { content: string }) {
  const viewport = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const frame = viewport.current!;
    const text = frame.firstElementChild as HTMLElement;
    const measure = () => {
      const overflow = text.offsetWidth - frame.clientWidth;
      frame.classList.toggle('is-scrolling', overflow > 0);
      text.style.setProperty('--banner-shift', `${-overflow}px`);
      text.style.animationDuration = `${Math.max(5, overflow / 32 + 3)}s`;
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    observer.observe(text);
    return () => observer.disconnect();
  }, []);
  return <span ref={viewport} className="header-banner__viewport" role="status" tabIndex={0}>
    <span>{content}</span>
  </span>;
}
