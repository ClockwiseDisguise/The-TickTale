import { navigateView } from '../../shared/viewHistory';
import { useEffect, useId, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, CircleUserRound, LogOut, MessagesSquare, Settings, ShieldEllipsis, UserRound } from 'lucide-react';
import { NoticeBell } from '../../features/notices/Notices';
import { FriendEntry } from '../../features/friends/FriendEntry';
import { clearRemarks, useRemarkSync } from '../../features/friends/remarkStore';
import { pendingSummary, useFriendNotifications } from '../../features/friends/useFriendNotifications';
import type { UserProfile } from '../../shared/types';
import { Avatar } from '../../shared/ui/Avatar';

export type AccountMenuProps = {
  profile: UserProfile; onProfile: () => void; onSettings?: () => void; onLogout: () => void; onFeedback?: () => void; onFriends?: () => void; onAdmin?: () => void;
};

export function AppHeader({ profile, onHome, onLogin, onReturn, returnLabel, notices, ...menu }: Omit<AccountMenuProps, 'profile'> & {
  profile?: UserProfile | null; onHome: () => void;
  onLogin?(): void; onReturn?(): void; returnLabel?: string; notices?: boolean;
}) {
  return <header className="app-header">
    <button type="button" className="brand" onClick={onHome} aria-label="The TickTale，返回大厅">
      <img src="/compact/icon.webp" width="40" height="40" alt="" />
      <span className="brand__wordmark">The TickTale</span>
      <span className="brand__divider" /><span className="brand__subtitle">血染钟楼</span>
    </button>
    <div className="app-header__right">
      <span className="header-note">钟声之下，真假难辨。</span>
      {notices && <NoticeBell />}
      {onReturn ? <button type="button" className="header-auth header-auth--return" onClick={onReturn}>
        <ArrowLeft size={18} strokeWidth={1.6} aria-hidden="true" />{returnLabel ?? '返回大厅'}
      </button> : onLogin ? <button type="button" className="header-auth" onClick={onLogin}>
        <CircleUserRound size={21} strokeWidth={1.55} aria-hidden="true" />登录
      </button> : profile && <AccountMenu key={profile.id} {...menu} profile={profile} />}
    </div>
  </header>;
}

export function AccountMenu({ profile, onProfile, onSettings, onLogout, onFeedback, onFriends, onAdmin, compact }: AccountMenuProps & { compact?: boolean }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const counts = useFriendNotifications(!profile.guest && onFriends ? profile.id : undefined);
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
  return <div className={`account-menu${compact ? ' account-menu--compact' : ''}`} ref={menuRef}>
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
          <button type="button" onClick={() => { setMenuOpen(false); if (onFeedback) onFeedback(); else navigateView({ accountPage: 'feedback' }, '#feedback'); }}><MessagesSquare size={17} />反馈广场</button>
          {onSettings && <button type="button" onClick={() => { setMenuOpen(false); onSettings(); }}><Settings size={17} />设置</button>}
          {profile.role === 'admin' && <button type="button" onClick={() => { setMenuOpen(false); if (onAdmin) onAdmin(); else navigateView({ accountPage: 'admin' }, '#admin'); }}><ShieldEllipsis size={17} />后台管理</button>}
          </>}
          <button type="button" onClick={() => { setMenuOpen(false); onLogout(); }}><LogOut size={17} />{profile.guest ? '退出游客' : '登出'}</button>
        </div>}
    </div>;
}
