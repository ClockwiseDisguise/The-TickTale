import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, ListTodo, RotateCcw, Users, X } from 'lucide-react';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { simulationResponseSchema, type SimulationMode, type SimulationOperation, type SimulationState } from '@ticktale/protocol';
import { GameRoom } from '../game/GameRoom';
import { createRemoteAdapter } from '../game/adapter/createRemoteAdapter';
import { remoteLogout } from '../account/remoteTransport';
import { remoteCurrentProfile } from '../../shared/sessionApi';
import { http, HttpFailure } from '../../shared/network';
import { saveSession, SESSION_KEY } from '../../shared/session';
import { AppHeader } from '../../app/shell/AppHeader';
import type { AccountMenuProps } from '../../app/shell/AppHeader';
import { compactViewportQuery, useViewportMatch } from '../../shared/useViewportMatch';
import { Modal } from '../../shared/ui/Modal';
import type { RoomEntry, UserProfile } from '../../shared/types';
import { SimulationSession } from './session';
import './single-player.css';

const actorStorageKey = (ownerId: string, id: string) => `ticktale.single-player.actor:${ownerId}:${id}`;
function savedActor(ownerId: string, state: SimulationState) {
  try { return sessionStorage.getItem(actorStorageKey(ownerId, state.id)) ?? state.hostId; } catch { return state.hostId; }
}
async function execute(id: string, operation: SimulationOperation) {
  return simulationResponseSchema.parse(await http(`/single-player/${encodeURIComponent(id)}`, operation));
}

export function SinglePlayerPage({ onLeave, mode = 'manual' }: { onLeave(): void; mode?: SimulationMode }) {
  const [loaded, setLoaded] = useState<{ owner: UserProfile; session: SimulationSession }>();
  const [error, setError] = useState('');
  const [needsModel, setNeedsModel] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    let session: SimulationSession | undefined;
    setError('');
    setNeedsModel(false);
    void (async () => {
      const owner = await remoteCurrentProfile();
      if (!active) return;
      saveSession(owner);
      const current = simulationResponseSchema.parse(await http(mode === 'manual' ? '/single-player' : `/single-player?mode=${mode}`));
      if (!active) return;
      const state = current.state ?? simulationResponseSchema.parse(await http('/single-player', { mode })).state;
      if (!active) return;
      if (!state) throw new Error('模拟尚未创建，请重试');
      session = new SimulationSession(state, execute, savedActor(owner.id, state));
      setLoaded({ owner, session });
    })().catch(failure => {
      if (!active) return;
      setError(failure instanceof Error ? failure.message : '暂时无法打开单人模拟');
      setNeedsModel(failure instanceof HttpFailure && failure.code === 'ai-model-unavailable');
    });
    return () => { active = false; session?.dispose(); };
  }, [attempt, mode]);
  if (!loaded && !error) return <main className="loading-screen"><LoadingDots label="正在创建模拟对局…" /></main>;
  if (!loaded) return <main className="single-player-loading panel"><BookOpen size={36} /><h1>{mode === 'ai-storyteller' ? 'AI说书' : '自由模拟'}</h1>
    <p role="alert">{error}</p><div className="button-row">
      <button className="button button--secondary" onClick={onLeave}>返回大厅</button>
      {needsModel ? <button className="button button--primary" onClick={() => { location.hash = 'settings/ai'; }}>配置 AI 模型</button>
        : <button className="button button--primary" onClick={() => setAttempt(value => value + 1)}>重新连接</button>}
    </div>
  </main>;
  return <SimulationWorkspace session={loaded.session} owner={loaded.owner} onLeave={onLeave} onReconnect={() => { setLoaded(undefined); setAttempt(value => value + 1); }} />;
}

function SimulationWorkspace({ session, owner, onLeave, onReconnect }: { session: SimulationSession; owner: UserProfile; onLeave(): void; onReconnect(): void }) {
  const { state, selectedActorId, restarting, error } = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const [visited, setVisited] = useState(() => new Set([selectedActorId]));
  const [restartOpen, setRestartOpen] = useState(false);
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [localError, setLocalError] = useState('');
  const [progressing, setProgressing] = useState(false);
  const compact = useViewportMatch(compactViewportQuery);
  const [controlsOpen, setControlsOpen] = useState(false);
  const controlsId = useId();
  const controlsRef = useRef<HTMLElement>(null);
  const controlsToggle = useRef<HTMLButtonElement>(null);
  const controlsClose = useRef<HTMLButtonElement>(null);
  const [focus, setFocus] = useState<{ actorId: string; key: number; panel?: 'role' | 'decisions' | 'vote' }>();
  const focusSequence = useRef(0);
  const lastId = useRef(state.id);
  useEffect(() => { setControlsOpen(false); }, [compact]);
  useEffect(() => {
    if (!controlsOpen) return;
    controlsClose.current?.focus({ preventScroll: true });
    // The drawer's visibility transition and its former inert state settle at paint.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => controlsClose.current?.focus({ preventScroll: true }));
    });
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) {
        event.preventDefault(); setControlsOpen(false);
      }
    };
    document.addEventListener('keydown', escape);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('keydown', escape);
      const target = window.matchMedia?.(compactViewportQuery).matches
        ? controlsToggle.current : controlsRef.current?.querySelector<HTMLButtonElement>('.single-player-actor.is-selected');
      target?.focus({ preventScroll: true });
    };
  }, [controlsOpen]);
  function handleControlsKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (!controlsOpen) return;
    if (event.key === 'Escape') { event.preventDefault(); setControlsOpen(false); }
    if (event.key === 'Tab') {
      const buttons = controlsRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
      const first = buttons?.[0];
      const last = buttons?.[buttons.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault(); last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault(); first?.focus();
      }
    }
  }
  useEffect(() => {
    if (lastId.current !== state.id) { setVisited(new Set([selectedActorId])); setFocus(undefined); lastId.current = state.id; }
    else setVisited(previous => previous.has(selectedActorId) ? previous : new Set([...previous, selectedActorId]));
    try { sessionStorage.setItem(actorStorageKey(owner.id, state.id), selectedActorId); } catch { /* Selection still works without browser storage. */ }
    history.replaceState({ surface: 'single-player' }, '', `#single-player/${state.mode === 'ai-storyteller' ? 'ai-storyteller/' : ''}${encodeURIComponent(state.id)}`);
    document.title = `${state.mode === 'ai-storyteller' ? 'AI说书' : '自由模拟'} · The TickTale`;
  }, [state.id, selectedActorId, owner.id]);
  useEffect(() => {
    if (restarting) return;
    const refresh = () => { if (document.visibilityState !== 'hidden') void session.refresh().catch(() => {}); };
    refresh();
    const timer = setInterval(refresh, 1_500);
    document.addEventListener('visibilitychange', refresh);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [session, state.id, selectedActorId, restarting]);
  function select(actorId: string, task = false, panel?: 'role' | 'decisions' | 'vote') {
    session.selectActor(actorId);
    setControlsOpen(false);
    if (task) setFocus({ actorId, key: ++focusSequence.current, panel });
  }
  async function progress(taskId: string) {
    if (progressing) return;
    setProgressing(true);
    setControlsOpen(false);
    try { await session.progress(taskId); } catch { /* The session exposes the operation error. */ }
    finally { setProgressing(false); }
  }
  async function restart() {
    setRestartOpen(false); setLocalError('');
    try { await session.restart(); } catch (failure) { setLocalError(failure instanceof Error ? failure.message : '重新开始失败，请重试'); }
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
  const currentActor = state.actors.find(actor => actor.id === selectedActorId);
  const declarationNeedsHost = !!state.snapshot.game?.pendingDeclarationReview
    || (state.snapshot.game?.pendingDeclaration && state.tasks.some(task => task.actorId === state.hostId && task.panel === 'decisions'));
  const roomHeadingControl = <button ref={controlsToggle} type="button" className="single-player-controls-toggle" aria-label={controlsOpen ? '关闭侧边控制栏' : '打开侧边控制栏'} aria-controls={controlsId} aria-expanded={controlsOpen} onClick={() => setControlsOpen(true)}><span aria-hidden="true" /><span aria-hidden="true" /></button>;
  const account: AccountMenuProps = {
    profile: owner,
    onProfile: () => { location.hash = 'profile'; },
    onSettings: () => { location.hash = 'settings'; },
    onFriends: () => { location.hash = 'friends'; },
    onLogout: () => setLogoutOpen(true),
  };
  return <div className="single-player-app" data-controls-open={controlsOpen}>
    {!compact && <div className="single-player-header" inert={controlsOpen}><AppHeader {...account} onHome={onLeave} /></div>}
    <div className="single-player-layout">
      {controlsOpen && <button type="button" className="single-player-controls-backdrop" aria-label="关闭侧边控制栏" tabIndex={-1} onClick={() => setControlsOpen(false)} />}
      <aside ref={controlsRef} id={controlsId} className="single-player-controls" aria-label="单人模拟控制" role={compact && controlsOpen ? 'dialog' : undefined} aria-modal={compact && controlsOpen ? true : undefined} aria-hidden={compact && !controlsOpen ? true : undefined} inert={compact && !controlsOpen} onKeyDown={handleControlsKeyDown}
        onTransitionEnd={event => { if (controlsOpen && event.target === event.currentTarget && !controlsRef.current?.contains(document.activeElement)) controlsClose.current?.focus({ preventScroll: true }); }}>
        <button ref={controlsClose} type="button" className="icon-button single-player-controls-close" aria-label="关闭侧边控制栏" onClick={() => setControlsOpen(false)}><X size={20} /></button>
        <div className="single-player-heading"><div className="single-player-title-row"><button type="button" className="single-player-back back-button" onClick={onLeave} aria-label="返回大厅"><ArrowLeft size={16} /></button><h1>{state.mode === 'ai-storyteller' ? 'AI说书' : '自由模拟'}</h1></div><p>{state.mode === 'ai-storyteller' ? '由 AI 担任说书人，你操控全部玩家；切换至房主视角可配置对局或重试 AI。' : '自由切换说书人与各座位视角，独立推演完整对局。'}模拟对局不计入战绩。</p></div>
        <section className="single-player-identities" aria-labelledby="simulation-identities-heading"><h2 id="simulation-identities-heading"><Users size={16} />切换身份<span>{state.actors.length}</span></h2><div className="single-player-actor-list">{state.actors.map(actor => {
          const pending = state.tasks.filter(task => task.actorId === actor.id).length;
          return <button key={actor.id} className={`single-player-actor${actor.id === selectedActorId ? ' is-selected' : ''}`} aria-label={`切换到${actor.name}${pending ? `，${pending} 项待办` : ''}`} aria-pressed={actor.id === selectedActorId} onClick={() => select(actor.id)} disabled={restarting}><span className={`single-player-seat${actor.storyteller ? ' is-storyteller' : ''}`}>{actor.storyteller ? <BookOpen size={16} /> : actor.seat ?? '·'}</span><span className="single-player-actor-name"><strong>{actor.name}</strong><small>{actor.storyteller ? '说书人视角' : actor.id === state.hostId ? '房主管理视角' : actor.seat === null ? '观众视角' : `${actor.seat} 号玩家视角`}</small></span>{pending > 0 && <span className="single-player-pending-count" aria-label={`${pending} 项待办`}>{pending}</span>}</button>;
        })}</div></section>
        <section className="single-player-tasks" aria-labelledby="simulation-tasks-heading" aria-busy={progressing}><h2 id="simulation-tasks-heading"><ListTodo size={16} />待办<span>{state.tasks.length}</span></h2>{state.tasks.length ? <ul>{state.tasks.map(task => <li key={task.id}><button onClick={() => task.action === 'progress' ? void progress(task.id) : select(task.actorId, true, task.panel)} disabled={restarting || progressing}><span>{task.label}</span><ArrowRight size={14} /></button></li>)}</ul> : <p>当前暂无待办，可分发角色或继续推进阶段。</p>}</section>
        <button className="button button--ghost single-player-restart" disabled={restarting} onClick={() => setRestartOpen(true)}><RotateCcw size={15} />{restarting ? '正在重新开始…' : '重新开始'}</button>
      </aside>
      <div className="single-player-stage" aria-label={`当前身份：${currentActor?.name ?? '说书人'}`} inert={controlsOpen}>
        {(localError || error) && <div className="single-player-error" role="alert">{localError || error}<button className="text-button" onClick={onReconnect}>重试连接</button></div>}
        {restarting && <p className="single-player-restarting" role="status">正在重置对局…</p>}
        {state.actors.filter(actor => actor.id === selectedActorId || visited.has(actor.id)).map(actor => <div key={`${state.id}:${actor.id}`} hidden={actor.id !== selectedActorId || restarting} className="single-player-identity-panel"><ActorRoom session={session} state={state} actor={actor} active={actor.id === selectedActorId && !restarting} focus={focus?.actorId === actor.id ? focus.key : undefined} focusTab={focus?.actorId === actor.id ? focus.panel : undefined} onLeave={onLeave} roomHeadingControl={actor.id === selectedActorId && !restarting ? roomHeadingControl : undefined} mobileAccount={account}
          onDeclarationAdjudicate={declarationNeedsHost && !actor.storyteller ? () => select(state.hostId, true, 'decisions') : undefined} /></div>)}
      </div>
    </div>
    {restartOpen && <Modal title="重新开始单人模拟？" onClose={() => setRestartOpen(false)} footer={<><button className="button button--secondary" onClick={() => setRestartOpen(false)}>继续当前对局</button><button className="button button--danger" onClick={() => void restart()}>确认重新开始</button></>}><p>当前角色、决策与对局记录将被清空，新对局会自动安排虚拟玩家入座。</p></Modal>}
    {logoutOpen && <Modal title="确认退出登录？" onClose={() => setLogoutOpen(false)} footer={<><button className="button button--secondary" onClick={() => setLogoutOpen(false)}>取消</button><button className="button button--danger" onClick={() => void logout()}>确认退出</button></>}><p>单人模拟会继续保留。下次使用同一账号进入即可恢复。</p></Modal>}
  </div>;
}

type Actor = SimulationState['actors'][number];
function ActorRoom({ session, state, actor, active, focus, focusTab, onLeave, onDeclarationAdjudicate, roomHeadingControl, mobileAccount }: { session: SimulationSession; state: SimulationState; actor: Actor; active: boolean; focus?: number; focusTab?: 'role' | 'decisions' | 'vote'; onLeave(): void; onDeclarationAdjudicate?(): void; roomHeadingControl?: ReactNode; mobileAccount: AccountMenuProps }) {
  const room = useMemo<RoomEntry>(() => ({ id: state.snapshot.room.id, title: state.mode === 'ai-storyteller' ? 'AI说书 · 单人模拟' : '自由模拟', viewer: actor.storyteller ? 'storyteller' : actor.seat === null ? 'spectator' : 'player', mode: actor.storyteller ? 'created' : 'joined', profile: { id: actor.id, username: actor.id, displayName: actor.name, email: '', createdAt: state.clockNow } }), [state.id, actor.id, actor.name, actor.storyteller, actor.seat]);
  const adapterFactory = useCallback<typeof createRemoteAdapter>((entry, onRemoved) => createRemoteAdapter(entry, onRemoved, { connectionFactory: session.connectionFactory(actor.id), now: session.now }), [session, actor.id]);
  return <GameRoom room={room} roomHeadingControl={roomHeadingControl} mobileAccount={mobileAccount} adapterFactory={adapterFactory} now={session.now} active={active} hideHeader roomManagement={false} focusPanel={focus === undefined ? undefined : { key: focus, tab: focusTab ?? (actor.storyteller ? 'decisions' : 'role') }} onDeclarationAdjudicate={onDeclarationAdjudicate} onLeave={onLeave} onProfile={mobileAccount.onProfile} />;
}
