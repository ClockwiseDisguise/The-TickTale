import { errorText, getCopy, useCopy, useLocale } from '../shared/i18n';
import { Component, Suspense, lazy, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { LoadingAnimationContext, LoadingDots } from '../shared/ui/LoadingDots';
import type { ErrorInfo, ReactNode } from 'react';
import { ACTIVE_ROOM_KEY } from '../shared/types';
import { routedRoom, readSessionProfile, SESSION_KEY } from '../shared/session';
import type { RoomEntry } from '../shared/types';
import { installInteractionFeedback } from '../shared/feedback';
import { installMobileInput } from '../shared/mobileInput';
import { backView, navigateView, pushView, replaceView, resetView, subscribeView } from '../shared/viewHistory';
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
function routedSinglePlayer(): SinglePlayerMode | null {
  const route = location.hash.split('/');
  if (route[0] !== '#single-player') return null;
  if (route[1] === 'live-storytelling' && route.length <= 3) return 'live-storytelling';
  return route.length === 2 ? 'manual' : null;
}

function revealRoom(update: () => void) {
  if (!document.startViewTransition || prefersReducedMotion()) { update(); return; }
  const transition = document.startViewTransition(() => { flushSync(update); });
  void transition.finished.catch(() => { /* An interrupted visual transition still commits navigation. */ });
}

function LoadingScreen() {
  const { nav } = useCopy();
  return <div className="loading-screen"><LoadingDots label={nav.loading} /></div>;
}

function RoomGate({ room, preparedStatus, onLeave, children }: { room: RoomEntry; preparedStatus?: RoomStatus; onLeave: () => void; children: (room: RoomEntry) => ReactNode }) {
  const { common, nav } = useCopy();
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
    <h1>{status === 'closed' ? nav.ended : nav.restoreFailed}</h1>
    {status === 'error' && <RoomNotice mode="online" setup voice={false} ai={false} />}
    <p>{status === 'closed' ? nav.endedReason : nav.restoreReason}</p>
    <button className="button button--primary" onClick={onLeave}>{common.home}</button>
  </main>;
  return <LoadingAnimationContext value={authorizedRoom.profile.loadingAnimation}>{children(authorizedRoom)}</LoadingAnimationContext>;
}

class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('TickTale interface error', error, info.componentStack);
  }
  override render() {
    const { common, nav } = getCopy();
    if (this.state.failed) return <main className="fatal-error panel">
      <h1>{nav.lost}</h1>
      <p>{nav.recover}</p>
      <div className="button-row">
        <button className="button button--primary" onClick={() => location.reload()}>{nav.reopen}</button>
        <button className="button button--secondary" onClick={() => {
          try { sessionStorage.removeItem(ACTIVE_ROOM_KEY); } catch { /* Storage can be disabled. */ }
          resetView();
          location.reload();
        }}>{common.home}</button>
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
  const locale = useLocale();
  const { nav } = useCopy();
  useLayoutEffect(() => {
    document.documentElement.lang = locale;
    if (!room && !singlePlayer) document.title = `The TickTale · ${getCopy().common.game}`;
  }, [locale, room, singlePlayer]);
  const [preparedRoom, setPreparedRoom] = useState<PreparedRoom | null>(null);
  const [entering, setEntering] = useState(false);
  const entrySequence = useRef(0);
  useEffect(() => () => { entrySequence.current++; }, []);
  const [sessionEpoch, setSessionEpoch] = useState(0);
  const forceLogin = useCallback((message: string, broadcast = false) => {
    setAuthNotice(message);
    try { sessionStorage.removeItem(SESSION_KEY); sessionStorage.removeItem(ACTIVE_ROOM_KEY); } catch { /* Storage may be disabled. */ }
    if (broadcast && typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel('ticktale-auth');
      channel.postMessage('session-replaced'); channel.close();
    }
    setRoom(null); setSinglePlayer(null); setPreparedRoom(null); setSessionEpoch(value => value + 1);
    if (readRoomInvite(location.hash) === undefined) resetView();
  }, []);
  useEffect(() => {
    setUnauthorizedHandler(failure => {
      const replaced = failure.code === 'session-replaced';
      forceLogin(replaced ? errorText(failure) : getCopy().nav.expired, replaced);
    });
    return () => setUnauthorizedHandler(null);
  }, [forceLogin]);
  useEffect(() => {
    const navigate = () => {
      entrySequence.current++; setEntering(false);
      setPreparedRoom(null);
      const nextRoom = routedRoom();
      if (!nextRoom && location.hash.startsWith('#room/')) replaceView({ accountPage: 'lobby' }, '#lobby');
      setRoom(nextRoom);
      setSinglePlayer(routedSinglePlayer());
      if (nextRoom) document.title = `${nextRoom.title} · The TickTale`;
    };
    return subscribeView(navigate);
  }, []);
  useEffect(() => {
    if (!room && !singlePlayer) return;
    const endSession = () => {
      try { sessionStorage.removeItem(SESSION_KEY); sessionStorage.removeItem(ACTIVE_ROOM_KEY); } catch { /* Storage may be disabled. */ }
      resetView();
    };
    const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('ticktale-auth') : null;
    if (channel) channel.onmessage = event => {
      if (event.data === 'logout') endSession();
      else if (event.data === 'session-replaced') { setAuthNotice(getCopy().nav.replaced); endSession(); }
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
        const writeRoomView = readRoomInvite(origin) !== undefined || /^#(?:identity|create|join)$/.test(origin) ? replaceView : pushView;
        writeRoomView({ surface: 'game' }, `#room/${encodeURIComponent(authorized.id)}`);
        document.title = `${authorized.title} · The TickTale`;
        window.scrollTo(0, 0);
      });
    } catch {
      if (sequence === entrySequence.current && location.hash === origin) notify(nav.roomFailed, 'error');
    } finally { if (sequence === entrySequence.current) setEntering(false); }
  }
  function leaveRoom() {
    backView(() => navigateView({ accountPage: 'lobby' }, '#lobby', true), 'lobby');
    window.scrollTo(0, 0);
  }
  async function logout() {
    if (room) {
      try { await remoteLogout(); } catch (error) { notify(error instanceof Error ? errorText(error) : getCopy().nav.logoutFailed, 'error'); return; }
    }
    try { sessionStorage.removeItem(SESSION_KEY); sessionStorage.removeItem(ACTIVE_ROOM_KEY); } catch { /* Storage may be disabled. */ }
    if (typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel('ticktale-auth');
      channel.postMessage('logout'); channel.close();
    }
    resetView();
    window.scrollTo(0, 0);
  }
  const RoomView = preparedRoom?.View ?? GameRoom;
  const profile = room?.profile ?? readSessionProfile();
  return <ErrorBoundary><LoadingAnimationContext value={profile?.loadingAnimation}><Suspense fallback={<LoadingScreen />}>
    {singlePlayer ? <NoticeProvider accountId={profile?.id}>
      <SinglePlayerPage key={singlePlayer} initialMode={singlePlayer} onLeave={leaveRoom} />
    </NoticeProvider> : room ? <NoticeProvider accountId={room.profile.guest ? undefined : room.profile.id}>
      <RoomGate key={roomKey(room)} room={room} preparedStatus={preparedRoom?.key === roomKey(room) ? preparedRoom.status : undefined} onLeave={leaveRoom}>{authorizedRoom => <RoomView room={authorizedRoom} roomHeadingControl={roomHeadingControl} onLeave={leaveRoom} onRemoved={reason => { try { sessionStorage.removeItem(ACTIVE_ROOM_KEY); } catch {} leaveRoom(); notify(reason === 'kicked' ? nav.removed : nav.closed, 'info'); }} onLogout={() => void logout()} onFeedback={() => navigateView({ accountPage: 'feedback' }, '#feedback')}
      onFriends={() => navigateView({ accountPage: 'friends' }, '#friends')}
      onProfile={() => navigateView({ accountPage: 'profile' }, '#profile')}
      onSettings={() => navigateView({ accountPage: 'settings' }, '#settings')}
      onAiSettings={() => navigateView({ accountPage: 'settings' }, '#settings/ai')} />}</RoomGate></NoticeProvider> : <AccountLobby key={sessionEpoch} onEnterRoom={nextRoom => void enterRoom(nextRoom)} onPrepareRoom={preloadGameRoom} onEnterSinglePlayer={mode => {
      entrySequence.current++; setEntering(false); setRoom(null); setPreparedRoom(null);
      setSinglePlayer(mode);
      pushView({ surface: 'single-player' }, `#single-player/${mode}`);
      window.scrollTo(0, 0);
    }} onNavigateAway={() => { entrySequence.current++; setEntering(false); }} />}
  </Suspense>{entering && <LoadingDots className="room-entry-progress loading-state--inline" label={nav.entering} />}</LoadingAnimationContext>
    <ToastViewport />
    <MascotLayer inGame={Boolean(room || singlePlayer)} />
  </ErrorBoundary>;
}
