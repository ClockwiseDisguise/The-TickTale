import { useCopy, useLocale } from '../../shared/i18n';
import { useEffect, useLayoutEffect, useState } from 'react';
import { BookOpen, LockKeyhole } from 'lucide-react';
import { simulationResponseSchema, type SimulationOperation } from '@ticktale/protocol';
import { http, HttpFailure } from '../../shared/network';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { Modal } from '../../shared/ui/Modal';
import { GuestExit } from './guest';
import { RoomNotice } from '../notices/Notices';
import { guestBase, guestSimulationBase, manualProgressKey, openGuestTable, previousKey as storyProgressKey } from './guestApi';
import { SimulationSession } from './session';
import SimulationWorkspace from './SimulationWorkspace';
import './guest-progress.css';

// 只记下本浏览器曾打开过游客局。恢复权限始终来自服务器校验的 HttpOnly Cookie。
function rememberProgress(previousKey: string) {
  try {
    const previous = localStorage.getItem(previousKey) === '1';
    localStorage.setItem(previousKey, '1');
    return previous;
  } catch { return false; }
}

type Notice = 'resume' | 'missing';
const savedTime = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });

function GuestProgress({ session, notice, enter }: { session: SimulationSession; notice: Notice; enter(): void }) {
  const { t } = useCopy();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { liveSave, liveLocked } = session.getSnapshot().state;
  const save = liveLocked ? undefined : liveSave;
  const missing = notice === 'missing';
  async function resume(restart = false) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      // 页面可能已在后台停留很久，先核实本局及交接锁状态，再挂载主持视角。
      if (restart) await session.restart();
      else await session.refresh();
      enter();
    } catch {
      setConfirming(false);
      setError('暂时无法进入对局，请检查网络并重新加载。');
      setBusy(false);
    }
  }
  return <main className="single-player-loading panel guest-progress">
    {liveLocked ? <LockKeyhole aria-hidden="true" size={32} /> : <BookOpen aria-hidden="true" size={32} />}
    <h1>{missing ? '未找到上次进度' : save?.finished ? '上次对局已结束' : '找到上次对局'}</h1>
    {missing ? <p>游客进度保留 24 小时。请确认使用原来的浏览器，且未清除网站数据。</p>
      : liveLocked ? <p>本局已锁定，请由说书人输入解锁码。</p>
      : save && <div className="guest-progress__summary">
        <strong>{save.scriptName || '尚未选择剧本'}</strong>
        <span>{save.seatCount} 人 · {save.phase}</span>
        <p>上次保存于 <time dateTime={new Date(save.updatedAt).toISOString()}>{savedTime.format(save.updatedAt)}</time></p>
      </div>}
    {error && <p role="alert">{error} <button type="button" className="text-button" onClick={() => location.reload()}>{t('重新加载')}</button></p>}
    <div className="guest-progress__actions">
      <button type="button" className="button button--primary" disabled={busy} onClick={() => void resume()}>
        {busy ? '正在进入…' : missing ? '开始新局' : save?.finished ? '查看上次对局' : '继续上次对局'}
      </button>
      {!missing && !liveLocked && <button type="button" className="button button--secondary" disabled={busy}
        onClick={() => setConfirming(true)}>{t('重新开始')}</button>}
    </div>
    <a className="text-button" href="/">返回首页</a>
    {confirming && <Modal title="清除上次进度并重新开始？" dismissible={!busy} onClose={() => setConfirming(false)}
      footer={<><button type="button" className="button button--secondary" disabled={busy} onClick={() => setConfirming(false)}>{t('取消')}</button>
        <button type="button" className="button button--danger" disabled={busy} onClick={() => void resume(true)}>{t('确认重新开始')}</button></>}>
      <p>重新开始后，无法再继续上次对局。</p>
    </Modal>}
  </main>;
}

export function GuestStorytellerPage({ initialRequest, mode = 'live-storytelling', onHome }: {
  initialRequest?: ReturnType<typeof openGuestTable>; mode?: 'live-storytelling' | 'manual'; onHome?(): void;
}) {
  const { t } = useCopy();
  // The standalone storyteller entry does not mount App's document language effect.
  const locale = useLocale();
  useLayoutEffect(() => { document.documentElement.lang = locale; }, [locale]);
  const manual = mode === 'manual';
  const base = manual ? guestSimulationBase : guestBase;
  const previousKey = manual ? manualProgressKey : storyProgressKey;
  const title = manual ? t('单人模拟') : t('线下说书');
  const [loaded, setLoaded] = useState<SimulationSession>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState<Notice>();
  const [leaving, setLeaving] = useState<'choose' | 'clear'>();
  const [ending, setEnding] = useState<'keep' | 'end'>();
  const [endError, setEndError] = useState('');
  useEffect(() => {
    document.title = title + ' · The TickTale';
    let active = true;
    let session: SimulationSession | undefined;
    setLoaded(undefined);
    setError('');
    setLeaving(undefined);
    setEnding(undefined);
    async function execute(id: string, operation: SimulationOperation) {
      try {
        return simulationResponseSchema.parse(await http(`${base}/${encodeURIComponent(id)}`, operation));
      } catch (failure) {
        if (active && failure instanceof HttpFailure && failure.status === 404 && failure.code === 'room-not-found') {
          setLoaded(undefined);
          setError('本页已断开，请重新进入以恢复进度。已过期或已清除的对局无法恢复。');
        }
        throw failure;
      }
    }
    void (async () => {
      await Promise.resolve();
      if (!active) return;
      const result = await (attempt === 0 && initialRequest ? initialRequest : openGuestTable(mode));
      if (!active) return;
      if ('failure' in result) throw result.failure;
      const { state, guestResumed, guestExpired } = simulationResponseSchema.parse(result.response);
      if (state?.mode !== mode) throw new Error('未能创建游客对局');
      const previous = rememberProgress(previousKey);
      setNotice(guestResumed ? 'resume' : guestExpired || (guestResumed === false && previous) ? 'missing' : undefined);
      session = new SimulationSession(state, execute);
      setLoaded(session);
    })().catch(failure => {
      if (active) setError(failure instanceof HttpFailure && failure.status === 429
        ? '当前体验人数较多，请稍后再试。' : failure instanceof HttpFailure && failure.code === 'invalid-game'
        ? '暂时无法恢复上次对局，请稍后重试。' : `暂时无法打开${title}，请检查网络后重试。`);
    });
    return () => { active = false; session?.dispose(); };
  }, [attempt, initialRequest, mode]);

  function leave() { setEndError(''); setLeaving('choose'); }
  async function finish(action: 'keep' | 'end') {
    if (!loaded || ending) return;
    setEnding(action);
    setEndError('');
    try {
      if (action === 'keep') await loaded.flushPreparation();
      const response = await http<{ ok: boolean }>(`${base}/${encodeURIComponent(loaded.getSnapshot().state.id)}/${action}`, {});
      if (!response.ok) throw new Error();
    } catch (failure) {
      setEndError(failure instanceof HttpFailure && failure.status === 404
        ? '本页已失效，请重新加载并核对进度。'
        : action === 'keep' ? '未能确认进度已保留，请检查网络后重试。' : '暂时无法清除本局，请检查网络后重试。');
      setEnding(undefined);
      return;
    }
    if (action === 'end') {
      try { localStorage.removeItem(previousKey); } catch { /* 浏览器已禁用存储。 */ }
    }
    if (onHome) onHome();
    else location.replace('/');
  }
  if (!loaded) return error ? <main className="single-player-loading panel">
    <h1>{title}</h1>
    <RoomNotice mode={manual ? 'simulation' : 'storyteller'} setup voice={false} ai={false} />
    <p role="alert">{error}</p><div className="button-row">
      <a className="button button--secondary" href="/">返回首页</a>
      <button type="button" className="button button--primary" onClick={() => setAttempt(value => value + 1)}>重新进入</button>
    </div>
  </main> : <main className="loading-screen"><LoadingDots delayMs={0} label="正在连接对局…" /></main>;
  if (notice) return <GuestProgress session={loaded} notice={notice} enter={() => setNotice(undefined)} />;
  return <GuestExit.Provider value={leave}>
    <SimulationWorkspace session={loaded} onLeave={leave} onReconnect={() => setAttempt(value => value + 1)} />
    {leaving === 'choose' && <Modal title="结束游客体验？" dismissible={!ending} onClose={() => setLeaving(undefined)}
      footer={<div className="guest-progress__actions">
        <button type="button" className="button button--primary" disabled={!!ending} onClick={() => void finish('keep')}>
          {ending ? '正在保留进度…' : '保留进度并返回首页'}
        </button>
        <button type="button" className="button button--secondary" disabled={!!ending} onClick={() => setLeaving(undefined)}>继续体验</button>
        <button type="button" className="button button--ghost" disabled={!!ending}
          onClick={() => { setEndError(''); setLeaving('clear'); }}>清除本局</button>
      </div>}>
      <p>保留进度后，24 小时内可用同一浏览器继续本局。请勿清除网站数据。</p>
      {endError && <p role="alert">{endError}</p>}
    </Modal>}
    {leaving === 'clear' && <Modal title="确认清除本局？" dismissible={!ending} onClose={leave}
      footer={<><button type="button" className="button button--secondary" disabled={!!ending} onClick={leave}>{t('取消')}</button>
        <button type="button" className="button button--danger" disabled={!!ending} onClick={() => void finish('end')}>
          {ending ? '正在清除…' : '确认清除并返回首页'}
        </button></>}>
      <p>清除后无法再继续本局。管理员仍可查看近 90 天的游戏进度和操作记录。</p>
      {endError && <p role="alert">{endError}</p>}
    </Modal>}
  </GuestExit.Provider>;
}
