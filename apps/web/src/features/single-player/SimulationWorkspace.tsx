import { useCopy } from '../../shared/i18n';
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, ListTodo, RotateCcw, Users, X } from 'lucide-react';
import { simulationResponseSchema, type SimulationState } from '@ticktale/protocol';
import { http } from '../../shared/network';
import { GameRoom } from '../game/GameRoom';
import { createRemoteAdapter } from '../game/adapter/createRemoteAdapter';
import { remoteLogout } from '../account/remoteTransport';
import { SESSION_KEY } from '../../shared/session';
import { AppHeader } from '../../app/shell/AppHeader';
import { navigateView, replaceView, resetView } from '../../shared/viewHistory';
import type { AccountMenuProps } from '../../app/shell/AppHeader';
import { compactViewportQuery, useViewportMatch } from '../../shared/useViewportMatch';
import { Modal } from '../../shared/ui/Modal';
import type { RoomEntry, UserProfile } from '../../shared/types';
import { actorStorageKey, type SimulationSession } from './session';
import { useGuestExit } from './guest';
import { LiveProvider } from './live-storytelling/context';
import { NightObservationContext } from './NightEyes';
import { LiveSaveTitle } from './live-storytelling/LiveSaveTitle';
import { notify } from '../../shared/ui/useToast';
import './single-player.css';

type WorkspaceProps = { session: SimulationSession; onLeave(): void; onReconnect(): void } & (
  | { owner: UserProfile; onSwitch(state: SimulationState): void }
  | { owner?: undefined; onSwitch?: undefined }
);
export default function SimulationWorkspace({ session, owner, onLeave, onReconnect, onSwitch }: WorkspaceProps) {
  const { t } = useCopy();
  const { state, selectedActorId, restarting, error } = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const live = state.mode === 'live-storytelling';
  const [visited, setVisited] = useState(() => new Set([selectedActorId]));
  const [restartOpen, setRestartOpen] = useState(false);
  const [logoutOpen, setLogoutOpen] = useState(false);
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
    if (!owner) return;
    if (!live) try { sessionStorage.setItem(actorStorageKey(owner.id, state.id), selectedActorId); } catch { /* Selection still works without browser storage. */ }
    replaceView({ surface: 'single-player' }, `#single-player/${live ? 'live-storytelling/' : ''}${encodeURIComponent(state.id)}`);
    document.title = live ? '线下说书 · The TickTale' : '单人模拟 · The TickTale';
  }, [state.id, selectedActorId, owner?.id]);
  useEffect(() => {
    if (restarting) return;
    const refresh = () => { if (document.visibilityState !== 'hidden') void session.refresh().catch(() => {}); };
    // 线下说书进入时已有主持人的最新快照；模拟对局可能需要另一个玩家的视角。
    if (!live) refresh();
    const timer = setInterval(refresh, 1_500);
    document.addEventListener('visibilitychange', refresh);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [session, state.id, selectedActorId, restarting, live]);
  function select(actorId: string, task = false, panel?: 'role' | 'decisions' | 'vote') {
    session.selectActor(actorId);
    setControlsOpen(false);
    if (task) setFocus({ actorId, key: ++focusSequence.current, panel });
  }
  async function progress(taskId: string) {
    if (progressing) return;
    setProgressing(true);
    setControlsOpen(false);
    try { await session.progress(taskId); } catch (failure) { notify(failure instanceof Error ? failure.message : '推进失败，请重试', 'error'); }
    finally { setProgressing(false); }
  }
  const [creating,setCreating]=useState(false);
  async function nextTable(keepTable:boolean) {
    if (creating || restarting || state.liveLocked) return;
    setCreating(true);
    try {
      if (onSwitch) {
        const result = await session.runLiveSave(async () => {
          const current = session.getSnapshot().state.liveSave;
          if (!current) throw new Error('无法读取当前存档。');
          return simulationResponseSchema.parse(await http('/single-player/saves', keepTable
            ? { type:'copy', id:current.id, version:current.version } : { type:'new' }));
        });
        if (!result.state) throw new Error('未能打开新桌。');
        onSwitch(result.state);
      } else await session.restart(keepTable);
      setRestartOpen(false);
    } catch (error) { notify(error instanceof Error ? error.message : '重新开始失败，请重试。','error'); }
    finally {setCreating(false);}
  }
  async function restart() {
    setRestartOpen(false);
    try { await session.restart(); } catch (failure) { notify(failure instanceof Error ? failure.message : '重新开始失败，请重试', 'error'); }
  }
  async function logout() {
    try {
      await remoteLogout();
      try { sessionStorage.removeItem(SESSION_KEY); } catch { /* Cookie logout remains authoritative. */ }
      if (typeof BroadcastChannel !== 'undefined') { const channel = new BroadcastChannel('ticktale-auth'); channel.postMessage('logout'); channel.close(); }
      resetView();
    } catch (failure) { notify(failure instanceof Error ? failure.message : '退出失败，请重试', 'error'); }
    setLogoutOpen(false);
  }
  const currentActor = state.actors.find(actor => actor.id === selectedActorId);
  // Selection changes before the new actor's private snapshot has arrived.
  const switching = currentActor?.seat != null && state.snapshot.game && state.snapshot.game.self?.seat !== currentActor.seat;
  const roomHeadingControl = <button ref={controlsToggle} type="button" className="single-player-controls-toggle" aria-label={controlsOpen ? t('关闭侧边控制栏') : t('打开侧边控制栏')} aria-controls={controlsId} aria-expanded={controlsOpen} onClick={() => setControlsOpen(true)}><Users size={19} aria-hidden="true" /></button>;
  const account: AccountMenuProps | undefined = owner && {
    profile: owner,
    onProfile: () => { navigateView({ accountPage: 'profile' }, '#profile'); },
    onSettings: () => { navigateView({ accountPage: 'settings' }, '#settings'); },
    onFriends: () => { navigateView({ accountPage: 'friends' }, '#friends'); },
    onLogout: () => setLogoutOpen(true),
  };
  const workspace = <div className="single-player-app" data-controls-open={controlsOpen}>
    {!compact && <div className="single-player-header" inert={controlsOpen}>{account
      ? <AppHeader {...account} onHome={onLeave} />
      : <header className="app-header"><div className="brand"><img src="/compact/icon.webp" width="40" height="40" alt="" />
        <span className="brand__wordmark">The TickTale</span><span className="brand__divider" /><span className="brand__subtitle">血染钟楼</span></div>
        <span className="guest-session">{live ? '游客进度保留 24 小时' : '游客进度在 24 小时无操作后清除'}</span></header>}</div>}
    <div className="single-player-layout" data-live={live}>
      {controlsOpen && <button type="button" className="single-player-controls-backdrop" aria-label={t('关闭侧边控制栏')} tabIndex={-1} onClick={() => setControlsOpen(false)} />}
      {!live && <aside ref={controlsRef} id={controlsId} className="single-player-controls" aria-label={t('单人模拟控制')} role={compact && controlsOpen ? 'dialog' : undefined} aria-modal={compact && controlsOpen ? true : undefined} aria-hidden={compact && !controlsOpen ? true : undefined} inert={compact && !controlsOpen} onKeyDown={handleControlsKeyDown}
        onTransitionEnd={event => { if (controlsOpen && event.target === event.currentTarget && !controlsRef.current?.contains(document.activeElement)) controlsClose.current?.focus({ preventScroll: true }); }}>
        {compact && <button ref={controlsClose} type="button" className="icon-button single-player-controls-close" aria-label={t('关闭侧边控制栏')} onClick={() => setControlsOpen(false)}><X size={20} /></button>}
        <div className="single-player-heading"><div className="single-player-title-row">{compact && <button type="button" className="single-player-back back-button" onClick={onLeave} aria-label={owner ? t('返回大厅') : t('结束游客体验')}><ArrowLeft size={16} /></button>}<h1>{t('单人模拟')}</h1></div><p>{t('配置魔典、切换玩家视角，演练行动与裁决。演练对局不计入正式战绩。')}</p>
          {!owner && compact && <p>游客进度仅限当前浏览器，24 小时无操作后清除。</p>}</div>
        <section className="single-player-identities" aria-labelledby="simulation-identities-heading"><h2 id="simulation-identities-heading"><Users size={16} />{t('切换身份')}<span>{state.actors.length}</span></h2><div className="single-player-actor-list">{state.actors.map(actor => {
          const pending = switching ? 0 : state.tasks.filter(task => !task.hideActor && task.actorId === actor.id).length;
          return <button key={actor.id} className={`single-player-actor${actor.id === selectedActorId ? ' is-selected' : ''}`} aria-label={`切换到${actor.name}${pending ? `，${pending} 项待办` : ''}`} aria-pressed={actor.id === selectedActorId} onClick={() => select(actor.id)} disabled={restarting}><span className={`single-player-seat${actor.storyteller ? ' is-storyteller' : ''}`}>{actor.storyteller ? <BookOpen size={16} /> : actor.seat ?? '·'}</span><span className="single-player-actor-name"><strong>{!actor.storyteller && actor.seat === null ? '观众' : actor.name}</strong>{t('视角')}</span>{pending > 0 && <span className="single-player-pending-count" aria-label={`${pending} 项待办`}>{pending}</span>}</button>;
        })}</div></section>
        <section className="single-player-tasks" aria-labelledby="simulation-tasks-heading" aria-busy={progressing}><h2 id="simulation-tasks-heading"><ListTodo size={16} />{t('待办')}<span>{state.tasks.length}</span></h2>{state.tasks.length ? <ul>{state.tasks.map(task => <li key={task.id}><button onClick={() => task.action === 'progress' ? void progress(task.id) : select(task.actorId, true, task.panel)} disabled={restarting || progressing}><span>{switching && !task.action ? '切换到当前行动' : task.label}</span><ArrowRight size={14} /></button></li>)}</ul> : <p>{t('当前暂无待办，可分发角色或继续推进阶段。')}</p>}</section>
        <button className="button button--ghost single-player-restart" disabled={restarting} onClick={() => setRestartOpen(true)}><RotateCcw size={15} />{restarting ? t('正在重新开始…') : t('重新开始')}</button>
      </aside>}
      <div className="single-player-stage" aria-label={`当前身份：${currentActor?.name ?? t('说书人')}`} inert={controlsOpen}>
        {error && <div className="single-player-error" role="alert">{error}<button className="text-button" onClick={onReconnect}>{t('重试连接')}</button></div>}
        {restarting && <p className="single-player-restarting" role="status">{t('正在重置对局…')}</p>}
        {state.actors.filter(actor => live ? actor.id === state.hostId : actor.id === selectedActorId || visited.has(actor.id)).map(actor => <div key={`${state.id}:${actor.id}`} hidden={actor.id !== selectedActorId || restarting} className="single-player-identity-panel">
          <ActorRoom session={session} state={state} actor={actor} active={actor.id === selectedActorId && !restarting}
            focus={focus?.actorId === actor.id ? focus.key : undefined} focusTab={focus?.actorId === actor.id ? focus.panel : undefined}
            onLeave={onLeave} onSwitch={onSwitch} roomHeadingControl={compact && !live && actor.id === selectedActorId && !restarting ? roomHeadingControl : undefined}
            onRestart={() => setRestartOpen(true)} mobileAccount={account} />
        </div>)}
      </div>
    </div>
    {restartOpen && live && !state.liveLocked && <Modal title={t('重新开始')} dismissible={!creating} onClose={() => setRestartOpen(false)}
      footer={<>
        <button className="button button--secondary" disabled={creating} onClick={() => void nextTable(false)}>全新对局</button>
        <button className="button button--primary" disabled={creating} onClick={() => void nextTable(true)}><RotateCcw size={16} />同桌再来一局</button>
      </>}>
      <p>同桌再来一局会沿用当前剧本和以下座次、昵称，身份重新抽取。{!owner && '游客对局会覆盖当前进度。'}</p>
      <div className="distribution-review live-names">
        {state.actors.filter(a => a.seat !== null && a.seat <= state.snapshot.room.seatCount).sort((a,b) => a.seat! - b.seat!).map(a =>
          <div key={a.id}><span>{a.seat} 号</span><strong>{a.name}</strong></div>)}
      </div>
    </Modal>}
    {restartOpen && !live && <Modal title={t('重新开始演练对局？')} onClose={() => setRestartOpen(false)} footer={<><button className="button button--secondary" onClick={() => setRestartOpen(false)}>{t('继续当前对局')}</button><button className="button button--danger" onClick={() => void restart()}>{t('确认重新开始')}</button></>}><p>当前角色、决策与对局记录将被清空，新对局会自动安排虚拟玩家入座。</p></Modal>}
    {logoutOpen && <Modal title={t('确认退出登录？')} onClose={() => setLogoutOpen(false)} footer={<><button className="button button--secondary" onClick={() => setLogoutOpen(false)}>{t('取消')}</button><button className="button button--danger" onClick={() => void logout()}>确认退出</button></>}><p>当前对局会继续保留。下次使用同一账号进入即可恢复。</p></Modal>}
  </div>;
  return live ? <LiveProvider key={state.id} session={session} state={state}>{workspace}</LiveProvider> : workspace;
}

type Actor = SimulationState['actors'][number];
function ActorRoom({ session, state, actor, active, focus, focusTab, onLeave, onRestart, onSwitch, roomHeadingControl, mobileAccount }: { session: SimulationSession; state: SimulationState; actor: Actor; active: boolean; focus?: number; focusTab?: 'role' | 'decisions' | 'vote'; onLeave(): void; onRestart?(): void; onSwitch?(state: SimulationState): void; roomHeadingControl?: ReactNode; mobileAccount?: AccountMenuProps }) {
  const guest = useGuestExit() ? true : undefined;
  const room = useMemo<RoomEntry>(() => ({ id: state.snapshot.room.id, title: state.mode === 'live-storytelling' ? '线下说书' : '单人模拟', viewer: actor.storyteller ? 'storyteller' : actor.seat === null ? 'spectator' : 'player', mode: actor.storyteller ? 'created' : 'joined', profile: { guest, id: actor.id, username: actor.id, displayName: actor.name, email: '', createdAt: state.clockNow } }), [state.id, actor.id, actor.name, actor.storyteller, actor.seat, guest]);
  const live = state.mode === 'live-storytelling';
  const savedSetup = live || (!!state.liveSave && actor.storyteller);
  const adapterFactory = useCallback<typeof createRemoteAdapter>((entry, onRemoved) => createRemoteAdapter(entry, onRemoved, {
    connectionFactory: session.connectionFactory(actor.id), now: session.now, liveStorytelling: live,
    ...(savedSetup && { readPreparation: session.readPreparation, savePreparation: session.savePreparation }),
  }), [session, actor.id, live, savedSetup]);
  const save = live && state.liveSave;
  const view = state.nightObservation;
  const observation = active && !live && view && view.seat === actor.seat
    ? { view, setOpen: (open: boolean) => session.setNightEyes(actor.id, view.night, open) } : undefined;
  return <NightObservationContext.Provider value={observation}>
    <GameRoom room={room} roomHeadingControl={roomHeadingControl} mobileAccount={mobileAccount} adapterFactory={adapterFactory}
    renderRoomTitle={save && onSwitch ? (blocked, details) => <LiveSaveTitle session={session} current={save} onSwitch={onSwitch} blocked={blocked} details={details} /> : undefined}
    now={session.now} active={active} simulation hideHeader roomManagement={false} focusPanel={focus === undefined ? undefined : { key: focus, tab: focusTab ?? (actor.storyteller ? 'decisions' : 'role') }} onLeave={onLeave} onRestart={onRestart} onProfile={mobileAccount?.onProfile ?? onLeave} />
  </NightObservationContext.Provider>;
}
