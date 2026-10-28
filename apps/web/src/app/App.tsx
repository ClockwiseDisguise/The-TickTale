import { Component, Suspense, lazy, useEffect, useState } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { ACTIVE_ROOM_KEY } from '../shared/types';
import { readAuthorizedRoom, readSessionProfile } from '../shared/session';
import type { RoomEntry } from '../shared/types';
import { installInteractionFeedback } from '../shared/feedback';

const AccountLobby = lazy(() => import('../features/account/AccountLobby').then(module => ({ default: module.AccountLobby })));
const GameRoom = lazy(() => import('../features/game/GameRoom').then(module => ({ default: module.GameRoom })));

function LoadingScreen() {
  return <div className="loading-screen" role="status">
    <img src="/icon.webp" alt="" /><h1>The TickTale</h1><p>正在打开钟楼…</p>
  </div>;
}

function RoomGate({ room, onLeave, children }: { room: RoomEntry; onLeave: () => void; children: ReactNode }) {
  const [status, setStatus] = useState<'checking' | 'ready' | 'closed' | 'error'>(room.mode === 'preview' ? 'ready' : 'checking');
  useEffect(() => {
    if (room.mode === 'preview') return;
    let active = true;
    void import('../features/account/demoTransport').then(async ({ createDemoTransport, browserStorage }) => {
      const membership = await createDemoTransport({ storage: browserStorage() }).activeRoom(room.profile.id);
      if (active) setStatus(membership?.id === room.id ? 'ready' : 'closed');
    }).catch(() => { if (active) setStatus('error'); });
    return () => { active = false; };
  }, [room.id, room.mode, room.profile.id]);
  if (status === 'checking') return <LoadingScreen />;
  if (status !== 'ready') return <main className="fatal-error panel">
    <h1>{status === 'closed' ? '这场故事已经结束' : '暂时无法恢复房间'}</h1>
    <p>{status === 'closed' ? '房间已解散，或你已离开。返回大厅即可重新创建或加入。' : '读取本地房间状态时遇到了问题，请返回大厅重试。'}</p>
    <button className="button button--primary" onClick={onLeave}>返回大厅</button>
  </main>;
  return children;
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
      <p>页面遇到了问题。重新打开可以尝试恢复本次演示；也可以返回大厅重新进入。</p>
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

export function App() {
  useEffect(installInteractionFeedback, []);
  const [room, setRoom] = useState<RoomEntry | null>(() => location.hash.startsWith('#room/') ? readAuthorizedRoom() : null);
  const [page, setPage] = useState<'lobby' | 'profile'>(() => location.hash === '#profile' ? 'profile' : 'lobby');
  useEffect(() => {
    const navigate = () => {
      const nextRoom = location.hash.startsWith('#room/') ? readAuthorizedRoom() : null;
      setRoom(nextRoom);
      setPage(location.hash === '#profile' ? 'profile' : 'lobby');
      document.title = nextRoom ? `${nextRoom.title} · The TickTale` : 'The TickTale · 血染钟楼';
    };
    window.addEventListener('popstate', navigate);
    return () => window.removeEventListener('popstate', navigate);
  }, []);
  useEffect(() => {
    if (!room) return;
    const endSession = () => {
      try { sessionStorage.removeItem('ticktale.profile.v1'); } catch { /* Storage may be disabled. */ }
      setRoom(null); setPage('lobby');
      history.replaceState({ accountPage: 'login' }, '', '#login');
      document.title = 'The TickTale · 血染钟楼';
    };
    const verify = () => { if (readSessionProfile()?.id !== room.profile.id) endSession(); };
    const timer = setInterval(verify, 1000);
    window.addEventListener('focus', verify);
    const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('ticktale-auth') : null;
    if (channel) channel.onmessage = event => { if (event.data === 'logout') endSession(); };
    return () => { clearInterval(timer); window.removeEventListener('focus', verify); channel?.close(); };
  }, [room?.profile.id]);
  function enterRoom(nextRoom: RoomEntry) {
    try { sessionStorage.setItem(ACTIVE_ROOM_KEY, JSON.stringify(nextRoom)); } catch { /* Current view still works without persistence. */ }
    setRoom(nextRoom);
    history.pushState({ surface: 'game' }, '', `#room/${encodeURIComponent(nextRoom.id)}`);
    document.title = `${nextRoom.title} · The TickTale`;
    window.scrollTo(0, 0);
  }
  async function leaveRoom() {
    if (room?.demo) {
      const { browserStorage, createDemoTransport } = await import('../features/account/demoTransport');
      await createDemoTransport({ storage: browserStorage() }).abandonRoom(room.profile.id);
    }
    try { sessionStorage.removeItem(ACTIVE_ROOM_KEY); } catch { /* No persisted state to clear. */ }
    setRoom(null);
    setPage('lobby');
    history.replaceState({ accountPage: 'lobby' }, '', '#lobby');
    document.title = 'The TickTale · 血染钟楼';
    window.scrollTo(0, 0);
  }
  async function logout() {
    const { SESSION_KEY } = await import('../features/account/demoTransport');
    try { sessionStorage.removeItem(SESSION_KEY); } catch { /* Storage may be disabled. */ }
    if (typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel('ticktale-auth');
      channel.postMessage('logout'); channel.close();
    }
    history.replaceState({ accountPage: 'login' }, '', '#login');
    setRoom(null); setPage('lobby');
    document.title = 'The TickTale · 血染钟楼';
    window.scrollTo(0, 0);
  }
  return <ErrorBoundary><Suspense fallback={<LoadingScreen />}>
    {room ? <RoomGate key={`${room.id}:${room.viewer}`} room={room} onLeave={() => void leaveRoom()}><GameRoom room={room} onLeave={() => void leaveRoom()} onLogout={() => void logout()} onProfile={() => {
      history.pushState({ accountPage: 'profile' }, '', '#profile');
      setRoom(null); setPage('profile'); window.scrollTo(0, 0);
    }} /></RoomGate> : <AccountLobby key={page} onEnterRoom={enterRoom} initialPage={page} />}
  </Suspense></ErrorBoundary>;
}
