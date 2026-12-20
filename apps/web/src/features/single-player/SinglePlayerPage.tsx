import { useEffect, useState } from 'react';
import { ArrowLeft, BookMarked, BookOpen, ShieldCheck } from 'lucide-react';
import { PlayingCards } from '../../shared/ui/icons';
import { EntryCard } from '../../shared/ui/EntryCard';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { simulationResponseSchema, type SimulationOperation, type SimulationState } from '@ticktale/protocol';
import { remoteCurrentProfile } from '../../shared/sessionApi';
import { http } from '../../shared/network';
import { saveSession, SESSION_KEY, readSessionProfile } from '../../shared/session';
import { replaceView } from '../../shared/viewHistory';
import type { UserProfile } from '../../shared/types';
import { actorStorageKey, SimulationSession } from './session';
import { loadSimulationWorkspace } from '../lobby/preloadPages';
import { notify } from '../../shared/ui/useToast';
import { AppHeader } from '../../app/shell/AppHeader';
import { Modal } from '../../shared/ui/Modal';
import { remoteLogout } from '../account/remoteTransport';

type WorkspaceView = Awaited<ReturnType<typeof loadSimulationWorkspace>>['default'];

function savedActor(ownerId: string, state: SimulationState) {
  try { return sessionStorage.getItem(actorStorageKey(ownerId, state.id)) ?? state.hostId; } catch { return state.hostId; }
}
async function execute(id: string, operation: SimulationOperation) {
  return simulationResponseSchema.parse(await http(`/single-player/${encodeURIComponent(id)}`, operation));
}

type Mode = 'choose' | 'manual' | 'live-storytelling';

export function SinglePlayerPage({ onLeave, initialMode = 'manual' }: { onLeave(): void; initialMode?: Mode }) {
  const [mode, setMode] = useState(initialMode);
  const live = mode === 'live-storytelling';
  const [profile] = useState(readSessionProfile);
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [loaded, setLoaded] = useState<{ owner: UserProfile; session: SimulationSession; Workspace: WorkspaceView }>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  async function logout() {
    try {
      await remoteLogout();
      try { sessionStorage.removeItem(SESSION_KEY); } catch { /* Cookie logout remains authoritative. */ }
      if (typeof BroadcastChannel !== 'undefined') { const channel = new BroadcastChannel('ticktale-auth'); channel.postMessage('logout'); channel.close(); }
      location.hash = 'login';
    } catch (failure) { notify(failure instanceof Error ? failure.message : '退出失败，请重试', 'error'); }
    setLogoutOpen(false);
  }
  function enter(owner: UserProfile, state: SimulationState, Workspace: WorkspaceView) {
    if (state.mode !== (live ? 'live-storytelling' : 'manual')) throw new Error('对局模式不匹配，请重新进入。');
    setLoaded({ owner, Workspace, session: new SimulationSession(state, execute, live ? state.hostId : savedActor(owner.id, state)) });
  }
  async function backToModes() {
    try { await loaded?.session.flushPreparation(); }
    catch (failure) {
      notify(failure instanceof Error ? failure.message : '开局配置尚未保存，请重试。', 'error');
      return;
    }
    replaceView({ surface: 'single-player' }, '#single-player');
    setMode('choose'); setLoaded(undefined); setError('');
  }
  useEffect(() => () => loaded?.session.dispose(), [loaded]);
  useEffect(() => {
    document.title = '说书助手 · The TickTale';
    if (loaded) return;
    if (mode === 'choose') {
      if (profile?.guest) { onLeave(); return; }
      void loadSimulationWorkspace().catch(() => { /* 进入对局时重试。 */ });
      return;
    }
    let active = true;
    setError('');
    void (async () => {
      // 跳过已在本轮卸载的入口，避免 StrictMode 重复请求开局。
      await Promise.resolve();
      if (!active) return;
      // 先核实联机身份，避免游客从旧书签触发账号存档请求。
      const owner = await remoteCurrentProfile();
      if (!active) return;
      saveSession(owner);
      if (owner.guest) { onLeave(); return; }
      // POST 会优先恢复账号的当前存档，仅在没有存档时新建。
      const [response, { default: Workspace }] = await Promise.all([
        live ? http('/single-player', { mode }) : http('/single-player'),
        loadSimulationWorkspace(),
      ]);
      if (!active) return;
      let { state } = simulationResponseSchema.parse(response);
      if (!state && !live) state = simulationResponseSchema.parse(await http('/single-player', { mode })).state;
      if (!active) return;
      if (!state) throw new Error('对局尚未创建，请重试');
      enter(owner, state, Workspace);
    })().catch(failure => {
      if (!active) return;
      setError(failure instanceof Error ? failure.message : '暂时无法打开说书助手');
    });
    return () => { active = false; };
  }, [attempt, mode, loaded]);
  if (mode === 'choose') {
    return <div className="account-shell">
      <AppHeader profile={profile} onHome={onLeave} onProfile={() => { location.hash = 'profile'; }} onSettings={() => { location.hash = 'settings'; }}
        onFriends={() => { location.hash = 'friends'; }} onLogout={() => setLogoutOpen(true)} />
      <main className="account-main identity-page">
        <button type="button" className="back-link" onClick={onLeave}><ArrowLeft size={16} />返回大厅</button>
        <div className="center-heading"><h1>说书助手</h1><p>这次是为现场玩家主持，还是自己练习？</p></div>
        <div className="identity-cards">
          <EntryCard variant="player" icon={BookMarked} title="说书辅助" description="线下真人对局，只有说书人需要登录"
            details={['玩家无需加入房间', '按现场座次填写昵称、分配角色', '代录玩家选择，记录提名与投票']}
            action="主持线下对局" onClick={() => setMode('live-storytelling')} />
          <EntryCard variant="storyteller" icon={PlayingCards} title="模拟对局" description="一个人扮演说书人和所有玩家"
            details={['系统自动安排虚拟玩家入座', '点击待办，切换到对应的玩家视角', '为每名玩家做选择，练习说书与裁决']}
            action="独自模拟对局" onClick={() => setMode('manual')} />
        </div>
        <p className="identity-note"><ShieldCheck size={15} />两种模式分别保存进度。</p>
      </main>
      {logoutOpen && <Modal title="确认退出登录？" onClose={() => setLogoutOpen(false)} footer={<><button type="button" className="button button--ghost" onClick={() => setLogoutOpen(false)}>取消</button><button type="button" className="button button--danger" onClick={() => void logout()}>确认退出</button></>}><p>确认退出当前账号？</p></Modal>}
    </div>;
  }
  if (!loaded && !error) return <main className="loading-screen"><LoadingDots label="正在准备说书助手…" /></main>;
  if (!loaded) return <main className="single-player-loading panel"><BookOpen size={36} /><h1>说书助手</h1>
    <p role="alert">{error}</p><div className="button-row">
      <button className="button button--secondary" onClick={onLeave}>返回大厅</button>
      <button className="button button--primary" onClick={() => setAttempt(value => value + 1)}>重新连接</button>
    </div>
  </main>;
  return <loaded.Workspace session={loaded.session} owner={loaded.owner} onLeave={live ? backToModes : onLeave}
    onSwitch={state => enter(loaded.owner, state, loaded.Workspace)} onReconnect={() => { setLoaded(undefined); setAttempt(value => value + 1); }} />;
}
