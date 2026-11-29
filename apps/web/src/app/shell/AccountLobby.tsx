import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { ArrowRight, LogOut } from 'lucide-react';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import type { SimulationMode } from '@ticktale/protocol';
import { SimulationModePage } from '../../features/single-player/SimulationModePage';
import { AppHeader } from './AppHeader';
import { Modal } from '../../shared/ui/Modal';
import { useToast } from '../../shared/ui/useToast';
import { ACTIVE_ROOM_KEY } from '../../shared/types';
import { setAuthNotice } from '../../shared/authNotice';
import { readAuthorizedRoom, readSessionProfile, browserStorage, saveSession, SESSION_KEY } from '../../shared/session';
import type { RoomEntry, UserProfile } from '../../shared/types';
import { AuthForm } from '../../features/account/AuthForms';
import { ProfilePage } from '../../features/account/ProfilePage';
import { SettingsPage } from '../../features/account/SettingsPage';
import { settingsTabFromHash } from '../../features/account/SettingsNavigation';
import { FriendsPage } from '../../features/friends/FriendsPage';
import { AboutPage } from '../../features/about/AboutPage';
import { WelcomePage } from '../../features/welcome/WelcomePage';
import { IdentityPage, LobbyHome, RoomForm } from '../../features/lobby/LobbyPages';
import { remoteLogout, remoteMarkTutorialSeen, remoteUpdateProfile } from '../../features/account/remoteTransport';
import { remoteActiveRoom } from '../../features/lobby/roomsApi';
import { remoteCurrentProfile } from '../../shared/sessionApi';
import { HttpFailure } from '../../shared/network';
import '../../styles/account.css';

const WikiPage = lazy(() => import('../../features/wiki/WikiPage').then(module => ({ default: module.WikiPage })));
const AdminPage = lazy(() => import('../../features/admin/AdminPage').then(module => ({ default: module.AdminPage })));
const LobbyPage3D = lazy(() => import('../../features/lobby3d/LobbyPage3D').then(module => ({ default: module.LobbyPage3D })));
export type AccountPage = 'login' | 'register' | 'lobby' | 'lobby-3d' | 'identity' | 'create' | 'join' | 'profile' | 'settings' | 'friends' | 'admin' | 'wiki' | 'simulation-modes' | 'about' | 'welcome';
const pages: AccountPage[] = ['login', 'register', 'lobby', 'lobby-3d', 'identity', 'create', 'join', 'profile', 'settings', 'friends', 'admin', 'wiki', 'simulation-modes', 'about', 'welcome'];
const protectedPages: AccountPage[] = ['lobby', 'lobby-3d', 'identity', 'create', 'join', 'profile', 'settings', 'friends', 'admin', 'wiki', 'simulation-modes', 'welcome'];
function hashPage(): AccountPage | undefined { const candidate = location.hash.slice(1).split('?')[0]?.split('/')[0] as AccountPage; return pages.includes(candidate) ? candidate : undefined; }
function pageHash(target: AccountPage, requestedWikiHash?: string | null): string {
  const raw = location.hash.slice(1);
  const base = raw.split('?')[0] ?? '';
  if (target === 'wiki') {
    if (base === 'wiki' || base.startsWith('wiki/')) return `#${raw}`;
    if (requestedWikiHash) return requestedWikiHash;
  }
  return `#${target}`;
}
function hashInvitationCode(): string | null {
  return hashPage() === 'register' ? new URLSearchParams(location.hash.slice(location.hash.indexOf('?') + 1)).get('code') : null;
}

export type HubPage = Extract<AccountPage, 'lobby' | 'lobby-3d' | 'profile' | 'settings' | 'friends' | 'wiki' | 'simulation-modes' | 'about' | 'welcome'>;
/** 首次登录自动引导：只拦大厅落地页，未读教程的账号进入欢迎页；深链与进行中的对局不打断。 */
function welcomeTarget(target: AccountPage, current: UserProfile): AccountPage {
  if (target !== 'lobby' || current.tutorialSeen !== false) return target;
  if (location.hash.startsWith('#room/') || location.hash.startsWith('#single-player')) return target;
  if (hashInvitationCode() !== null || readAuthorizedRoom()) return target;
  return 'welcome';
}
export function AccountLobby({ onEnterRoom, onPrepareRoom, onNavigateAway, onEnterSinglePlayer, initialPage }: { onEnterRoom: (room: RoomEntry) => void; onPrepareRoom?(): void; onNavigateAway?(): void; onEnterSinglePlayer?(mode: SimulationMode): void; initialPage?: HubPage }) {
  const [profile, setProfile] = useState<UserProfile | null>(readSessionProfile);
  const [checkingSession, setCheckingSession] = useState(true);
  useEffect(() => { if (profile) onPrepareRoom?.(); }, [profile?.id, onPrepareRoom]);
  const [page, setPage] = useState<AccountPage>(() => { const desired = initialPage && initialPage !== 'lobby' ? initialPage : hashPage() ?? initialPage ?? 'lobby'; return protectedPages.includes(desired) && !readSessionProfile() ? 'login' : desired; });
  const [invitationCode, setInvitationCode] = useState(hashInvitationCode);
  const [activeRoom, setActiveRoom] = useState<RoomEntry | null>(null);
  const [resumePrompt, setResumePrompt] = useState(false);
  const [logoutStep, setLogoutStep] = useState(0);
  const intendedPage = useRef<AccountPage>(protectedPages.includes(hashPage()!) ? hashPage()! : 'lobby');
  const requestedWikiHash = useRef<string | null>(location.hash.startsWith('#wiki/') ? location.hash : null);
  // 与 requestedWikiHash 同理：首帧 effect 会把 hash 改写成 `#settings`，需在任何 effect 之前记下深链分栏。
  const [requestedSettingsTab, setRequestedSettingsTab] = useState(() => settingsTabFromHash(location.hash));
  const channelRef = useRef<BroadcastChannel | null>(null);
  const { notify, toast } = useToast();
  const firstRender = useRef(true);

  function navigate(next: AccountPage, replace = false) {
    onNavigateAway?.();
    const target = protectedPages.includes(next) && !profile ? 'login' : next;
    if (target === 'login' && next !== 'login') intendedPage.current = next;
    if (target === 'identity' && activeRoom) { setResumePrompt(true); return; }
    if (target !== 'settings') setRequestedSettingsTab(undefined);
    setInvitationCode(null);
    setPage(target);
    history[replace ? 'replaceState' : 'pushState']({ accountPage: target }, '', `#${target}`);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
  function login(next: UserProfile) { saveSession(next); setProfile(next); const target = welcomeTarget(intendedPage.current, next); setPage(target); history.replaceState({ accountPage: target }, '', pageHash(target, requestedWikiHash.current)); }
  function finishWelcome(next: AccountPage) {
    // 只有从页内 CTA 离开才算读完；标记失败不阻挡去向，下次登录会再次提示。
    if (profile && profile.tutorialSeen !== true) void remoteMarkTutorialSeen().then(updateProfile).catch(() => {});
    navigate(next);
  }
  function updateProfile(next: UserProfile) { saveSession(next); setProfile(next); if (activeRoom) { const updated = { ...activeRoom, profile: next }; setActiveRoom(updated); browserStorage()?.setItem(ACTIVE_ROOM_KEY, JSON.stringify(updated)); } }
  function enterRoom(room: RoomEntry) { browserStorage()?.setItem(ACTIVE_ROOM_KEY, JSON.stringify(room)); setActiveRoom(room); onEnterRoom(room); }
  function rememberActiveRoom(room: RoomEntry | null) {
    setActiveRoom(room);
    if (room) browserStorage()?.setItem(ACTIVE_ROOM_KEY, JSON.stringify(room));
    else browserStorage()?.removeItem(ACTIVE_ROOM_KEY);
  }
  /** 服务端是房间归属的权威来源；本地缓存只用于首帧提示。 */
  async function refreshActiveRoom(): Promise<RoomEntry | null> {
    if (!profile) return null;
    try { const room = await remoteActiveRoom(profile); rememberActiveRoom(room); return room; }
    catch (error) {
      if (error instanceof HttpFailure && [401, 403, 404].includes(error.status)) rememberActiveRoom(null);
      return null;
    }
  }
  function stayInLobby() {
    setResumePrompt(false);
    if (page !== 'lobby') navigate('lobby', true);
  }
  function resume() { if (activeRoom && profile && activeRoom.profile.id === profile.id) enterRoom({ ...activeRoom, profile }); else notify('没有可恢复的房间，请重新创建或加入', 'error'); }
  async function logout(broadcast = true, revoke = true) {
    if (revoke && profile) {
      try { await remoteLogout(); } catch (error) { notify(error instanceof Error ? error.message : '退出失败，请重试', 'error'); return; }
    }
    onNavigateAway?.(); browserStorage()?.removeItem(SESSION_KEY); setProfile(null); setActiveRoom(null); setCheckingSession(false); setLogoutStep(0); setPage('login'); history.replaceState({ accountPage: 'login' }, '', '#login'); if (broadcast) channelRef.current?.postMessage('logout');
  }
  useEffect(() => {
    let active = true;
    void remoteCurrentProfile(true).then(current => {
      if (!active) return;
      saveSession(current); setProfile(current); setCheckingSession(false);
      if (hashInvitationCode() !== null) notify('当前已登录，如需通过邀请链接注册新账号，请先退出登录。');
      setInvitationCode(null);
      // The loading shell may temporarily route to login before the Cookie is checked.
      // Keep the originally requested protected page even without a local session cache.
      const target = welcomeTarget(initialPage && initialPage !== 'lobby' ? initialPage : protectedPages.includes(hashPage()!) ? hashPage()! : intendedPage.current, current);
      setPage(target); history.replaceState({ accountPage: target }, '', pageHash(target, requestedWikiHash.current));
    }).catch(error => { if (active) { if (error instanceof HttpFailure && error.code === 'session-replaced') setAuthNotice(error.message); setCheckingSession(false); setProfile(null); browserStorage()?.removeItem(SESSION_KEY); const landing = hashPage(); setPage(landing === 'register' || landing === 'about' ? landing : 'login'); setInvitationCode(hashInvitationCode()); if (!(error instanceof HttpFailure && error.status === 401)) notify(error instanceof Error ? error.message : '登录状态无法确认，请重新登录', 'error'); } });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; history.replaceState({ accountPage: page }, '', page === 'register' && hashPage() === 'register' ? location.hash : pageHash(page, requestedWikiHash.current)); }
    const onPop = () => { if (location.hash.startsWith('#room/')) return; const next = hashPage() ?? 'lobby'; const authenticated = !!readSessionProfile(); setInvitationCode(hashInvitationCode()); if (protectedPages.includes(next) && !authenticated) { intendedPage.current = next; setPage('login'); history.replaceState({ accountPage: 'login' }, '', '#login'); } else if (authenticated && ['login', 'register'].includes(next)) { if (hashInvitationCode() !== null) notify('当前已登录，如需通过邀请链接注册新账号，请先退出登录。'); setInvitationCode(null); setPage('lobby'); history.replaceState({ accountPage: 'lobby' }, '', '#lobby'); } else setPage(next); };
    window.addEventListener('popstate', onPop); window.addEventListener('hashchange', onPop);
    return () => { window.removeEventListener('popstate', onPop); window.removeEventListener('hashchange', onPop); };
  }, []);
  useEffect(() => {
    // A cached profile is only a hint. Fetching protected data before /auth/me
    // resolves can trigger a global logout and erase an invitation deep link.
    if (checkingSession) return;
    if (!profile) { setActiveRoom(null); return; }
    let alive = true;
    setActiveRoom(readAuthorizedRoom());
    void remoteActiveRoom(profile).then(room => {
      if (!alive) return;
      rememberActiveRoom(room);
    }).catch(error => {
      if (!alive) return;
      if ((error instanceof HttpFailure && [401, 403, 404].includes(error.status))) {
        rememberActiveRoom(null);
      }
    });
    return () => { alive = false; };
  }, [profile?.id, checkingSession]);
  useEffect(() => { if (page === 'identity' && activeRoom) setResumePrompt(true); }, [page, activeRoom?.id]);
  useEffect(() => {
    if (typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel('ticktale-auth'); channelRef.current = channel;
      channel.onmessage = event => {
        if (event.data === 'logout') { void logout(false, false); notify('你已在其他标签页登出，请重新登录'); }
        else if (event.data === 'session-replaced') { setAuthNotice('账号已在其他地方登录，请重新登录'); void logout(false, false); }
      };
      return () => channel.close();
    }
  }, []);

  if (checkingSession) return <main className="loading-screen"><LoadingDots label="正在确认登录状态…" /></main>;
  return <div className="account-shell">
    {profile && page !== 'welcome' && page !== 'lobby-3d' && <AppHeader profile={profile} onHome={() => navigate('lobby')} onProfile={() => navigate('profile')} onSettings={() => navigate('settings')} onFriends={() => navigate('friends')} onAdmin={() => navigate('admin')} onWelcome={() => navigate('welcome')} onLogout={() => setLogoutStep(1)} />}
    {page === 'login' || page === 'register' ? <AuthForm key={`${page}:${invitationCode ?? ''}`} registration={page === 'register'} invitationCode={invitationCode} onLogin={login} onNavigate={navigate} notify={notify} /> : page === 'about' ? <AboutPage onBack={() => navigate(profile ? 'lobby' : 'login')} onWelcome={profile ? () => navigate('welcome') : undefined} /> : profile ? <>
      {page === 'lobby' && <LobbyHome profile={profile} onNavigate={navigate} onEnterSinglePlayer={onEnterSinglePlayer ? () => navigate('simulation-modes') : undefined} activeRoom={activeRoom} onResume={resume} />}
      {page === 'lobby-3d' && <Suspense fallback={<main className="loading-screen"><LoadingDots label="正在进入星空大厅…" /></main>}><LobbyPage3D profile={profile} activeRoom={activeRoom} onNavigate={navigate} onResume={resume} onEnterSimulation={onEnterSinglePlayer ? () => navigate('simulation-modes') : undefined} onLogout={() => setLogoutStep(1)} /></Suspense>}
      {page === 'simulation-modes' && onEnterSinglePlayer && <SimulationModePage onBack={() => navigate('lobby')} onSelect={onEnterSinglePlayer} />}
      {page === 'welcome' && <WelcomePage profile={profile} transport={{ updateProfile: remoteUpdateProfile }} onUpdate={updateProfile} notify={notify} locked={profile.tutorialSeen !== true}
        onBack={() => finishWelcome('lobby')} onStart={() => finishWelcome('identity')} onStay={() => finishWelcome('lobby')}
        onWiki={() => finishWelcome('wiki')} onFriends={() => finishWelcome('friends')} onSettings={() => finishWelcome('settings')} />}
      {page === 'admin' && <Suspense fallback={<main className="account-main loading-page"><LoadingDots label="正在读取后台…" fill /></main>}><AdminPage profile={profile} onHome={() => navigate('lobby')} /></Suspense>}
      {page === 'identity' && <IdentityPage onNavigate={navigate} />}
      {page === 'friends' && <FriendsPage key={profile.id} profile={profile} activeRoom={activeRoom} onHome={() => navigate('lobby')} onResume={resume} onEnterRoom={enterRoom} />}
      {page === 'wiki' && <Suspense fallback={<main className="account-main loading-page"><LoadingDots label="正在读取钟楼百科…" fill /></main>}><WikiPage onHome={() => navigate('lobby')} /></Suspense>}
      {(page === 'create' || page === 'join') && <RoomForm key={page} creating={page === 'create'} profile={profile} onNavigate={navigate} onEnterRoom={enterRoom} onResume={resume} onRefreshActiveRoom={refreshActiveRoom} activeRoom={activeRoom} notify={notify} />}
      {page === 'profile' && <ProfilePage profile={profile} onHome={() => navigate('lobby')} onSettings={() => navigate('settings')} activeRoom={activeRoom} onResume={resume} />}
      {page === 'settings' && <SettingsPage profile={profile} transport={{ updateProfile: remoteUpdateProfile }} onUpdate={updateProfile} onHome={() => navigate('lobby')} notify={notify} initialTab={requestedSettingsTab} />}
    </> : null}
    {resumePrompt && activeRoom && <Modal title="对局尚未结束" onClose={stayInLobby} footer={<><button type="button" className="button button--ghost" onClick={stayInLobby}>留在大厅</button><button type="button" className="button button--primary" onClick={resume}>返回对局<ArrowRight size={16} /></button></>}><p>你有一场进行中的对局，是否立即返回？</p><p className="muted">{activeRoom.title} · 房间 {activeRoom.id}</p><p className="muted">暂留大厅不会退出房间，随时可重返对局。</p></Modal>}
    {logoutStep > 0 && <Modal title={logoutStep === 2 ? '确认离开未结束的对局？' : '确认退出登录？'} onClose={() => setLogoutStep(0)} footer={<><button type="button" className="button button--ghost" onClick={() => setLogoutStep(0)}>取消</button><button type="button" className="button button--danger" onClick={() => activeRoom && logoutStep === 1 ? setLogoutStep(2) : logout()}><LogOut size={16} />确认</button></>}><p>{logoutStep === 2 ? '你正在对局中，此时登出将视为离线。确认退出？' : '确认退出当前账号？'}</p></Modal>}
    {toast}
  </div>;
}
