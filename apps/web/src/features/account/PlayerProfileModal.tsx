import { useEffect, useState } from 'react';
import { LoaderCircle, UserRound } from 'lucide-react';
import { Avatar, EmptyState, Modal } from '../../shared/ui';
import type { PublicUserProfile } from '../../shared/types';
import { remotePlayerProfile } from './remoteTransport';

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
  }, [accountId]);

  const name = state.status === 'ready' ? state.profile.displayName : fallbackName;
  return <Modal title={`${name}的主页`} onClose={onClose}
    footer={<button type="button" className="button button--secondary" onClick={onClose}>关闭</button>}>
    {state.status === 'loading' && <p className="player-profile__state" role="status"><LoaderCircle className="spin" size={18} />正在读取主页…</p>}
    {state.status === 'unavailable' && <EmptyState icon={<UserRound size={30} />} title="暂时无法查看该玩家主页" description="账号不存在或已停用。" />}
    {state.status === 'error' && <EmptyState icon={<UserRound size={30} />} title="暂时无法读取主页" description="请检查网络连接后再试。" />}
    {state.status === 'ready' && <div className="player-profile">
      <Avatar profile={state.profile} size={88} />
      <h3>{state.profile.displayName}</h3>
      <p className="muted">@{state.profile.username}</p>
      <p className="player-profile__joined">加入钟楼于 {formatJoined(state.profile.createdAt)}</p>
      {state.recordsHidden && <p className="muted">该玩家未向你公开对局记录与统计</p>}
    </div>}
  </Modal>;
}
