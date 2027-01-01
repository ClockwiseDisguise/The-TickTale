import { useCopy } from '../../shared/i18n';
import { lazy, useEffect, useState } from 'react';
import { BookOpen } from 'lucide-react';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { simulationResponseSchema, type SimulationOperation, type SimulationState } from '@ticktale/protocol';
import { remoteCurrentProfile } from '../../shared/sessionApi';
import { http, HttpFailure } from '../../shared/network';
import { saveSession } from '../../shared/session';
import type { UserProfile } from '../../shared/types';
import { actorStorageKey, SimulationSession } from './session';
import { loadSimulationWorkspace } from '../lobby/preloadPages';
import { RoomNotice } from '../notices/Notices';
import { notify } from '../../shared/ui/useToast';
import { isSaveRestoreFailure } from './live-storytelling/saveErrors';

const GuestTable = lazy(() => import('./GuestStorytellerPage').then(module => ({ default: module.GuestStorytellerPage })));
const LiveSaveRecovery = lazy(() => import('./live-storytelling/LiveSaveTitle').then(module => ({ default: module.LiveSaveRecovery })));

type WorkspaceView = Awaited<ReturnType<typeof loadSimulationWorkspace>>['default'];

function savedActor(ownerId: string, state: SimulationState) {
  try { return sessionStorage.getItem(actorStorageKey(ownerId, state.id)) ?? state.hostId; } catch { return state.hostId; }
}
async function execute(id: string, operation: SimulationOperation) {
  return simulationResponseSchema.parse(await http(`/single-player/${encodeURIComponent(id)}`, operation));
}

export type SinglePlayerMode = 'manual' | 'live-storytelling';

export function SinglePlayerPage({ onLeave, initialMode: mode = 'manual' }: { onLeave(): void; initialMode?: SinglePlayerMode }) {
  const { t } = useCopy();
  const live = mode === 'live-storytelling';
  const title = live ? t('线下说书') : t('单人模拟');
  const [loaded, setLoaded] = useState<{ owner: UserProfile; session: SimulationSession; Workspace: WorkspaceView }>();
  const [guest, setGuest] = useState(false);
  const [error, setError] = useState<{ message: string; recover?(state: SimulationState): void }>();
  const [attempt, setAttempt] = useState(0);
  function enter(owner: UserProfile, state: SimulationState, Workspace: WorkspaceView) {
    if (state.mode !== (live ? 'live-storytelling' : 'manual')) throw new Error('对局模式不匹配，请重新进入。');
    setError(undefined);
    setLoaded({ owner, Workspace, session: new SimulationSession(state, execute, live ? state.hostId : savedActor(owner.id, state)) });
  }
  async function leaveLiveGame() {
    try { await loaded?.session.flushPreparation(); }
    catch (failure) {
      notify(failure instanceof Error ? failure.message : '开局配置尚未保存，请重试。', 'error');
      return;
    }
    onLeave();
  }
  useEffect(() => () => loaded?.session.dispose(), [loaded]);
  useEffect(() => {
    document.title = `${title} · The TickTale`;
    if (loaded) return;
    let active = true;
    setError(undefined);
    async function openSession() {
      // 先核实联机身份，避免游客从旧书签触发账号存档请求。
      const owner = await remoteCurrentProfile(true).catch(error => {
        if (error instanceof HttpFailure && error.status === 401) return null;
        throw error;
      });
      if (!active) return;
      if (!owner || owner.guest) {
        // 已登录账号的旧书签带有实例 ID，不能把它当成游客局的入口。
        if (location.hash.startsWith('#single-player/') && location.hash !== '#single-player/' + mode) { onLeave(); return; }
        setGuest(true);
        return;
      }
      saveSession(owner);
      // POST 会优先恢复账号的当前存档，仅在没有存档时新建。
      let response;
      try {
        response = await (live ? http('/single-player', { mode }) : http('/single-player'));
      } catch (failure) {
        if (live && isSaveRestoreFailure(failure)) return { owner, state: null };
        throw failure;
      }
      if (!active) return;
      let { state } = simulationResponseSchema.parse(response);
      if (!state && !live) state = simulationResponseSchema.parse(await http('/single-player', { mode })).state;
      if (!active) return;
      if (!state) throw new Error('对局尚未创建，请重试');
      return { owner, state };
    }
    void (async () => {
      // 跳过 StrictMode 已卸载的入口。下载工作台无需等待身份核实。
      await Promise.resolve();
      if (!active) return;
      const [session, { default: Workspace }] = await Promise.all([openSession(), loadSimulationWorkspace()]);
      if (!active || !session) return;
      if (session.state) enter(session.owner, session.state, Workspace);
      else setError({
        message: '无法恢复上次对局。原存档已保留，你可以切换存档或新建对局。',
        recover: state => enter(session.owner, state, Workspace),
      });
    })().catch(failure => {
      if (!active) return;
      active = false;
      setError({ message: failure instanceof Error ? failure.message : `${title}暂时无法打开` });
    });
    return () => { active = false; };
  }, [attempt, mode, loaded]);
  if (guest) return <GuestTable mode={mode} onHome={onLeave} />;
  if (!loaded && !error) return <main className="loading-screen"><LoadingDots label={`正在准备${title}…`} /></main>;
  if (!loaded) return <main className="single-player-loading panel"><BookOpen size={36} /><h1>{title}</h1>
    <RoomNotice mode={live ? 'storyteller' : 'simulation'} setup voice={false} ai={false} />
    <p role="alert">{error?.message}</p><div className="button-row">
      <button className="button button--secondary" onClick={onLeave}>{t('返回大厅')}</button>
      <button className={error?.recover ? 'button button--secondary' : 'button button--primary'} onClick={() => setAttempt(value => value + 1)}>{t('重新连接')}</button>
      {error?.recover && <LiveSaveRecovery onSwitch={error.recover} />}
    </div>
  </main>;
  return <loaded.Workspace session={loaded.session} owner={loaded.owner} onLeave={live ? leaveLiveGame : onLeave}
    onSwitch={state => enter(loaded.owner, state, loaded.Workspace)} onReconnect={() => { setLoaded(undefined); setAttempt(value => value + 1); }} />;
}
