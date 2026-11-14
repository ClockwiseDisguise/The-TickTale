import { useEffect, useState } from 'react';
import { LoaderCircle, UserRound } from 'lucide-react';
import { Avatar } from '../../shared/ui/Avatar';
import { EmptyState } from '../../shared/ui/EmptyState';
import { Modal } from '../../shared/ui/Modal';
import type { PublicUserProfile } from '../../shared/types';
import { remotePlayerProfile } from './remoteTransport';
import { MotionTabs } from '../../shared/motion';
import { GameHistory, GameStats } from './Records';

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; profile: PublicUserProfile; recordsHidden: boolean }
  | { status: 'unavailable' }
  | { status: 'error' };

const formatJoined = (time: number) => new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: 'long', day: 'numeric',
}).format(time);

export function PlayerProfileModal({ accountId, fallbackName, onClose }: {
  accountId: string; fallbackName: string; onClose(): void;
}) {
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [tab, setTab] = useState<'history' | 'stats'>('history');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setState({ status: 'loading' });
    void remotePlayerProfile(accountId)
      .then(result => {
        if (!active) return;
        setState(result
          ? { status: 'ready', profile: result.profile, recordsHidden: result.recordsHidden }
          : { status: 'unavailable' });
      })
      .catch(() => { if (active) setState({ status: 'error' }); });
    return () => { active = false; };
  }, [accountId, retry]);

  const name = state.status === 'ready' ? state.profile.displayName : fallbackName;
  return <Modal title={`${name}的主页`} onClose={onClose}
    footer={<button type="button" className="button button--secondary" onClick={onClose}>关闭</button>}>
    {state.status === 'loading' && <p className="player-profile__state" role="status"><LoaderCircle className="spin" size={18} />正在读取主页…</p>}
    {state.status === 'unavailable' && <EmptyState icon={<UserRound size={30} />} title="暂时无法查看该玩家主页" description="账号不存在或已停用。" />}
    {state.status === 'error' && <><EmptyState icon={<UserRound size={30} />} title="暂时无法读取主页" description="请检查网络连接后再试。" /><button type="button" className="button button--secondary" onClick={() => setRetry(value => value + 1)}>重新加载</button></>}
    {state.status === 'ready' && <><div className="player-profile">
      <Avatar profile={state.profile} size={88} />
      <h3>{state.profile.displayName}</h3>
      <p className="muted">@{state.profile.username}</p>
      <p className="player-profile__joined">加入钟楼于 {formatJoined(state.profile.createdAt)}</p>
      {state.recordsHidden && <p className="muted">该玩家未向你公开对局记录与统计</p>}
    </div>{!state.recordsHidden && <div className="player-records">
      <MotionTabs activeKey={tab} className="profile-tabs" label="玩家战绩">
        {(['history', 'stats'] as const).map(id => <button key={id} id={`player-tab-${id}`} type="button" role="tab" aria-selected={tab === id} tabIndex={tab === id ? 0 : -1} aria-controls={`player-panel-${id}`} onClick={() => setTab(id)}>{id === 'history' ? '对局回顾' : '胜率统计'}</button>)}
      </MotionTabs><section role="tabpanel" id={`player-panel-${tab}`} aria-labelledby={`player-tab-${tab}`}>
        {tab === 'history' ? <GameHistory key={accountId} accountId={accountId} /> : <GameStats key={accountId} accountId={accountId} />}
      </section></div>}</>}
  </Modal>;
}
