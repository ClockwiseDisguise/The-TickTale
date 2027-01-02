import { useCopy } from '../../shared/i18n';
import { navigateView } from '../../shared/viewHistory';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ChevronDown, CircleUserRound, Info, LogIn, LogOut, MessagesSquare, Settings, ShieldEllipsis, UserRound } from 'lucide-react';
import { DisplaySettingsDialog } from '../../features/account/DisplaySettings';
import { NoticeBell } from '../../features/notices/Notices';
import { FriendEntry } from '../../features/friends/FriendEntry';
import { clearRemarks, useRemarkSync } from '../../features/friends/remarkStore';
import { pendingSummary, useFriendNotifications } from '../../features/friends/useFriendNotifications';
import type { UserProfile } from '../../shared/types';
import { Avatar } from '../../shared/ui/Avatar';

export type AccountMenuProps = {
  profile: UserProfile; onProfile: () => void; onSettings?: () => void; onLogout: () => void; onFeedback?: () => void; onFriends?: () => void; onAdmin?: () => void;
};

type VisitorActions = { onLogin(): void; onAbout(): void };

export function AppHeader({ profile, onHome, visitor, onReturn, returnLabel, notices, ...menu }: Omit<AccountMenuProps, 'profile'> & {
  profile?: UserProfile | null; onHome: () => void;
  visitor?: VisitorActions; onReturn?(): void; returnLabel?: string; notices?: boolean;
}) {
  const { common, nav } = useCopy();
  return <header className="app-header">
    <button type="button" className="brand" onClick={onHome} aria-label={nav.home}>
      <img src="/compact/icon.webp" width="40" height="40" alt="" />
      <span className="brand__wordmark">The TickTale</span>
      <span className="brand__divider" /><span className="brand__subtitle">{common.game}</span>
    </button>
    <div className="app-header__right">
      <span className="header-note">{nav.motto}</span>
      {notices && <NoticeBell />}
      {onReturn ? <button type="button" className="header-auth header-auth--return" onClick={onReturn}>
        <ArrowLeft size={18} strokeWidth={1.6} aria-hidden="true" />{returnLabel ?? common.home}
      </button> : visitor ? <VisitorMenu {...visitor} /> : profile && <AccountMenu key={profile.id} {...menu} profile={profile} />}
    </div>
  </header>;
}

function VisitorMenu({ onLogin, onAbout }: VisitorActions) {
  const { nav, common, t } = useCopy();
  const [displayOpen, setDisplayOpen] = useState(false);
  return <>
    <HeaderMenu name={nav.guest} avatar={<CircleUserRound size={23} strokeWidth={1.55} aria-hidden="true" />}>
      {close => <>
        <button type="button" onClick={() => { close(); onLogin(); }}><LogIn size={17} />{t('登录 / 注册')}</button>
        <button type="button" aria-haspopup="dialog" onClick={() => { close(); setDisplayOpen(true); }}><Settings size={17} />{t('显示设置')}</button>
        <button type="button" onClick={() => { close(); onAbout(); }}><Info size={17} />{common.about}</button>
      </>}
    </HeaderMenu>
    {displayOpen && <DisplaySettingsDialog onClose={() => setDisplayOpen(false)} />}
  </>;
}

function HeaderMenu({ name, avatar, compact, pendingLabel, children }: {
  name: string; avatar: ReactNode; compact?: boolean; pendingLabel?: string;
  children(close: () => void): ReactNode;
}) {
  const { nav } = useCopy();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  function close() {
    setMenuOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (!menuOpen) return;
    const outside = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [menuOpen]);
  return <div className={`account-menu${compact ? ' account-menu--compact' : ''}`} ref={menuRef}>
    <button ref={triggerRef} type="button" className="account-menu__trigger" onClick={() => setMenuOpen(!menuOpen)}
      aria-expanded={menuOpen} aria-controls={menuId} aria-label={[name, nav.menu, pendingLabel].filter(Boolean).join(nav.separator)}>
      <span className="account-menu__avatar">{avatar}</span>
      {!compact && <><span className="account-menu__name" title={name}>{name}</span>
        <ChevronDown size={15} aria-hidden="true" /></>}
    </button>
    {menuOpen && <div id={menuId} className="account-menu__panel">
      <p className="account-menu__label" title={name}>{name}</p>
      {children(close)}
    </div>}
  </div>;
}

export function AccountMenu({ profile, onProfile, onSettings, onLogout, onFeedback, onFriends, onAdmin, compact }: AccountMenuProps & { compact?: boolean }) {
  const { nav } = useCopy();
  const counts = useFriendNotifications(!profile.guest && onFriends ? profile.id : undefined);
  useRemarkSync(profile.guest ? null : profile.id);
  useEffect(() => { if (profile.guest) clearRemarks(); }, [profile.guest]);
  const name = profile.guest ? `${profile.displayName} · ${nav.guest}` : profile.displayName;
  const avatar = <><Avatar profile={profile} />
    {counts.requests + counts.invitations > 0 && <span className="account-menu__dot" aria-hidden="true" />}
  </>;
  return <HeaderMenu name={name} avatar={avatar} compact={compact} pendingLabel={pendingSummary(counts, nav)}>
    {close => <>
      {!profile.guest && <>
        {onFriends && <FriendEntry key={profile.id} counts={counts} onOpen={() => { close(); onFriends(); }} />}
        <button type="button" onClick={() => { close(); onProfile(); }}><UserRound size={17} />{nav.profile}</button>
        <button type="button" onClick={() => { close(); if (onFeedback) onFeedback(); else navigateView({ accountPage: 'feedback' }, '#feedback'); }}><MessagesSquare size={17} />{nav.feedback}</button>
        {onSettings && <button type="button" onClick={() => { close(); onSettings(); }}><Settings size={17} />{nav.settings}</button>}
        {profile.role === 'admin' && <button type="button" onClick={() => { close(); if (onAdmin) onAdmin(); else navigateView({ accountPage: 'admin' }, '#admin'); }}><ShieldEllipsis size={17} />{nav.admin}</button>}
      </>}
      <button type="button" onClick={() => { close(); onLogout(); }}><LogOut size={17} />{profile.guest ? nav.leaveGuest : nav.logout}</button>
    </>}
  </HeaderMenu>;
}
