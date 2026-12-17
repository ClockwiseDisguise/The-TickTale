import { useEffect, useState } from 'react';
import { simulationResponseSchema, type SimulationOperation } from '@ticktale/protocol';
import { http, HttpFailure } from '../../shared/network';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { Modal } from '../../shared/ui/Modal';
import { loadSimulationWorkspace } from '../lobby/preloadPages';
import { GuestExit } from './guest';
import { SimulationSession } from './session';

const base = '/guest-storyteller';
type Workspace = Awaited<ReturnType<typeof loadSimulationWorkspace>>['default'];
type Loaded = { session: SimulationSession; Workspace: Workspace };

export function GuestStorytellerPage() {
  const [loaded, setLoaded] = useState<Loaded>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const [ending, setEnding] = useState(false);
  const [endError, setEndError] = useState('');
  useEffect(() => {
    let active = true;
    let session: SimulationSession | undefined;
    setLoaded(undefined);
    setError('');
    async function execute(id: string, operation: SimulationOperation) {
      try {
        return simulationResponseSchema.parse(await http(`${base}/${encodeURIComponent(id)}`, operation));
      } catch (failure) {
        if (active && failure instanceof HttpFailure && failure.status === 404 && failure.code === 'room-not-found') {
          setLoaded(undefined);
          setError('这局体验已结束。重新进入可以开启一局新的体验。');
        }
        throw failure;
      }
    }
    void (async () => {
      await Promise.resolve();
      if (!active) return;
      const [response, { default: Workspace }] = await Promise.all([
        http(base, { mode: 'live-storytelling' }), loadSimulationWorkspace(),
      ]);
      if (!active) return;
      const { state } = simulationResponseSchema.parse(response);
      if (state?.mode !== 'live-storytelling') throw new Error('未能创建游客对局');
      session = new SimulationSession(state, execute);
      setLoaded({ session, Workspace });
    })().catch(failure => {
      if (active) setError(failure instanceof HttpFailure && failure.status === 429
        ? '当前体验人数较多，请稍后再试。' : '暂时无法打开说书辅助，请检查网络后重试。');
    });
    return () => { active = false; session?.dispose(); };
  }, [attempt]);

  function leave() { setEndError(''); setLeaving(true); }
  async function end() {
    if (!loaded || ending) return;
    setEnding(true);
    try {
      await http(`${base}/${encodeURIComponent(loaded.session.getSnapshot().state.id)}/end`, {});
    } catch (failure) {
      if (!(failure instanceof HttpFailure && failure.status === 404)) {
        setEndError('暂时无法清除本局，请检查网络后重试。');
        setEnding(false);
        return;
      }
    }
    window.location.replace('/');
  }
  if (!loaded) return error ? <main className="single-player-loading panel">
    <h1>说书辅助</h1><p role="alert">{error}</p><div className="button-row">
      <a className="button button--secondary" href="/">返回首页</a>
      <button type="button" className="button button--primary" onClick={() => setAttempt(value => value + 1)}>重新进入</button>
    </div>
  </main> : <main className="loading-screen"><LoadingDots label="正在准备说书辅助…" /></main>;
  return <GuestExit.Provider value={leave}>
    <loaded.Workspace session={loaded.session} onLeave={leave} onReconnect={() => setAttempt(value => value + 1)} />
    {leaving && <Modal title="结束游客体验？" dismissible={!ending} onClose={() => setLeaving(false)}
      footer={<><button type="button" className="button button--secondary" disabled={ending} onClick={() => setLeaving(false)}>继续体验</button>
        <button type="button" className="button button--danger" disabled={ending} onClick={() => void end()}>清除本局并返回首页</button></>}>
      <p>结束后本局无法恢复。需要长期保存对局时，请登录后从「说书助手」新建对局。</p>
      {endError && <p role="alert">{endError}</p>}
    </Modal>}
  </GuestExit.Provider>;
}
