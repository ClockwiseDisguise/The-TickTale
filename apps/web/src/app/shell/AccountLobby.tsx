import { errorText, getCopy, useCopy } from '../../shared/i18n';
import { Activity, lazy, Suspense, useEffect, useRef, useState } from 'react';
import { ArrowRight, LogOut } from 'lucide-react';
import { LoadingAnimationContext, LoadingDots } from '../../shared/ui/LoadingDots';
import { LobbyLoading } from '../../features/lobby3d/LobbyLoading';
import { AppHeader } from './AppHeader';
import type { FriendsTab } from '../../features/friends/FriendsPage';
import { LobbyNotice, NoticeProvider } from '../../features/notices/Notices';
import { Modal } from '../../shared/ui/Modal';
import { useToast } from '../../shared/ui/useToast';
import { ACTIVE_ROOM_KEY } from '../../shared/types';
import { setAuthNotice, takeAuthNotice } from '../../shared/authNotice';
import { readAuthorizedRoom, routedRoom, readSessionProfile, browserStorage, saveSession, SESSION_KEY } from '../../shared/session';
import type { RoomEntry, UserProfile } from '../../shared/types';
import { AuthForm } from '../../features/account/AuthForms';
import type { SinglePlayerMode } from '../../features/single-player/SinglePlayerPage';
import { transitionAuth } from '../../features/account/authTransition';
import { IdentityPage, LobbyHome, RoomForm } from '../../features/lobby/LobbyPages';
import { RoomInvitation } from '../../features/lobby/RoomInvitation';
import { loadWikiPage } from '../../features/lobby/preloadPages';
import { useLobbyView } from '../../features/lobby/lobbyView';
import { remoteLogout, remoteMarkTutorialSeen, remoteUpdateProfile } from '../../features/account/remoteTransport';
import { remoteActiveRoom } from '../../features/lobby/roomsApi';
import { remoteCurrentProfile } from '../../shared/sessionApi';
import { HttpFailure } from '../../shared/network';
import { backView, pushView, replaceView, resetView, subscribeView } from '../../shared/viewHistory';
import { roleFeedbackHash } from '../../features/feedback/feedbackLinks';
import { readRoomInvite } from '../../shared/roomInviteLink';

const ProfilePage = lazy(() => import('../../features/account/ProfilePage').then(module => ({ default: module.ProfilePage })));
const SettingsPage = lazy(() => import('../../features/account/SettingsPage').then(module => ({ default: module.SettingsPage })));
const FeedbackSquare = lazy(() => import('../../features/feedback/FeedbackSquare').then(module => ({ default: module.FeedbackSquare })));
const FriendsPage = lazy(() => import('../../features/friends/FriendsPage').then(module => ({ default: module.FriendsPage })));
const AboutPage = lazy(() => import('../../features/about/AboutPage').then(module => ({ default: module.AboutPage })));
const WelcomePage = lazy(() => import('../../features/welcome/WelcomePage').then(module => ({ default: module.WelcomePage })));
const WikiPage = lazy(() => loadWikiPage().then(module => ({ default: module.WikiPage })));
const AdminPage = lazy(() => import('../../features/admin/AdminPage').then(module => ({ default: module.AdminPage })));
const ScriptWorkshopPage = lazy(() => import('../../features/scripts/ScriptWorkshopPage').then(module => ({ default: module.ScriptWorkshopPage })));
const LobbyPage3D = lazy(() => import('../../features/lobby3d/LobbyPage3D').then(module => ({ default: module.LobbyPage3D })));
const authPages = ['login', 'register'] as const;
type AuthPage = typeof authPages[number];
export type AccountPage = AuthPage | 'invite' | 'lobby' | 'lobby-2d' | 'lobby-3d' | 'identity' | 'create' | 'join' | 'profile' | 'settings' | 'feedback' | 'friends' | 'scripts' | 'admin' | 'wiki' | 'about' | 'welcome';
const pages: AccountPage[] = [...authPages, 'invite', 'lobby', 'lobby-2d', 'lobby-3d', 'identity', 'create', 'join', 'profile', 'settings', 'feedback', 'friends', 'scripts', 'admin', 'wiki', 'about', 'welcome'];
function isAuthPage(page?: AccountPage): page is AuthPage { return authPages.some(entry => entry === page); }
const protectedPages: AccountPage[] = ['lobby-3d', 'profile', 'settings', 'feedback', 'friends', 'admin', 'welcome'];
function needsLogin(page: AccountPage, profile: UserProfile | null) {
  return protectedPages.includes(page) && (!profile || profile.guest);
}
// 认证条目只持久化应用内目标，不保存注册参数、邀请令牌或输入内容。
function authDestination() {
  const path = history.state?.authTarget;
  if (!isAuthPage(hashPage()) || typeof path !== 'string') return;
  const page = path.slice(1).split('/')[0] as AccountPage;
  if (!pages.includes(page) || isAuthPage(page) || page === 'invite') return;
  if (path !== '#' + page && path !== roleFeedbackHash && !/^#(?:wiki|admin|settings)[/][a-zA-Z0-9_-]+(?:[/][a-zA-Z0-9_-]+)?$/.test(path)) return;
  return { page, path, back: history.state?.authBack === true };
}
function hashPage(): AccountPage | undefined {
  if (readRoomInvite(location.hash) !== undefined) return 'invite';
  const candidate = location.hash.slice(1).split('?')[0]?.split('/')[0] as AccountPage;
  return pages.includes(candidate) ? candidate : undefined;
}
function roomInviteToken() { return readRoomInvite(location.hash) ?? ''; }
function pageHash(target: AccountPage, requestedHash?: string | null): string {
  const raw = location.hash.slice(1);
  const base = raw.split('?')[0] ?? '';
  if (target === 'feedback' && (location.hash === roleFeedbackHash || requestedHash === roleFeedbackHash)) return roleFeedbackHash;
  if (target === 'invite' && readRoomInvite(location.hash) !== undefined) return location.hash;
  if (target === 'lobby' && /^#notices(?:\/|$)/u.test(location.hash)) return location.hash;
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

/** 首次登录自动引导：只拦大厅落地页，未读教程的账号进入欢迎页；深链与进行中的对局不打断。 */
function welcomeTarget(target: AccountPage, current: UserProfile): AccountPage {
  if (current.guest) return needsLogin(target, current) ? 'login' : target;
  if (target !== 'lobby' || current.tutorialSeen !== false) return target;
  if (location.hash.startsWith('#room/') || location.hash.startsWith('#single-player') || /^#notices(?:\/|$)/u.test(location.hash)) return target;
  if (hashInvitationParams() !== null || readAuthorizedRoom()) return target;
  return 'welcome';
}
export function AccountLobby({ onEnterRoom, onPrepareRoom, onNavigateAway, onEnterSinglePlayer }: { onEnterRoom: (room: RoomEntry) => void; onPrepareRoom?(): void; onNavigateAway?(): void; onEnterSinglePlayer?(mode: SinglePlayerMode): void; }) {
  const { nav, common } = useCopy();
  const [profile, setProfile] = useState<UserProfile | null>(readSessionProfile);
  const [checkingSession, setCheckingSession] = useState(true);
  useEffect(() => { if (profile) onPrepareRoom?.(); }, [profile?.id, onPrepareRoom]);
  const [page, setPage] = useState<AccountPage>(() => {
    const desired = hashPage() ?? 'lobby';
    return needsLogin(desired, profile) ? 'login' : desired;
  });
  const [invitationParams, setInvitationParams] = useState(hashInvitationParams);
  const [inviteToken, setInviteToken] = useState(roomInviteToken);
  const [activeRoom, setActiveRoom] = useState<RoomEntry | null>(null);
  const [resumePrompt, setResumePrompt] = useState(false);
  const [logoutStep, setLogoutStep] = useState(0);
  const [restored] = useState(authDestination);
  const intendedPage = useRef<AccountPage>(restored?.page ?? (protectedPages.includes(hashPage()!) ? hashPage()! : 'lobby'));
  const returnPage = useRef<AccountPage | null>(restored?.back ? restored.page : null);
  const account = profile?.guest ? null : profile;
  const [friendsTab, setFriendsTab] = useState<FriendsTab>('friends');
  useEffect(() => { if (page !== 'friends') setFriendsTab('friends'); }, [page]);
  const requestedPageHash = useRef<string | null>(restored?.path ?? (['wiki', 'settings', 'admin', 'feedback'].includes(hashPage() ?? '') ? location.hash : null));
  const channelRef = useRef<BroadcastChannel | null>(null);
  const { notify } = useToast();
  const firstRender = useRef(true);
  const lobbyView = useLobbyView();

  function viewState(target: AccountPage) {
    if (!isAuthPage(target)) return { accountPage: target };
    const path = pageHash(intendedPage.current, requestedPageHash.current).split('?')[0];
    return { accountPage: target, authTarget: path, authBack: !!returnPage.current };
  }
  function navigate(next: AccountPage, replace = false) {
    onNavigateAway?.();
    const target = needsLogin(next, profile) ? 'login' : next;
    if (target === 'login' && next !== 'login') intendedPage.current = next;
    if (target === 'identity' && activeRoom) { setResumePrompt(true); return; }
    setInvitationParams(null);
    setInviteToken('');
    setPage(target);
    // 选择入口和填表共用同一条记录，成功入房后也替换它。
    const roomForm = page === 'identity' && (target === 'create' || target === 'join');
    (replace || roomForm || page === 'invite' ? replaceView : pushView)(viewState(target), `#${target}`);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
  function openLogin() {
    if (profile?.guest && activeRoom) { setResumePrompt(true); return; }
    returnPage.current = intendedPage.current = page;
    requestedPageHash.current = page === 'wiki' ? location.hash : null;
    transitionAuth(page === 'lobby' || page === 'lobby-2d' ? 'return' : 'fade', () => navigate('login'));
  }
  function returnFromAuth(target: AccountPage) {
    const back = target === returnPage.current;
    returnPage.current = null;
    intendedPage.current = 'lobby';
    setPage(target);
    const fallback = () => replaceView({ accountPage: target }, pageHash(target, requestedPageHash.current));
    if (back) backView(fallback, target);
    else fallback();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
  function cancelLogin() {
    const back = returnPage.current ?? 'lobby';
    transitionAuth(back === 'lobby' || back === 'lobby-2d' ? 'clock' : 'fade', () => returnFromAuth(back));
  }
  function authContent(entry: AuthPage) {
    return <AuthForm registration={entry === 'register'} invitationParams={invitationParams} onLogin={login} notify={notify}
      onNavigate={next => transitionAuth(next, () => navigate(next, true))} />;
  }
  function goBack() {
    backView(() => navigate('lobby', true));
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
      returnFromAuth(target);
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
    if (page === 'identity') navigate('lobby', true);
  }
  function resume() { if (activeRoom && profile && activeRoom.profile.id === profile.id) enterRoom({ ...activeRoom, profile }); else notify(getCopy().nav.noRoom, 'error'); }
  async function logout(broadcast = true, revoke = true) {
    if (revoke && profile) {
      try { await remoteLogout(); } catch (error) { notify(error instanceof Error ? errorText(error) : getCopy().nav.logoutFailed, 'error'); return; }
    }
    setLogoutStep(0);
    const leave = () => {
      onNavigateAway?.();
      browserStorage()?.removeItem(SESSION_KEY);
      setProfile(null);
      rememberActiveRoom(null);
      setCheckingSession(false);
      if (hashPage() !== 'invite') {
        setPage('lobby');
        intendedPage.current = 'lobby';
        returnPage.current = null;
        resetView();
      }
      if (broadcast) channelRef.current?.postMessage('logout');
    };
    if (revoke && page !== 'lobby' && page !== 'lobby-2d') transitionAuth('fade', leave);
    else leave();
  }
  useEffect(() => {
    let active = true;
    void remoteCurrentProfile(true).then(current => {
      if (!active) return;
      saveSession(current); setProfile(current); setCheckingSession(false);
      const landing = hashPage() ?? 'lobby';
      if (!current.guest && hashInvitationParams() !== null) notify(getCopy().nav.loggedIn);
      if (!current.guest) setInvitationParams(null);
      const requested = isAuthPage(landing) && !current.guest ? intendedPage.current : landing;
      const target = welcomeTarget(requested, current);
      setPage(target);
      replaceView(viewState(target), target === 'register' ? location.hash : pageHash(target, requestedPageHash.current));
    }).catch(error => {
      if (!active) return;
      if (error instanceof HttpFailure && error.code === 'session-replaced') setAuthNotice(errorText(error));
      const landing = hashPage() ?? 'lobby';
      const target = needsLogin(landing, null) ? 'login' : landing;
      if (!isAuthPage(target)) {
        const notice = takeAuthNotice() || (profile ? getCopy().nav.expired : '');
        if (notice) notify(notice, 'info');
      }
      setCheckingSession(false); setProfile(null); browserStorage()?.removeItem(SESSION_KEY);
      setPage(target);
      if (target === 'login' && landing !== 'login') replaceView(viewState(target), '#login');
      setInvitationParams(hashInvitationParams());
      if (!(error instanceof HttpFailure && error.status === 401)) notify(error instanceof Error ? errorText(error) : getCopy().nav.checkFailed, 'error');
    });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; replaceView(viewState(page), page === 'register' && hashPage() === 'register' ? location.hash : pageHash(page, requestedPageHash.current)); }
    const onPop = () => {
      if (routedRoom()) return;
      const next = hashPage() ?? 'lobby';
      const current = readSessionProfile();
      setInvitationParams(hashInvitationParams()); setInviteToken(roomInviteToken());
      const destination = authDestination();
      returnPage.current = destination?.back ? destination.page : null;
      if (isAuthPage(next)) {
        intendedPage.current = destination?.page ?? 'lobby';
        requestedPageHash.current = destination?.path ?? null;
      }
      if (needsLogin(next, current)) {
        requestedPageHash.current = location.hash;
        intendedPage.current = next; setPage('login'); replaceView(viewState('login'), '#login');
      } else if (current && !current.guest && isAuthPage(next)) {
        if (hashInvitationParams() !== null) notify(getCopy().nav.loggedIn);
        setInvitationParams(null); setPage('lobby'); replaceView({ accountPage: 'lobby' }, '#lobby');
      } else setPage(next);
    };
    return subscribeView(onPop);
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
        if (event.data === 'logout') { void logout(false, false); notify(getCopy().nav.signedOut); }
        else if (event.data === 'session-replaced') { notify(getCopy().nav.replaced, 'info'); void logout(false, false); }
      };
      return () => channel.close();
    }
  }, []);

  if (checkingSession) return <main className="loading-screen"><LoadingDots label={nav.checking} /></main>;
  // `#lobby` is the default landing route; it renders whichever lobby the user prefers. `#lobby-3d` / `#lobby-2d` force a specific one.
  const lobby3D = !!account && (page === 'lobby-3d' || (page === 'lobby' && lobbyView === '3d'));
  const authPage = isAuthPage(page);
  // 从开房、加入或工坊进入登录时，只暂时隐藏原页面。密钥等输入不写入浏览器存储。
  const formPage = authPage ? returnPage.current : page;
  const clockPage = page === 'lobby-2d' || (page === 'lobby' && !lobby3D);
  const loginEntry = !account && !authPage && !['invite', 'create', 'join'].includes(page);
  const singlePlayer = !account && onEnterSinglePlayer ? (mode: SinglePlayerMode) => {
    if (mode === 'live-storytelling') window.location.assign('/storyteller/');
    else onEnterSinglePlayer(mode);
  } : onEnterSinglePlayer;
  return <LoadingAnimationContext value={account?.loadingAnimation}><NoticeProvider accountId={account?.id} publicLinks onPending={account ? tab => {
    setFriendsTab(tab);
    if (page !== 'friends') navigate('friends');
  } : undefined}><div className="account-shell">
    {page !== 'welcome' && !lobby3D && <AppHeader notices profile={account} onHome={() => navigate('lobby')}
      visitor={loginEntry ? { onLogin: openLogin, onAbout: () => { if (page !== 'about') navigate('about'); } } : undefined}
      onReturn={authPage ? cancelLogin : undefined}
      returnLabel={!returnPage.current || returnPage.current === 'lobby' || returnPage.current === 'lobby-2d' ? common.home : common.backToPage}
      onProfile={() => navigate('profile')} onSettings={() => navigate('settings')} onFeedback={() => { if (page !== 'feedback') navigate('feedback'); }} onFriends={() => navigate('friends')} onAdmin={() => navigate('admin')} onLogout={() => setLogoutStep(1)} />}
    {(authPage || page === 'invite') && <LobbyNotice />}
    <Suspense fallback={<main className="account-main loading-page"><LoadingDots label={common.loading} fill /></main>}>
      {authPage || clockPage || page === 'invite' ? <LobbyHome profile={clockPage ? account : null} publicLobby={clockPage && !account} onNavigate={navigate} onEnterSinglePlayer={singlePlayer} activeRoom={activeRoom} onResume={resume}
        authForm={page === 'invite' ? <RoomInvitation key={inviteToken} token={inviteToken} profile={profile} activeRoom={activeRoom} onProfile={acceptIdentity}
          onEnterRoom={enterRoom} onResume={resume} onRefreshActiveRoom={refreshActiveRoom} onManual={() => navigate('join', true)} notify={notify} />
          : authPage && authContent(page)}
      /> : page === 'about' ? <AboutPage onBack={goBack} onWelcome={account ? () => navigate('welcome') : undefined} /> : <>
        {lobby3D && account && <Suspense fallback={<main className="loading-screen"><LobbyLoading progress={0} /></main>}><LobbyPage3D profile={account} activeRoom={activeRoom} onNavigate={navigate} onResume={resume} onEnterSimulation={onEnterSinglePlayer} onLogout={() => setLogoutStep(1)} /></Suspense>}
        {page === 'welcome' && account && <WelcomePage profile={account} transport={{ updateProfile: remoteUpdateProfile }} onUpdate={updateProfile} notify={notify} locked={account.tutorialSeen !== true}
          onBack={goBack} onStay={() => finishWelcome('lobby')} />}
        {page === 'admin' && account && <Suspense fallback={<main className="account-main loading-page"><LoadingDots label={nav.loadAdmin} fill /></main>}><AdminPage profile={account} onHome={goBack} /></Suspense>}
        {page === 'identity' && <IdentityPage guest={!account} guestName={profile?.guest ? profile.displayName : undefined} onLogout={() => setLogoutStep(1)} onNavigate={navigate} onBack={goBack} activeRoom={activeRoom} onResume={resume} />}
        {page === 'feedback' && account && <FeedbackSquare key={account.id} admin={account.role === 'admin'} onHome={goBack} />}
        {page === 'friends' && account && <FriendsPage key={account.id} profile={account} tab={friendsTab} onTabChange={setFriendsTab} activeRoom={activeRoom} onHome={goBack} onResume={resume} onEnterRoom={enterRoom} />}
        {page === 'wiki' && <Suspense fallback={<main className="account-main loading-page"><LoadingDots label={nav.loadWiki} fill /></main>}><WikiPage onBack={goBack} onHome={() => navigate('lobby')} /></Suspense>}
        {page === 'profile' && account && <ProfilePage profile={account} onHome={goBack} onSettings={() => navigate('settings')} activeRoom={activeRoom} onResume={resume} />}
        {page === 'settings' && account && <SettingsPage profile={account} transport={{ updateProfile: remoteUpdateProfile }} onUpdate={updateProfile} onHome={goBack} notify={notify} activeRoom={activeRoom} onResume={resume} />}
      </>}
      <Activity mode={authPage ? 'hidden' : 'visible'}>
        {(formPage === 'create' || formPage === 'join') && <RoomForm key={formPage} creating={formPage === 'create'} profile={profile}
          onNavigate={next => navigate(next, true)} onProfile={acceptIdentity} onLogin={openLogin}
          onEnterRoom={enterRoom} onResume={resume} onRefreshActiveRoom={refreshActiveRoom} activeRoom={activeRoom} notify={notify} />}
        {formPage === 'scripts' && <Suspense fallback={<main className="account-main loading-page"><LoadingDots label={nav.loadScripts} fill /></main>}>
          <ScriptWorkshopPage guest={!account} admin={account?.role === 'admin'} accountId={account?.id} onLogin={openLogin} onHome={goBack} />
        </Suspense>}
      </Activity>
    </Suspense>
    {resumePrompt && activeRoom && <Modal title={nav.resumeTitle} onClose={stayInLobby} footer={<><button type="button" className="button button--ghost" onClick={stayInLobby}>{clockPage || page === 'identity' ? nav.stay : nav.later}</button><button type="button" className="button button--primary" onClick={resume}>{nav.resume}<ArrowRight size={16} /></button></>}><p>{nav.resumeQuestion}</p><p className="muted">{activeRoom.title} · {common.roomId(activeRoom.id)}</p><p className="muted">{profile?.guest ? nav.guestResume : nav.accountResume}</p></Modal>}
    {logoutStep > 0 && <Modal title={logoutStep === 2 ? nav.leaveGame : profile?.guest ? nav.exitGuest : nav.logoutTitle} onClose={() => setLogoutStep(0)} footer={<><button type="button" className="button button--ghost" onClick={() => setLogoutStep(0)}>{common.cancel}</button><button type="button" className="button button--danger" onClick={() => activeRoom && logoutStep === 1 ? setLogoutStep(2) : logout()}><LogOut size={16} />{common.confirm}</button></>}>
      {logoutStep === 2 && <p>{!profile?.guest ? nav.offline
        : activeRoom?.viewer === 'storyteller' ? nav.closeWarning
        : nav.keepSeat}</p>}
    </Modal>}
  </div></NoticeProvider></LoadingAnimationContext>;
}
