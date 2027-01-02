import { Moon } from 'lucide-react';
import { useLive } from '../../single-player/live-storytelling/context';
import { remoteWriteBlocked } from '../model';
import type { PanelProps } from '../panels/types';
export function FirstNightControl({ snapshot, send }: Pick<PanelProps, 'snapshot' | 'send'>) {
  const live = useLive();

  if (snapshot.lifecycle === 'starting') return <section className="game-section"><h3>正在分发角色</h3><p className="muted">请在「能力决策」中完成待处理的发牌选择。</p></section>;
  return <section className="game-section first-night-control">
    <div>
      <h3>角色已分发</h3>
      {live?.returned && <p className="muted settings-hint">{live.returned.demon.role==='lordoftyphon'
        ? live.returned.puppet?'入夜后分配两侧爪牙，确认提线木偶。':'入夜后分配两侧爪牙并告知身份。'
        :'入夜后选择提线木偶。'}</p>}
      {!live && <p className="muted settings-hint">玩家可以查看自己的角色。准备就绪后，由说书人开始首夜。</p>}
    </div>
    <button className="button button--primary" disabled={live?.busy || remoteWriteBlocked(snapshot)}
      onClick={() => live?.returned ? live.startFirstNight() : send({type:'night'})}>
      <Moon size={17} />进入首夜
    </button>
  </section>;
}
