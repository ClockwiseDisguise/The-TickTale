import { useCopy } from '../../shared/i18n';
import { useEffect, useState } from 'react';
import { UserRound } from 'lucide-react';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { Avatar } from '../../shared/ui/Avatar';
import { EmptyState } from '../../shared/ui/EmptyState';
import { Modal } from '../../shared/ui/Modal';
import type { PublicUserProfile } from '../../shared/types';
import { useRemarkName } from '../friends/remarkStore';
import { remotePlayerProfile } from './remoteTransport';
import { GameStats } from './Records';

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
  const { t } = useCopy();
  const [state, setState] = useState<LoadState>({ status: 'loading' });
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
  const titleName = useRemarkName(accountId, name);
  return <Modal title={`${titleName}的主页`} onClose={onClose}
    footer={<button type="button" className="button button--secondary" onClick={onClose}>{t('关闭')}</button>}>
    {state.status === 'loading' && <LoadingDots label={t('正在读取主页…')} />}
    {state.status === 'unavailable' && <EmptyState icon={<UserRound size={30} />} title={t('暂时无法查看该玩家主页')} description={t('账号不存在或已停用。')} />}
    {state.status === 'error' && <><EmptyState icon={<UserRound size={30} />} title={t('暂时无法读取主页')} description={t('请检查网络连接后再试。')} /><button type="button" className="button button--secondary" onClick={() => setRetry(value => value + 1)}>{t('重新加载')}</button></>}
    {state.status === 'ready' && <><div className="player-profile">
      <Avatar profile={state.profile} size={88} />
      <h3>{state.profile.displayName}</h3>
      <p className="muted">@{state.profile.username}</p>
      <p className="player-profile__joined">{formatJoined(state.profile.createdAt)} {t('加入')}</p>
      {state.recordsHidden && <p className="muted">{t('该玩家未向你公开胜率统计')}</p>}
    </div>{!state.recordsHidden && <div className="player-records">
      <h3>{t('胜率统计')}</h3><GameStats key={accountId} accountId={accountId} /></div>}</>}
  </Modal>;
}
