import { Component, Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { ErrorInfo, ReactNode } from 'react';
import { ACTIVE_ROOM_KEY } from '../shared/types';
import { readAuthorizedRoom, readSessionProfile, SESSION_KEY } from '../shared/session';
import type { RoomEntry } from '../shared/types';
import { installInteractionFeedback } from '../shared/feedback';
import { setAuthNotice } from '../shared/authNotice';
import { Modal } from '../shared/ui/Modal';
import { useToast } from '../shared/ui/useToast';
import { remoteLogout } from '../features/account/remoteTransport';
import { checkRemoteRoom } from '../features/lobby/roomsApi';
import { HttpFailure, setUnauthorizedHandler } from '../shared/network';
import type { SimulationMode, RemovalReason } from '@ticktale/protocol';
import type { HubPage } from './shell/AccountLobby';

const AccountLobby = lazy(() => import('./shell/AccountLobby').then(module => ({ default: module.AccountLobby })));
const SinglePlayerPage = lazy(() => import('../features/single-player/SinglePlayerPage').then(module => ({ default: module.SinglePlayerPage })));
const SoloGamePage = lazy(() => import('../features/solo-game/SoloGamePage').then(module => ({ default: module.SoloGamePage })));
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
function routedSinglePlayer(): SimulationMode | null {
  if (!/^#single-player(?:\/|$)/.test(location.hash)) return null;
  return location.hash.split('/')[1] === 'ai-storyteller' ? 'ai-storyteller' : 'manual';
}
function routedSoloGame(): string | null {
  return /^#solo-game(?:\/|$)/.test(location.hash) ? location.hash.slice('#solo-game'.length) : null;
}
function hubPage(): HubPage {
  const page = location.hash.slice(1).split('?')[0]?.split('/')[0];
  return page === 'friends' || page === 'profile' || page === 'settings' || page === 'wiki' || page === 'simulation-modes' || page === 'game-modes' ? page : 'lobby';
}

function revealRoom(update: () => void) {
  if (!document.startViewTransition || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { update(); return; }
  const transition = document.startViewTransition(() => { flushSync(update); });
  void transition.finished.catch(() => { /* An interrupted visual transition still commits navigation. */ });
}

function LoadingScreen() {
  return <div className="loading-screen" role="status">
    <img src="/compact/icon.webp" alt="" /><h1>The TickTale</h1><p>正在前往钟楼…</p>
  </div>;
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
  const [room, setRoom] = useState<RoomEntry | null>(routedRoom);
  const [singlePlayer, setSinglePlayer] = useState(routedSinglePlayer);
  const [soloGame, setSoloGame] = useState(routedSoloGame);
  const [preparedRoom, setPreparedRoom] = useState<PreparedRoom | null>(null);
  const [entering, setEntering] = useState(false);
  const entrySequence = useRef(0);
  const { notify, toast } = useToast();
  useEffect(() => () => { entrySequence.current++; }, []);
  const [page, setPage] = useState<HubPage>(hubPage);
  const [sessionEpoch, setSessionEpoch] = useState(0);
  const [removalNotice, setRemovalNotice] = useState<RemovalReason | null>(null);
  const forceLogin = useCallback((message: string, broadcast = false) => {
    setAuthNotice(message);
    try { sessionStorage.removeItem(SESSION_KEY); sessionStorage.removeItem(ACTIVE_ROOM_KEY); } catch { /* Storage may be disabled. */ }
    if (broadcast && typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel('ticktale-auth');
      channel.postMessage('session-replaced'); channel.close();
    }
    setRoom(null); setSinglePlayer(null); setSoloGame(null); setPreparedRoom(null); setPage('lobby'); setSessionEpoch(value => value + 1);
    setRemovalNotice(null);
    history.replaceState({ accountPage: 'login' }, '', '#login');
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
      setSoloGame(routedSoloGame());
      setPage(hubPage());
      document.title = nextRoom ? `${nextRoom.title} · The TickTale` : 'The TickTale · 血染钟楼';
    };
    window.addEventListener('popstate', navigate);
    window.addEventListener('hashchange', navigate);
    return () => { window.removeEventListener('popstate', navigate); window.removeEventListener('hashchange', navigate); };
  }, []);
  useEffect(() => {
    if (!room && !singlePlayer && soloGame === null) return;
    const endSession = () => {
      try { sessionStorage.removeItem(SESSION_KEY); sessionStorage.removeItem(ACTIVE_ROOM_KEY); } catch { /* Storage may be disabled. */ }
      setRoom(null); setSinglePlayer(null); setSoloGame(null); setPreparedRoom(null); setPage('lobby');
      history.replaceState({ accountPage: 'login' }, '', '#login');
      document.title = 'The TickTale · 血染钟楼';
    };
    const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('ticktale-auth') : null;
    if (channel) channel.onmessage = event => {
      if (event.data === 'logout') endSession();
      else if (event.data === 'session-replaced') { setAuthNotice('账号已在其他地方登录，请重新登录'); endSession(); }
    };
    return () => { channel?.close(); };
  }, [room?.profile.id, singlePlayer, soloGame]);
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
        setRoom(authorized); setSinglePlayer(null); setSoloGame(null); setEntering(false);
        history.pushState({ surface: 'game' }, '', `#room/${encodeURIComponent(authorized.id)}`);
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
    setSoloGame(null);
    setPreparedRoom(null);
    setPage('lobby');
    setRemovalNotice(null);
    history.replaceState({ accountPage: 'lobby' }, '', '#lobby');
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
    history.replaceState({ accountPage: 'login' }, '', '#login');
    setRoom(null); setSinglePlayer(null); setSoloGame(null); setPreparedRoom(null); setPage('lobby');
    setRemovalNotice(null);
    document.title = 'The TickTale · 血染钟楼';
    window.scrollTo(0, 0);
  }
  const RoomView = preparedRoom?.View ?? GameRoom;
  return <ErrorBoundary><Suspense fallback={<LoadingScreen />}>
    {soloGame !== null ? <SoloGamePage key={soloGame} onLeave={() => void leaveRoom()} /> : singlePlayer ? <SinglePlayerPage key={singlePlayer} mode={singlePlayer} onLeave={() => void leaveRoom()} /> : room ? <RoomGate key={roomKey(room)} room={room} preparedStatus={preparedRoom?.key === roomKey(room) ? preparedRoom.status : undefined} onLeave={() => void leaveRoom()}>{authorizedRoom => <RoomView room={authorizedRoom} roomHeadingControl={roomHeadingControl} onLeave={() => void leaveRoom()} onRemoved={reason => { try { sessionStorage.removeItem(ACTIVE_ROOM_KEY); } catch {} void leaveRoom(); setRemovalNotice(reason); }} onLogout={() => void logout()} onFriends={() => {
      history.pushState({ accountPage: 'friends' }, '', '#friends');
      setRoom(null); setPreparedRoom(null); setPage('friends'); window.scrollTo(0, 0);
    }} onProfile={() => {
      history.pushState({ accountPage: 'profile' }, '', '#profile');
      setRoom(null); setPreparedRoom(null); setPage('profile'); window.scrollTo(0, 0);
    }} onSettings={() => {
      history.pushState({ accountPage: 'settings' }, '', '#settings');
      setRoom(null); setPreparedRoom(null); setPage('settings'); window.scrollTo(0, 0);
    }} />}</RoomGate> : <AccountLobby key={`${page}:${sessionEpoch}`} onEnterRoom={nextRoom => void enterRoom(nextRoom)} onPrepareRoom={preloadGameRoom} onEnterSoloGame={() => { entrySequence.current++; setEntering(false); setRoom(null); setPreparedRoom(null); setSinglePlayer(null); setSoloGame(''); history.pushState({ surface: 'solo-game' }, '', '#solo-game'); window.scrollTo(0, 0); }} onEnterSinglePlayer={mode => { entrySequence.current++; setEntering(false); setRoom(null); setPreparedRoom(null); setSoloGame(null); setSinglePlayer(mode); history.pushState({ surface: 'single-player' }, '', mode === 'ai-storyteller' ? '#single-player/ai-storyteller' : '#single-player'); window.scrollTo(0, 0); }} onNavigateAway={() => { entrySequence.current++; setEntering(false); }} initialPage={page} />}
  </Suspense>{entering && <div className="room-entry-progress" role="status">正在进入房间…</div>}{toast}
    {removalNotice && <Modal title={removalNotice === 'kicked' ? '你已被移出房间' : '房间已解散'} onClose={() => setRemovalNotice(null)}
      footer={<button className="button button--primary" onClick={() => setRemovalNotice(null)}>知道了</button>}>
      <p>{removalNotice === 'kicked'
        ? '房主已将你移出房间。你可以在大厅加入或创建其他房间。'
        : '房主已解散房间，所有成员已回到大厅。你可以创建或加入新的房间。'}</p>
    </Modal>}
  </ErrorBoundary>;
}
