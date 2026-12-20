import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { ArrowRight, LogOut } from 'lucide-react';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { AppHeader } from './AppHeader';
import { Modal } from '../../shared/ui/Modal';
import { useToast } from '../../shared/ui/useToast';
import { ACTIVE_ROOM_KEY } from '../../shared/types';
import { setAuthNotice, takeAuthNotice } from '../../shared/authNotice';
import { readAuthorizedRoom, readSessionProfile, browserStorage, saveSession, SESSION_KEY } from '../../shared/session';
import type { RoomEntry, UserProfile } from '../../shared/types';
import { AuthForm, AuthMenu } from '../../features/account/AuthForms';
import type { SinglePlayerMode } from '../../features/single-player/SinglePlayerPage';
import { GuestEntry } from '../../features/account/GuestEntry';
import { transitionAuth } from '../../features/account/authTransition';
import { IdentityPage, LobbyHome, RoomForm } from '../../features/lobby/LobbyPages';
import { RoomInvitation } from '../../features/lobby/RoomInvitation';
import { loadWikiPage } from '../../features/lobby/preloadPages';
import { useLobbyView } from '../../features/lobby/lobbyView';
import { remoteLogout, remoteMarkTutorialSeen, remoteUpdateProfile } from '../../features/account/remoteTransport';
import { remoteActiveRoom } from '../../features/lobby/roomsApi';
import { remoteCurrentProfile } from '../../shared/sessionApi';
import { HttpFailure } from '../../shared/network';
import { hasPreviousView, pushView, replaceView } from '../../shared/viewHistory';
import { readRoomInvite } from '../../shared/roomInviteLink';

const ProfilePage = lazy(() => import('../../features/account/ProfilePage').then(module => ({ default: module.ProfilePage })));
const SettingsPage = lazy(() => import('../../features/account/SettingsPage').then(module => ({ default: module.SettingsPage })));
const FriendsPage = lazy(() => import('../../features/friends/FriendsPage').then(module => ({ default: module.FriendsPage })));
const AboutPage = lazy(() => import('../../features/about/AboutPage').then(module => ({ default: module.AboutPage })));
const WelcomePage = lazy(() => import('../../features/welcome/WelcomePage').then(module => ({ default: module.WelcomePage })));
const WikiPage = lazy(() => loadWikiPage().then(module => ({ default: module.WikiPage })));
const AdminPage = lazy(() => import('../../features/admin/AdminPage').then(module => ({ default: module.AdminPage })));
const ScriptWorkshopPage = lazy(() => import('../../features/scripts/ScriptWorkshopPage').then(module => ({ default: module.ScriptWorkshopPage })));
const LobbyPage3D = lazy(() => import('../../features/lobby3d/LobbyPage3D').then(module => ({ default: module.LobbyPage3D })));
const authPages = ['login', 'signin', 'guest', 'register'] as const;
type AuthPage = typeof authPages[number];
export type AccountPage = AuthPage | 'invite' | 'lobby' | 'lobby-2d' | 'lobby-3d' | 'identity' | 'create' | 'join' | 'profile' | 'settings' | 'friends' | 'scripts' | 'admin' | 'wiki' | 'about' | 'welcome';
const pages: AccountPage[] = [...authPages, 'invite', 'lobby', 'lobby-2d', 'lobby-3d', 'identity', 'create', 'join', 'profile', 'settings', 'friends', 'scripts', 'admin', 'wiki', 'about', 'welcome'];
function isAuthPage(page?: AccountPage): page is AuthPage { return authPages.some(entry => entry === page); }
const protectedPages: AccountPage[] = ['lobby', 'lobby-2d', 'lobby-3d', 'identity', 'create', 'profile', 'settings', 'friends', 'scripts', 'admin', 'wiki', 'welcome'];
function hashPage(): AccountPage | undefined {
  if (readRoomInvite(location.hash) !== undefined) return 'invite';
  const candidate = location.hash.slice(1).split('?')[0]?.split('/')[0] as AccountPage;
  return pages.includes(candidate) ? candidate : undefined;
}
function roomInviteToken() { return readRoomInvite(location.hash) ?? ''; }
function guestTarget(target: AccountPage): AccountPage { return ['invite', 'join', 'create'].includes(target) ? target : 'lobby'; }
function pageHash(target: AccountPage, requestedHash?: string | null): string {
  const raw = location.hash.slice(1);
  const base = raw.split('?')[0] ?? '';
  if (target === 'invite' && readRoomInvite(location.hash) !== undefined) return location.hash;
  if (target === 'wiki' || target === 'settings' || target === 'admin') {
    if (base === target || base.startsWith(`${target}/`)) return `#${raw}`;
    if (requestedHash?.slice(1).split(/[/?]/)[0] === target) return requestedHash;
  }
  return `#${target}`;
}
/** 注册深链上的查询参数；参数名由各准入插件的 descriptor 声明，这里不做假设。 */
function hashInvitationParams(): Record<string, string> | null {
  if (hashPage() !== 'register') return null;
  const query = location.hash.indexOf('?');
  if (query < 0) return null;
  const params: Record<string, string> = {};
  // 同名参数取第一个，与 URLSearchParams.get 的取舍一致。
  for (const [key, value] of new URLSearchParams(location.hash.slice(query + 1))) if (!(key in params)) params[key] = value;
  return Object.keys(params).length > 0 ? params : null;
}

export type HubPage = Extract<AccountPage, 'lobby' | 'lobby-2d' | 'lobby-3d' | 'profile' | 'settings' | 'friends' | 'scripts' | 'admin' | 'wiki' | 'about' | 'welcome'>;
/** 首次登录自动引导：只拦大厅落地页，未读教程的账号进入欢迎页；深链与进行中的对局不打断。 */
function welcomeTarget(target: AccountPage, current: UserProfile): AccountPage {
  if (current.guest) return guestTarget(target);
  if (target !== 'lobby' || current.tutorialSeen !== false) return target;
  if (location.hash.startsWith('#room/') || location.hash.startsWith('#single-player')) return target;
  if (hashInvitationParams() !== null || readAuthorizedRoom()) return target;
  return 'welcome';
}
export function AccountLobby({ onEnterRoom, onPrepareRoom, onNavigateAway, onEnterSinglePlayer, initialPage }: { onEnterRoom: (room: RoomEntry) => void; onPrepareRoom?(): void; onNavigateAway?(): void; onEnterSinglePlayer?(mode: SinglePlayerMode): void; initialPage?: HubPage }) {
  const [profile, setProfile] = useState<UserProfile | null>(readSessionProfile);
  const [checkingSession, setCheckingSession] = useState(true);
  useEffect(() => { if (profile) onPrepareRoom?.(); }, [profile?.id, onPrepareRoom]);
  const [page, setPage] = useState<AccountPage>(() => { const desired = initialPage && initialPage !== 'lobby' ? initialPage : hashPage() ?? initialPage ?? 'lobby'; return protectedPages.includes(desired) && !readSessionProfile() ? 'login' : desired; });
  const [invitationParams, setInvitationParams] = useState(hashInvitationParams);
  const [inviteToken, setInviteToken] = useState(roomInviteToken);
  const [activeRoom, setActiveRoom] = useState<RoomEntry | null>(null);
  const [resumePrompt, setResumePrompt] = useState(false);
  const [logoutStep, setLogoutStep] = useState(0);
  const intendedPage = useRef<AccountPage>(protectedPages.includes(hashPage()!) ? hashPage()! : 'lobby');
  const requestedPageHash = useRef<string | null>(['wiki', 'settings', 'admin'].includes(hashPage() ?? '') ? location.hash : null);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const { notify } = useToast();
  const firstRender = useRef(true);
  const lobbyView = useLobbyView();

  function navigate(next: AccountPage, replace = false) {
    onNavigateAway?.();
    const target = protectedPages.includes(next) && !profile ? 'login' : profile?.guest ? guestTarget(next) : next;
    if (target === 'login' && next !== 'login') intendedPage.current = next;
    if (target === 'identity' && activeRoom) { setResumePrompt(true); return; }
    setInvitationParams(null);
    setInviteToken('');
    setPage(target);
    const state = isAuthPage(target) && isAuthPage(page)
      ? { accountPage: target, authFrom: replace ? history.state?.authFrom : page }
      : { accountPage: target };
    (replace || page === 'invite' ? replaceView : pushView)(state, `#${target}`);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
  function backToMenu() {
    if (history.state?.authFrom === 'login') history.back();
    else navigate('login', true);
  }
  function switchAuthForm(next: 'login' | 'register') {
    // 从账号登录打开注册时，复用已有的登录记录，避免后退时重复显示登录页。
    if (next === 'login' && history.state?.authFrom === 'signin') history.back();
    else transitionAuth(next, () => next === 'login' ? navigate('signin', true) : navigate('register'));
  }
  function authContent(entry: AuthPage) {
    if (entry === 'login') return <AuthMenu onNavigate={navigate} notify={notify} />;
    if (entry === 'guest') return <GuestEntry onBack={backToMenu} onLogin={login} />;
    return <AuthForm registration={entry === 'register'} invitationParams={invitationParams} onLogin={login} notify={notify}
      onBackToMenu={entry === 'signin' || history.state?.authFrom === 'login' ? backToMenu : undefined}
      onNavigate={switchAuthForm} />;
  }
  // 子页面左上角“返回上一页”；直接打开或刷新进来的页没有应用内上一页，退回大厅。
  function goBack() {
    if (hasPreviousView()) history.back();
    else navigate('lobby', true);
  }
  function acceptIdentity(next: UserProfile) {
    if (next.id !== profile?.id) rememberActiveRoom(null);
    saveSession(next); setProfile(next);
  }
  function login(next: UserProfile) {
    const target = welcomeTarget(intendedPage.current, next);
    const view = target === 'lobby' && !next.guest ? lobbyView : target === 'lobby-2d' ? '2d' : target === 'lobby-3d' ? '3d' : null;
    transitionAuth(view === '2d' ? 'clock' : view === '3d' ? 'stars' : 'fade', () => {
      acceptIdentity(next);
      setPage(target);
      replaceView({ accountPage: target }, pageHash(target, requestedPageHash.current));
      window.scrollTo({ top: 0, behavior: 'instant' });
    });
  }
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
    setLogoutStep(0);
    const leave = () => {
      onNavigateAway?.();
      browserStorage()?.removeItem(SESSION_KEY);
      setProfile(null);
      rememberActiveRoom(null);
      setCheckingSession(false);
      if (hashPage() !== 'invite') {
        setPage('login');
        replaceView({ accountPage: 'login' }, '#login');
      }
      if (broadcast) channelRef.current?.postMessage('logout');
    };
    if (revoke && (page === 'lobby-2d' || (page === 'lobby' && lobbyView === '2d'))) transitionAuth('return', leave);
    else leave();
  }
  useEffect(() => {
    let active = true;
    void remoteCurrentProfile(true).then(current => {
      if (!active) return;
      saveSession(current); setProfile(current); setCheckingSession(false);
      if (hashInvitationParams() !== null) notify('当前已登录，如需通过邀请链接注册新账号，请先退出登录。');
      setInvitationParams(null);
      // The loading shell may temporarily route to login before the Cookie is checked.
      // Keep the originally requested protected page even without a local session cache.
      const landing = hashPage();
      const requested = landing === 'invite' || landing === 'join' ? landing
        : initialPage && initialPage !== 'lobby' ? initialPage
        : landing && protectedPages.includes(landing) ? landing : intendedPage.current;
      const target = welcomeTarget(requested, current);
      setPage(target); replaceView({ accountPage: target }, pageHash(target, requestedPageHash.current));
    }).catch(error => {
      if (!active) return;
      if (error instanceof HttpFailure && error.code === 'session-replaced') setAuthNotice(error.message);
      const landing = hashPage();
      if (landing === 'invite') {
        const notice = takeAuthNotice() || (profile ? '登录已失效，请重新登录' : '');
        if (notice) notify(notice, 'info');
      }
      setCheckingSession(false); setProfile(null); browserStorage()?.removeItem(SESSION_KEY);
      setPage(isAuthPage(landing) || landing === 'about' || landing === 'invite' || landing === 'join' ? landing : 'login');
      setInvitationParams(hashInvitationParams());
      if (!(error instanceof HttpFailure && error.status === 401)) notify(error instanceof Error ? error.message : '登录状态无法确认，请重新登录', 'error');
    });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; replaceView({ accountPage: page }, page === 'register' && hashPage() === 'register' ? location.hash : pageHash(page, requestedPageHash.current)); }
    const onPop = () => {
      if (location.hash.startsWith('#room/')) return;
      const next = hashPage() ?? 'lobby';
      const current = readSessionProfile();
      setInvitationParams(hashInvitationParams()); setInviteToken(roomInviteToken());
      if (protectedPages.includes(next) && !current) {
        intendedPage.current = next; setPage('login'); replaceView({ accountPage: 'login' }, '#login');
      } else if (current && (isAuthPage(next) || (current.guest && guestTarget(next) !== next))) {
        if (hashInvitationParams() !== null) notify('当前已登录，如需通过邀请链接注册新账号，请先退出登录。');
        setInvitationParams(null); setPage('lobby'); replaceView({ accountPage: 'lobby' }, '#lobby');
      } else setPage(next);
    };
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
  // `#lobby` is the default landing route; it renders whichever lobby the user prefers. `#lobby-3d` / `#lobby-2d` force a specific one.
  const lobby3D = !profile?.guest && (page === 'lobby-3d' || (page === 'lobby' && lobbyView === '3d'));
  const authPage = isAuthPage(page);
  const clockPage = !profile?.guest && (page === 'lobby-2d' || (page === 'lobby' && !lobby3D));
  return <div className="account-shell">
    {(authPage || page === 'invite' || page === 'join' || (profile && page !== 'welcome' && !lobby3D)) && <AppHeader profile={profile} onHome={() => navigate(!profile ? 'login' : 'lobby')} onProfile={() => navigate('profile')} onSettings={() => navigate('settings')} onFriends={() => navigate('friends')} onAdmin={() => navigate('admin')} onWelcome={() => navigate('welcome')} onLogout={() => setLogoutStep(1)} />}
    <Suspense fallback={<main className="account-main loading-page"><LoadingDots label="正在加载…" fill /></main>}>
      {authPage || clockPage || page === 'invite' ? <LobbyHome profile={clockPage ? profile : null} onNavigate={navigate} onEnterSinglePlayer={onEnterSinglePlayer} activeRoom={activeRoom} onResume={resume}
        authForm={page === 'invite' ? <RoomInvitation key={inviteToken} token={inviteToken} profile={profile} activeRoom={activeRoom} onProfile={acceptIdentity}
          onEnterRoom={enterRoom} onResume={resume} onRefreshActiveRoom={refreshActiveRoom} onManual={() => navigate('join', true)} notify={notify} />
          : authPage && authContent(page)}
      /> : page === 'create' || page === 'join' ? <RoomForm key={page} creating={page === 'create'} profile={profile}
        onNavigate={navigate} onProfile={acceptIdentity} onLogin={() => { intendedPage.current = 'join'; navigate('signin'); }}
        onEnterRoom={enterRoom} onResume={resume} onRefreshActiveRoom={refreshActiveRoom} activeRoom={activeRoom} notify={notify} />
        : page === 'about' ? <AboutPage onBack={goBack} onWelcome={profile ? () => navigate('welcome') : undefined} /> : profile ? <>
        {lobby3D && <Suspense fallback={<main className="loading-screen"><LoadingDots label="正在前往大厅…" /></main>}><LobbyPage3D profile={profile} activeRoom={activeRoom} onNavigate={navigate} onResume={resume} onEnterSimulation={onEnterSinglePlayer} onLogout={() => setLogoutStep(1)} /></Suspense>}
        {page === 'welcome' && <WelcomePage profile={profile} transport={{ updateProfile: remoteUpdateProfile }} onUpdate={updateProfile} notify={notify} locked={profile.tutorialSeen !== true}
          onBack={goBack} onStay={() => finishWelcome('lobby')} />}
        {page === 'admin' && <Suspense fallback={<main className="account-main loading-page"><LoadingDots label="正在读取后台…" fill /></main>}><AdminPage profile={profile} onHome={goBack} /></Suspense>}
        {page === 'identity' && <IdentityPage onNavigate={navigate} onBack={goBack} />}
        {page === 'lobby' && profile.guest && <IdentityPage guest onNavigate={navigate} onBack={goBack} activeRoom={activeRoom} onResume={resume} />}
        {page === 'friends' && <FriendsPage key={profile.id} profile={profile} activeRoom={activeRoom} onHome={goBack} onResume={resume} onEnterRoom={enterRoom} />}
        {page === 'scripts' && <Suspense fallback={<main className="account-main loading-page"><LoadingDots label="正在进入剧本工坊…" fill /></main>}><ScriptWorkshopPage onHome={goBack} /></Suspense>}
        {page === 'wiki' && <Suspense fallback={<main className="account-main loading-page"><LoadingDots label="正在读取钟楼百科…" fill /></main>}><WikiPage onBack={goBack} onHome={() => navigate('lobby')} /></Suspense>}
        {page === 'profile' && <ProfilePage profile={profile} onHome={goBack} onSettings={() => navigate('settings')} activeRoom={activeRoom} onResume={resume} />}
        {page === 'settings' && <SettingsPage profile={profile} transport={{ updateProfile: remoteUpdateProfile }} onUpdate={updateProfile} onHome={goBack} notify={notify} activeRoom={activeRoom} onResume={resume} />}
      </> : null}
    </Suspense>
    {resumePrompt && activeRoom && <Modal title="对局尚未结束" onClose={stayInLobby} footer={<><button type="button" className="button button--ghost" onClick={stayInLobby}>留在大厅</button><button type="button" className="button button--primary" onClick={resume}>返回对局<ArrowRight size={16} /></button></>}><p>你有一场进行中的对局，是否立即返回？</p><p className="muted">{activeRoom.title} · 房间 {activeRoom.id}</p><p className="muted">暂留大厅不会退出房间，随时可重返对局。</p></Modal>}
    {logoutStep > 0 && <Modal title={logoutStep === 2 ? '对局还没结束，确定退出？' : profile?.guest ? '退出游客联机？' : '确认退出登录？'} onClose={() => setLogoutStep(0)} footer={<><button type="button" className="button button--ghost" onClick={() => setLogoutStep(0)}>取消</button><button type="button" className="button button--danger" onClick={() => activeRoom && logoutStep === 1 ? setLogoutStep(2) : logout()}><LogOut size={16} />确认</button></>}>
      {logoutStep === 2 && <p>{!profile?.guest ? '退出后，你在本局中会显示为离线。'
        : activeRoom?.viewer === 'storyteller' ? '你是说书人。如果已经开局，退出会解散房间。'
        : '想保留座位，请留在大厅。'}</p>}
    </Modal>}
  </div>;
}
