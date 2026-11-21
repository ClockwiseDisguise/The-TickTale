import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Bot, RotateCcw } from 'lucide-react';
import { soloGameResponseSchema, type SoloGameOperation } from '@ticktale/protocol';
import { GameRoom } from '../game/GameRoom';
import { createRemoteAdapter } from '../game/adapter/createRemoteAdapter';
import { remoteLogout } from '../account/remoteTransport';
import { remoteCurrentProfile } from '../../shared/sessionApi';
import { http, HttpFailure } from '../../shared/network';
import { saveSession, SESSION_KEY } from '../../shared/session';
import { AppHeader } from '../../app/shell/AppHeader';
import { Modal } from '../../shared/ui/Modal';
import type { RoomEntry, UserProfile } from '../../shared/types';
import { SoloGameSession } from './session';
import '../../styles/account.css';
import './solo-game.css';

async function execute(id: string, operation: SoloGameOperation) {
  return soloGameResponseSchema.parse(await http(`/solo-games/${encodeURIComponent(id)}`, operation));
}

export function SoloGamePage({ onLeave }: { onLeave(): void }) {
  const [loaded, setLoaded] = useState<{ owner: UserProfile; session: SoloGameSession }>();
  const [error, setError] = useState('');
  const [needsModel, setNeedsModel] = useState(false);
  const [useRoomEntry, setUseRoomEntry] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    let session: SoloGameSession | undefined;
    setError(''); setNeedsModel(false);
    void (async () => {
      const owner = await remoteCurrentProfile();
      if (!active) return;
      saveSession(owner);
      const current = soloGameResponseSchema.parse(await http('/solo-games'));
      if (!active) return;
      if (!current.state && import.meta.env.VITE_SHARED_ROOM_ENTRY === 'true') { setUseRoomEntry(true); return; }
      const state = current.state ?? soloGameResponseSchema.parse(await http('/solo-games', {})).state;
      if (!active) return;
      if (!state) throw new Error('单人对局尚未创建，请重试');
      if (state.playerId !== owner.id) throw new Error('对局身份与当前账号不一致，请重新登录');
      session = new SoloGameSession(state, execute);
      setLoaded({ owner, session });
    })().catch(failure => {
      if (!active) return;
      setError(failure instanceof Error ? failure.message : '暂时无法打开单人对局');
      setNeedsModel(failure instanceof HttpFailure && failure.code === 'ai-model-unavailable');
    });
    return () => { active = false; session?.dispose(); };
  }, [attempt]);
  if (useRoomEntry) return <main className="solo-game-loading panel"><Bot size={36} /><h1>单人对局已移至普通房间</h1><p>创建房间后选择主持方式，入座后可在房间成员中用 AI 填满空座位。</p><a className="button button--primary" href="#identity">创建或加入房间</a></main>;
  if (!loaded) return <main className="solo-game-loading panel"><Bot size={36} /><h1>单人对局</h1>
    {error ? <><p role="alert">{error}</p><div className="button-row">
      <button className="button button--secondary" onClick={onLeave}>返回大厅</button>
      {needsModel ? <button className="button button--primary" onClick={() => { location.hash = 'settings'; }}>配置 AI 模型</button>
        : <button className="button button--primary" onClick={() => setAttempt(value => value + 1)}>重新连接</button>}
    </div></> : <p role="status">正在准备你的小镇…</p>}
  </main>;
  return <SoloGameWorkspace session={loaded.session} owner={loaded.owner} onLeave={onLeave} onReconnect={() => { setLoaded(undefined); setAttempt(value => value + 1); }} />;
}

function SoloGameWorkspace({ session, owner, onLeave, onReconnect }: { session: SoloGameSession; owner: UserProfile; onLeave(): void; onReconnect(): void }) {
  const { state, restarting, error, needsModel } = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const [restartOpen, setRestartOpen] = useState(false);
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [localError, setLocalError] = useState('');
  useEffect(() => {
    history.replaceState({ surface: 'solo-game' }, '', `#solo-game/${encodeURIComponent(state.id)}`);
    document.title = '单人对局 · The TickTale';
  }, [state.id]);
  useEffect(() => {
    if (restarting) return;
    const refresh = () => { if (document.visibilityState !== 'hidden') void session.refresh().catch(() => {}); };
    refresh();
    const timer = setInterval(refresh, 1_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [session, state.id, restarting]);
  async function restart() {
    setRestartOpen(false);
    try { await session.restart(); } catch { /* The session owns the reconnectable error. */ }
  }
  async function logout() {
    setLocalError('');
    try {
      await remoteLogout();
      try { sessionStorage.removeItem(SESSION_KEY); } catch { /* Cookie logout remains authoritative. */ }
      if (typeof BroadcastChannel !== 'undefined') { const channel = new BroadcastChannel('ticktale-auth'); channel.postMessage('logout'); channel.close(); }
      location.hash = 'login';
    } catch (failure) { setLocalError(failure instanceof Error ? failure.message : '退出失败，请重试'); }
    setLogoutOpen(false);
  }
  const room = useMemo<RoomEntry>(() => ({ id: state.snapshot.room.id, title: '单人对局', viewer: 'player', profile: owner, mode: 'created' }), [state.id, state.snapshot.room.id, owner]);
  const adapterFactory = useCallback<typeof createRemoteAdapter>((entry, onRemoved) => createRemoteAdapter(entry, onRemoved, {
    connectionFactory: session.connectionFactory(), now: session.now,
  }), [session, state.id]);
  return <div className="solo-game-app">
    <AppHeader profile={owner} onHome={onLeave} onProfile={() => { location.hash = 'profile'; }} onSettings={() => { location.hash = 'settings'; }} onFriends={() => { location.hash = 'friends'; }} onLogout={() => setLogoutOpen(true)} />
    <div className="solo-game-toolbar">
      <p><Bot size={17} aria-hidden="true" /><span>你以自己的身份入座，AI 负责其余玩家与说书。<small>单人对局不计入战绩。</small></span></p>
      <button type="button" className="button button--secondary" disabled={restarting} onClick={() => setRestartOpen(true)}><RotateCcw size={15} />{restarting ? '正在重新开始…' : '重新开始'}</button>
    </div>
    {(error || localError) && <div className="solo-game-error" role="alert"><span>{error || localError}</span>{needsModel
      ? <button type="button" className="text-button" onClick={() => { location.hash = 'settings'; }}>配置 AI 模型</button>
      : <button type="button" className="text-button" onClick={onReconnect}>重试连接</button>}</div>}
    <GameRoom key={state.id} room={room} adapterFactory={adapterFactory} now={session.now} onPublicTyping={session.notePublicTyping} hideHeader roomManagement={false} allowSeatChanges={false} onLeave={onLeave} onProfile={() => { location.hash = 'profile'; }} />
    {restartOpen && <Modal title="重新开始单人对局？" onClose={() => setRestartOpen(false)} footer={<>
      <button type="button" className="button button--ghost" onClick={() => setRestartOpen(false)}>取消</button>
      <button type="button" className="button button--danger" onClick={() => void restart()}>确认重新开始</button>
    </>}><p>当前单人对局将结束。你将重新入座，AI 玩家与说书人会从新故事开始。</p></Modal>}
    {logoutOpen && <Modal title="确认退出登录？" onClose={() => setLogoutOpen(false)} footer={<>
      <button type="button" className="button button--ghost" onClick={() => setLogoutOpen(false)}>取消</button>
      <button type="button" className="button button--danger" onClick={() => void logout()}>确认退出</button>
    </>}><p>单人对局会保留，可在重新登录后继续。</p></Modal>}
  </div>;
}
