import { Moon } from 'lucide-react';
import { useLive } from '../../single-player/live-storytelling/context';
import { remoteWriteBlocked } from '../model';
import type { PanelProps } from '../panels/types';

export function FirstNightControl({ snapshot, send }: Pick<PanelProps, 'snapshot' | 'send'>) {
  const live = useLive();
  if (snapshot.lifecycle === 'starting') return <section className="game-section"><h3>正在分发角色</h3><p className="muted">如有待处理的发牌选择，请在「能力决策」中完成。</p></section>;
  return <section className="game-section first-night-control">
    <div>
      <h3>角色已分发</h3>
      {!live && <p className="muted settings-hint">玩家可以查看自己的角色。准备就绪后，由说书人开始首夜。</p>}
    </div>
    <button className="button button--primary" disabled={remoteWriteBlocked(snapshot)} onClick={() => send({ type: 'night' })}>
      <Moon size={17} />进入首夜
    </button>
  </section>;
}
