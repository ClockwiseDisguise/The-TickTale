import { Component, Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { LoadingDots } from '../shared/ui/LoadingDots';
import type { ErrorInfo, ReactNode } from 'react';
import { ACTIVE_ROOM_KEY } from '../shared/types';
import { readAuthorizedRoom, readSessionProfile, SESSION_KEY } from '../shared/session';
import type { RoomEntry } from '../shared/types';
import { installInteractionFeedback } from '../shared/feedback';
import { installMobileInput } from '../shared/mobileInput';
import { pushView, replaceView } from '../shared/viewHistory';
import { readRoomInvite } from '../shared/roomInviteLink';
import { setAuthNotice } from '../shared/authNotice';
import { prefersReducedMotion } from '../shared/motionPreference';
import { notify } from '../shared/ui/useToast';
import { ToastViewport } from '../shared/ui/ToastViewport';
import { remoteLogout } from '../features/account/remoteTransport';
import { MascotLayer } from '../features/live2d/MascotLayer';
import { NoticeProvider, RoomNotice } from '../features/notices/Notices';
import { checkRemoteRoom } from '../features/lobby/roomsApi';
import { SinglePlayerPage, type SinglePlayerMode } from '../features/single-player/SinglePlayerPage';
import { HttpFailure, setUnauthorizedHandler } from '../shared/network';
import type { HubPage } from './shell/AccountLobby';

const AccountLobby = lazy(() => import('./shell/AccountLobby').then(module => ({ default: module.AccountLobby })));
const loadGameRoom = () => import('../features/game/GameRoom');
const GameRoom = lazy(() => loadGameRoom().then(module => ({ default: module.GameRoom })));
const preloadGameRoom = () => { void loadGameRoom().catch(() => { /* Entering the room offers retry if loading fails. */ }); };
type RoomStatus = 'checking' | 'ready' | 'closed' | 'error';
type RoomCheck = { status: RoomStatus; room?: RoomEntry };
type PreparedRoom = { key: string; status: RoomStatus; View: typeof import('../features/game/GameRoom').GameRoom };
const roomKey = (room: RoomEntry) => `${room.id}:${room.viewer}:${room.profile.id}`;
async function checkRoom(room: RoomEntry): Promise<RoomCheck> {
  try { return { status: 'ready', room: await checkRemoteRoom(room) }; }
  catch (error) { return { status: error instanceof HttpFailure && [401, 403, 404].includes(error.status) ? 'closed' : 'error' }; }
}
function routedRoom(): RoomEntry | null { return location.hash.startsWith('#room/') ? readAuthorizedRoom() : null; }
function routedSinglePlayer(): SinglePlayerMode | null {
  const route = location.hash.split('/');
  if (route[0] !== '#single-player') return null;
  if (route[1] === 'live-storytelling' && route.length <= 3) return 'live-storytelling';
  return route.length === 2 ? 'manual' : null;
}
function hubPage(): HubPage {
  const page = location.hash.slice(1).split('?')[0]?.split('/')[0];
  return page === 'feedback' || page === 'friends' || page === 'scripts' || page === 'lobby-3d' || page === 'lobby-2d' || page === 'profile' || page === 'settings' || page === 'admin' || page === 'wiki' || page === 'about' || page === 'welcome' ? page : 'lobby';
}

function revealRoom(update: () => void) {
  if (!document.startViewTransition || prefersReducedMotion()) { update(); return; }
  const transition = document.startViewTransition(() => { flushSync(update); });
  void transition.finished.catch(() => { /* An interrupted visual transition still commits navigation. */ });
}

function LoadingScreen() {
  return <div className="loading-screen"><LoadingDots label="正在前往钟楼…" /></div>;
}

function RoomGate({ room, preparedStatus, onLeave, children }: { room: RoomEntry; preparedStatus?: RoomStatus; onLeave: () => void; children: (room: RoomEntry) => ReactNode }) {
  const [status, setStatus] = useState<RoomStatus>(preparedStatus ?? 'checking');
  const [authorizedRoom, setAuthorizedRoom] = useState(room);
  useEffect(() => {
    if (preparedStatus) return;
    let active = true;
    void checkRoom(room).then(result => { if (active) { if (result.room) setAuthorizedRoom(result.room); setStatus(result.status); } });
    return () => { active = false; };
  }, [room.id, room.mode, room.profile.id, preparedStatus]);
  if (status === 'checking') return <LoadingScreen />;
  if (status !== 'ready') return <main className="fatal-error panel">
    <h1>{status === 'closed' ? '这场故事已经结束' : '暂时无法恢复房间'}</h1>
    {status === 'error' && <RoomNotice mode="online" setup voice={false} ai={false} />}
    <p>{status === 'closed' ? '房间已解散、登录已失效，或你已离开。返回大厅即可重新创建或加入。' : '读取房间状态时遇到了问题，请返回大厅重试。'}</p>
    <button className="button button--primary" onClick={onLeave}>返回大厅</button>
  </main>;
  return children(authorizedRoom);
}

class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('TickTale interface error', error, info.componentStack);
  }
  override render() {
    if (this.state.failed) return <main className="fatal-error panel">
      <h1>钟楼暂时失去了连接</h1>
      <p>页面遇到了问题。重新打开可以尝试恢复本次对局；也可以返回大厅重新进入。</p>
      <div className="button-row">
        <button className="button button--primary" onClick={() => location.reload()}>重新打开</button>
        <button className="button button--secondary" onClick={() => {
          try { sessionStorage.removeItem(ACTIVE_ROOM_KEY); } catch { /* Storage can be disabled. */ }
          location.hash = '';
          location.reload();
        }}>返回大厅</button>
      </div>
    </main>;
    return this.props.children;
  }
}

export type AppProps = { roomHeadingControl?: ReactNode };

export function App({ roomHeadingControl }: AppProps = {}) {
  useEffect(installInteractionFeedback, []);
  useEffect(installMobileInput, []);
  const [room, setRoom] = useState<RoomEntry | null>(routedRoom);
  const [singlePlayer, setSinglePlayer] = useState(routedSinglePlayer);
  const [preparedRoom, setPreparedRoom] = useState<PreparedRoom | null>(null);
  const [entering, setEntering] = useState(false);
  const entrySequence = useRef(0);
  useEffect(() => () => { entrySequence.current++; }, []);
  const [page, setPage] = useState<HubPage>(hubPage);
  const [sessionEpoch, setSessionEpoch] = useState(0);
  const forceLogin = useCallback((message: string, broadcast = false) => {
    setAuthNotice(message);
    try { sessionStorage.removeItem(SESSION_KEY); sessionStorage.removeItem(ACTIVE_ROOM_KEY); } catch { /* Storage may be disabled. */ }
    if (broadcast && typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel('ticktale-auth');
      channel.postMessage('session-replaced'); channel.close();
    }
    setRoom(null); setSinglePlayer(null); setPreparedRoom(null); setPage('lobby'); setSessionEpoch(value => value + 1);
    if (readRoomInvite(location.hash) === undefined) replaceView({ accountPage: 'lobby' }, '#lobby');
    document.title = 'The TickTale · 血染钟楼';
  }, []);
  useEffect(() => {
    setUnauthorizedHandler(failure => {
      const replaced = failure.code === 'session-replaced';
      forceLogin(replaced ? failure.message : '登录已失效，请重新登录', replaced);
    });
    return () => setUnauthorizedHandler(null);
  }, [forceLogin]);
  useEffect(() => {
    const navigate = () => {
      entrySequence.current++; setEntering(false);
      setPreparedRoom(null);
      const nextRoom = routedRoom();
      setRoom(nextRoom);
      setSinglePlayer(routedSinglePlayer());
      setPage(hubPage());
      document.title = nextRoom ? `${nextRoom.title} · The TickTale` : 'The TickTale · 血染钟楼';
    };
    window.addEventListener('popstate', navigate);
    window.addEventListener('hashchange', navigate);
    return () => { window.removeEventListener('popstate', navigate); window.removeEventListener('hashchange', navigate); };
  }, []);
  useEffect(() => {
    if (!room && !singlePlayer) return;
    const endSession = () => {
      try { sessionStorage.removeItem(SESSION_KEY); sessionStorage.removeItem(ACTIVE_ROOM_KEY); } catch { /* Storage may be disabled. */ }
      setRoom(null); setSinglePlayer(null); setPreparedRoom(null); setPage('lobby');
      replaceView({ accountPage: 'lobby' }, '#lobby');
      document.title = 'The TickTale · 血染钟楼';
    };
    const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('ticktale-auth') : null;
    if (channel) channel.onmessage = event => {
      if (event.data === 'logout') endSession();
      else if (event.data === 'session-replaced') { setAuthNotice('账号已在其他地方登录，请重新登录'); endSession(); }
    };
    return () => { channel?.close(); };
  }, [room?.profile.id, singlePlayer]);
  async function enterRoom(nextRoom: RoomEntry) {
    const sequence = ++entrySequence.current;
    const origin = location.hash;
    setEntering(true);
    try {
      const [module, checked] = await Promise.all([loadGameRoom(), checkRoom(nextRoom)]);
      const isCurrent = () => sequence === entrySequence.current && location.hash === origin && readSessionProfile()?.id === nextRoom.profile.id;
      if (!isCurrent()) return;
      revealRoom(() => {
        if (!isCurrent()) return;
        const authorized = checked.room ?? nextRoom;
        try { sessionStorage.setItem(ACTIVE_ROOM_KEY, JSON.stringify(authorized)); } catch { /* Current view still works without persistence. */ }
        setPreparedRoom({ key: roomKey(authorized), status: checked.status, View: module.GameRoom });
        setRoom(authorized); setSinglePlayer(null); setEntering(false);
        // 入房后不再留下可通过后退恢复的邀请凭证。
        const writeRoomView = readRoomInvite(origin) !== undefined ? replaceView : pushView;
        writeRoomView({ surface: 'game' }, `#room/${encodeURIComponent(authorized.id)}`);
        document.title = `${authorized.title} · The TickTale`;
        window.scrollTo(0, 0);
      });
    } catch {
      if (sequence === entrySequence.current && location.hash === origin) notify('房间加载失败，请重试。', 'error');
    } finally { if (sequence === entrySequence.current) setEntering(false); }
  }
  async function leaveRoom() {
    setRoom(null);
    setSinglePlayer(null);
    setPreparedRoom(null);
    setPage('lobby');
    replaceView({ accountPage: 'lobby' }, '#lobby');
    document.title = 'The TickTale · 血染钟楼';
    window.scrollTo(0, 0);
  }
  async function logout() {
    if (room) {
      try { await remoteLogout(); } catch (error) { notify(error instanceof Error ? error.message : '退出失败，请重试', 'error'); return; }
    }
    try { sessionStorage.removeItem(SESSION_KEY); } catch { /* Storage may be disabled. */ }
    if (typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel('ticktale-auth');
      channel.postMessage('logout'); channel.close();
    }
    replaceView({ accountPage: 'lobby' }, '#lobby');
    setRoom(null); setSinglePlayer(null); setPreparedRoom(null); setPage('lobby');
    document.title = 'The TickTale · 血染钟楼';
    window.scrollTo(0, 0);
  }
  const RoomView = preparedRoom?.View ?? GameRoom;
  return <ErrorBoundary><Suspense fallback={<LoadingScreen />}>
    {singlePlayer ? <NoticeProvider accountId={readSessionProfile()?.id}>
      <SinglePlayerPage key={singlePlayer} initialMode={singlePlayer} onLeave={() => void leaveRoom()} />
    </NoticeProvider> : room ? <NoticeProvider accountId={room.profile.guest ? undefined : room.profile.id}>
      <RoomGate key={roomKey(room)} room={room} preparedStatus={preparedRoom?.key === roomKey(room) ? preparedRoom.status : undefined} onLeave={() => void leaveRoom()}>{authorizedRoom => <RoomView room={authorizedRoom} roomHeadingControl={roomHeadingControl} onLeave={() => void leaveRoom()} onRemoved={reason => { try { sessionStorage.removeItem(ACTIVE_ROOM_KEY); } catch {} void leaveRoom(); notify(reason === 'kicked' ? '你已被移出房间，可以在大厅加入或创建其他房间。' : '房间已解散，已返回大厅。', 'info'); }} onLogout={() => void logout()} onFeedback={() => {
      pushView({ accountPage: 'feedback' }, '#feedback');
      setRoom(null); setPreparedRoom(null); setPage('feedback'); window.scrollTo(0, 0);
    }} onFriends={() => {
      pushView({ accountPage: 'friends' }, '#friends');
      setRoom(null); setPreparedRoom(null); setPage('friends'); window.scrollTo(0, 0);
    }} onProfile={() => {
      pushView({ accountPage: 'profile' }, '#profile');
      setRoom(null); setPreparedRoom(null); setPage('profile'); window.scrollTo(0, 0);
    }} onSettings={() => {
      pushView({ accountPage: 'settings' }, '#settings');
      setRoom(null); setPreparedRoom(null); setPage('settings'); window.scrollTo(0, 0);
    }} onAiSettings={() => {
      pushView({ accountPage: 'settings' }, '#settings/ai');
      setRoom(null); setPreparedRoom(null); setPage('settings'); window.scrollTo(0, 0);
    }} />}</RoomGate></NoticeProvider> : <AccountLobby key={sessionEpoch} onEnterRoom={nextRoom => void enterRoom(nextRoom)} onPrepareRoom={preloadGameRoom} onEnterSinglePlayer={mode => {
      entrySequence.current++; setEntering(false); setRoom(null); setPreparedRoom(null);
      setSinglePlayer(mode);
      pushView({ surface: 'single-player' }, `#single-player/${mode}`);
      window.scrollTo(0, 0);
    }} onNavigateAway={() => { entrySequence.current++; setEntering(false); }} initialPage={page} />}
  </Suspense>{entering && <LoadingDots className="room-entry-progress loading-state--inline" label="正在进入房间…" />}<ToastViewport />
    <MascotLayer inGame={Boolean(room || singlePlayer)} />
  </ErrorBoundary>;
}
