import { lazy, Suspense, useEffect, useState } from 'react';
import { ArrowLeft, BookOpen, BookOpenText, ShieldCheck, VenetianMask } from 'lucide-react';
import { EntryCard } from '../../shared/ui/EntryCard';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { simulationResponseSchema, type SimulationOperation, type SimulationState } from '@ticktale/protocol';
import { remoteCurrentProfile } from '../../shared/sessionApi';
import { http } from '../../shared/network';
import { saveSession } from '../../shared/session';
import { replaceView } from '../../shared/viewHistory';
import type { UserProfile } from '../../shared/types';
import { actorStorageKey, SimulationSession } from './session';
import { notify } from '../../shared/ui/useToast';
import './single-player.css';

const loadWorkspace = () => import('./SimulationWorkspace');
const SimulationWorkspace = lazy(loadWorkspace);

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
  const [loaded, setLoaded] = useState<{ owner: UserProfile; session: SimulationSession }>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  function enter(owner: UserProfile, state: SimulationState) {
    if (state.mode !== (live ? 'live-storytelling' : 'manual')) throw new Error('对局模式不匹配，请重新进入。');
    setLoaded({ owner, session: new SimulationSession(state, execute, live ? state.hostId : savedActor(owner.id, state)) });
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
    // 选择页先显示，房间和行动卡在后台加载。直接打开存档时与服务端恢复并行。
    void loadWorkspace().catch(() => { /* lazy renders the route error if loading still fails. */ });
    if (mode === 'choose') return;
    let active = true;
    setError('');
    void (async () => {
      const [owner, response] = await Promise.all([
        remoteCurrentProfile(),
        http(live ? '/single-player?mode=live-storytelling' : '/single-player'),
      ]);
      if (!active) return;
      saveSession(owner);
      const current = simulationResponseSchema.parse(response);
      const state = current.state ?? simulationResponseSchema.parse(await http('/single-player', { mode })).state;
      if (!active) return;
      if (!state) throw new Error('对局尚未创建，请重试');
      enter(owner, state);
    })().catch(failure => {
      if (!active) return;
      setError(failure instanceof Error ? failure.message : '暂时无法打开说书助手');
    });
    return () => { active = false; };
  }, [attempt, mode, loaded]);
  if (mode === 'choose') {
    return <div className="account-shell">
      <main className="account-main identity-page">
        <button type="button" className="back-link" onClick={onLeave}><ArrowLeft size={16} />返回大厅</button>
        <div className="center-heading"><h1>说书助手</h1><p>现场主持，或独自推演。</p></div>
        <div className="identity-cards">
          <EntryCard variant="player" icon={BookOpenText} title="说书辅助" description="按现场座次主持真人对局"
            details={['安排座位和角色', '向玩家单独展示信息', '记录提名与投票']}
            action="进入说书辅助" onClick={() => setMode('live-storytelling')} />
          <EntryCard variant="storyteller" icon={VenetianMask} title="模拟对局" description="一人分饰多角，练习说书与裁决"
            details={['为虚拟玩家分配角色', '切换说书人和玩家视角', '逐步推演行动与结算']}
            action="进入模拟对局" onClick={() => setMode('manual')} />
        </div>
        <p className="identity-note"><ShieldCheck size={15} />两种模式分别保存进度。</p>
      </main>
    </div>;
  }
  const loading = <main className="loading-screen"><LoadingDots label="正在准备说书助手…" /></main>;
  if (!loaded && !error) return loading;
  if (!loaded) return <main className="single-player-loading panel"><BookOpen size={36} /><h1>说书助手</h1>
    <p role="alert">{error}</p><div className="button-row">
      <button className="button button--secondary" onClick={onLeave}>返回大厅</button>
      <button className="button button--primary" onClick={() => setAttempt(value => value + 1)}>重新连接</button>
    </div>
  </main>;
  return <Suspense fallback={loading}><SimulationWorkspace session={loaded.session} owner={loaded.owner} onLeave={live ? backToModes : onLeave}
    onSwitch={state => enter(loaded.owner, state)} onReconnect={() => { setLoaded(undefined); setAttempt(value => value + 1); }} /></Suspense>;
}
