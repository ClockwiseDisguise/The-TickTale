import { useEffect, useRef, useState } from 'react';
import { ArrowRight, LogOut, ShieldCheck } from 'lucide-react';
import { AppHeader, Modal, useToast } from '../../shared/ui';
import { ACTIVE_ROOM_KEY } from '../../shared/types';
import { readAuthorizedRoom, readSessionProfile } from '../../shared/session';
import type { RoomEntry, UserProfile } from '../../shared/types';
import { AuthForm, VerificationPage } from './AuthForms';
import type { AccountPage } from './AuthForms';
import { browserStorage, createDemoTransport, DEMO_PROFILE, DEMO_ROOM, PENDING_KEY, SESSION_DAYS, SESSION_KEY } from './demoTransport';
import type { PendingVerification } from './demoTransport';
import { ProfilePage } from './ProfilePage';
import { IdentityPage, LobbyHome, RoomForm } from '../lobby/LobbyPages';
import '../../styles/account.css';

const pages: AccountPage[] = ['login', 'register', 'verify', 'lobby', 'identity', 'create', 'join', 'profile'];
const protectedPages: AccountPage[] = ['lobby', 'identity', 'create', 'join', 'profile'];
function saveSession(profile: UserProfile) { try { browserStorage()?.setItem(SESSION_KEY, JSON.stringify({ profile, expiresAt: Date.now() + SESSION_DAYS * 86_400_000 })); } catch { /* The current in-memory session remains usable. */ } }
function pendingVerification(): PendingVerification | null { try { return JSON.parse(browserStorage()?.getItem(PENDING_KEY) ?? 'null') as PendingVerification | null; } catch { return null; } }
function hashPage(): AccountPage | undefined { const candidate = location.hash.slice(1).split('?')[0] as AccountPage; return pages.includes(candidate) ? candidate : undefined; }

export function AccountLobby({ onEnterRoom, onPrepareRoom, onNavigateAway, initialPage }: { onEnterRoom: (room: RoomEntry) => void; onPrepareRoom?(): void; onNavigateAway?(): void; initialPage?: 'lobby' | 'profile' }) {
  const [profile, setProfile] = useState<UserProfile | null>(readSessionProfile);
  useEffect(() => { if (profile) onPrepareRoom?.(); }, [profile?.id, onPrepareRoom]);
  const [page, setPage] = useState<AccountPage>(() => { const desired = initialPage === 'profile' ? 'profile' : hashPage() ?? initialPage ?? 'lobby'; return protectedPages.includes(desired) && !readSessionProfile() ? 'login' : readSessionProfile() && ['login', 'register'].includes(desired) ? 'lobby' : desired; });
  const [service] = useState(() => createDemoTransport({ storage: browserStorage() }));
  const [pending, setPending] = useState<PendingVerification | null>(pendingVerification);
  const [activeRoom, setActiveRoom] = useState<RoomEntry | null>(readAuthorizedRoom);
  const [resumePrompt, setResumePrompt] = useState(false);
  const [logoutStep, setLogoutStep] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const [pendingPreview, setPendingPreview] = useState<{ viewer: 'player' | 'storyteller'; scenario: 'night' | 'day' } | null>(null);
  const intendedPage = useRef<AccountPage>(protectedPages.includes(hashPage()!) ? hashPage()! : 'lobby');
  const channelRef = useRef<BroadcastChannel | null>(null);
  const { notify, toast } = useToast();
  const firstRender = useRef(true);

  function navigate(next: AccountPage, replace = false) {
    onNavigateAway?.();
    const target = protectedPages.includes(next) && !profile ? 'login' : next;
    if (target === 'login' && next !== 'login') intendedPage.current = next;
    if (target === 'identity' && activeRoom) { setResumePrompt(true); return; }
    setPage(target);
    history[replace ? 'replaceState' : 'pushState']({ accountPage: target }, '', `#${target}`);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
  function login(next: UserProfile, experience = false) { saveSession(next); setProfile(next); const target = experience ? 'lobby' : intendedPage.current; setPage(target); history.replaceState({ accountPage: target }, '', `#${target}`); notify(experience ? '欢迎来到钟楼，本地演示已开启' : '登录成功', 'success'); }
  function updateProfile(next: UserProfile) { saveSession(next); setProfile(next); if (activeRoom) { const updated = { ...activeRoom, profile: next }; setActiveRoom(updated); browserStorage()?.setItem(ACTIVE_ROOM_KEY, JSON.stringify(updated)); } }
  function showPending(next: PendingVerification) { setPending(next); try { browserStorage()?.setItem(PENDING_KEY, JSON.stringify(next)); } catch { /* Retain the page state in memory. */ } navigate('verify'); }
  function enterRoom(room: RoomEntry) { browserStorage()?.setItem(ACTIVE_ROOM_KEY, JSON.stringify(room)); setActiveRoom(room); onEnterRoom(room); }
  function resume() { if (activeRoom && profile && activeRoom.profile.id === profile.id) enterRoom({ ...activeRoom, profile }); else notify('没有可恢复的房间，请重新创建或加入', 'error'); }
  function preview(viewer: 'player' | 'storyteller', scenario: 'night' | 'day') {
    if (activeRoom && activeRoom.mode !== 'preview') { setPendingPreview({ viewer, scenario }); setResumePrompt(true); return; }
    if (profile) enterRoom({ id: DEMO_ROOM.id, title: DEMO_ROOM.title, viewer, scenario, profile, demo: true, mode: 'preview' });
  }
  async function abandon() {
    if (!profile || leaving) return; setLeaving(true);
    try { await service.abandonRoom(profile.id); browserStorage()?.removeItem(ACTIVE_ROOM_KEY); setActiveRoom(null); setResumePrompt(false); if (pendingPreview) { enterRoom({ id: DEMO_ROOM.id, title: DEMO_ROOM.title, ...pendingPreview, profile, demo: true, mode: 'preview' }); setPendingPreview(null); } else { setPage('identity'); history.pushState({ accountPage: 'identity' }, '', '#identity'); } }
    catch { notify('退出原房间失败，请稍后重试', 'error'); }
    finally { setLeaving(false); }
  }
  function logout(broadcast = true) { onNavigateAway?.(); browserStorage()?.removeItem(SESSION_KEY); setProfile(null); setActiveRoom(null); setLogoutStep(0); setPage('login'); history.replaceState({ accountPage: 'login' }, '', '#login'); if (broadcast) channelRef.current?.postMessage('logout'); }
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; history.replaceState({ accountPage: page }, '', `#${page}`); }
    const onPop = () => { if (location.hash.startsWith('#room/') || location.hash === '#demo' || location.hash.startsWith('#demo/')) return; const next = hashPage() ?? 'lobby'; const authenticated = !!readSessionProfile(); if (protectedPages.includes(next) && !authenticated) { intendedPage.current = next; setPage('login'); history.replaceState({ accountPage: 'login' }, '', '#login'); } else if (authenticated && ['login', 'register'].includes(next)) { setPage('lobby'); history.replaceState({ accountPage: 'lobby' }, '', '#lobby'); } else setPage(next); };
    window.addEventListener('popstate', onPop); window.addEventListener('hashchange', onPop);
    return () => { window.removeEventListener('popstate', onPop); window.removeEventListener('hashchange', onPop); };
  }, []);
  useEffect(() => {
    if (!profile) { setActiveRoom(null); return; }
    let alive = true;
    const authorized = readAuthorizedRoom();
    setActiveRoom(authorized?.profile.id === profile.id ? authorized : null);
    void service.activeRoom(profile.id).then(room => {
      if (!alive) return;
      const saved = readAuthorizedRoom();
      if (saved?.mode === 'preview') return;
      if (room?.profile.id === profile.id) {
        setActiveRoom(saved?.id === room.id ? saved : { ...room, profile });
      } else {
        if (saved?.profile.id === profile.id) browserStorage()?.removeItem(ACTIVE_ROOM_KEY);
        setActiveRoom(null);
      }
    });
    return () => { alive = false; };
  }, [profile?.id, service]);
  useEffect(() => { if (page === 'identity' && activeRoom) setResumePrompt(true); }, [page, activeRoom?.id]);
  useEffect(() => {
    if (typeof BroadcastChannel !== 'undefined') { const channel = new BroadcastChannel('ticktale-auth'); channelRef.current = channel; channel.onmessage = event => { if (event.data === 'logout') { logout(false); notify('你已在其他标签页登出，请重新登录'); } }; return () => channel.close(); }
  }, []);
  useEffect(() => { if (!profile) return; const timer = setInterval(() => { if (!readSessionProfile()) { logout(); notify('登录已过期，请重新登录', 'error'); } }, 60_000); return () => clearInterval(timer); }, [profile?.id]);

  return <div className="account-shell"><div className="live-demo-entry"><a className="button button--secondary" href="#demo">进入五人联机 demo</a></div>
    {profile && <><AppHeader profile={profile} onHome={() => navigate('lobby')} onProfile={() => navigate('profile')} onLogout={() => setLogoutStep(1)} /><div className="demo-ribbon"><ShieldCheck size={13} /><strong>本地演示</strong><span>邮箱、房间与对局均为本地流程，未连接在线服务器。</span></div></>}
    {page === 'login' || page === 'register' ? <AuthForm key={page} registration={page === 'register'} service={service} onLogin={next => login(next)} onPending={showPending} onNavigate={navigate} onExperience={() => login({ ...DEMO_PROFILE }, true)} notify={notify} /> : page === 'verify' ? <VerificationPage pending={pending} service={service} onPending={showPending} onNavigate={navigate} notify={notify} /> : profile ? <>
      {page === 'lobby' && <LobbyHome profile={profile} onNavigate={navigate} onPreview={preview} activeRoom={activeRoom} onResume={resume} notify={notify} />}
      {page === 'identity' && <IdentityPage onNavigate={navigate} />}
      {(page === 'create' || page === 'join') && <RoomForm key={page} creating={page === 'create'} profile={profile} service={service} onNavigate={navigate} onEnterRoom={enterRoom} onResume={resume} notify={notify} />}
      {page === 'profile' && <ProfilePage profile={profile} service={service} onUpdate={updateProfile} onHome={() => navigate('lobby')} activeRoom={activeRoom} onResume={resume} notify={notify} />}
    </> : null}
    {resumePrompt && activeRoom && <Modal title="你的故事还未结束" onClose={() => { setResumePrompt(false); setPendingPreview(null); if (page === 'identity') navigate('lobby'); }} dismissible={!leaving} footer={<><button type="button" className="button button--ghost" disabled={leaving} onClick={() => void abandon()}>{leaving ? '正在退出…' : '放弃并继续'}</button><button type="button" className="button button--primary" disabled={leaving} onClick={resume}>返回对局<ArrowRight size={16} /></button></>}><p>您有一个未结束的对局，是否返回？</p><p className="muted">{activeRoom.title} · 房间 {activeRoom.id}</p><p className="muted">放弃后将退出原房间。你创建的演示房间也会关闭。</p></Modal>}
    {logoutStep > 0 && <Modal title={logoutStep === 2 ? '确认离开未结束的对局？' : '确认退出登录？'} onClose={() => setLogoutStep(0)} footer={<><button type="button" className="button button--ghost" onClick={() => setLogoutStep(0)}>取消</button><button type="button" className="button button--danger" onClick={() => activeRoom && logoutStep === 1 ? setLogoutStep(2) : logout()}><LogOut size={16} />确认</button></>}><p>{logoutStep === 2 ? '您正在游戏中，离开将视为断线。确认离开？' : '退出后，你可以随时重新登录钟楼。'}</p></Modal>}
    {toast}
  </div>;
}
