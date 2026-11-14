import { Moon, Sun } from 'lucide-react';
import { EmptyState } from '../../../shared/ui/EmptyState';
import { VotingPanel } from '../day/VotingPanel';
import { JournalList } from '../journal/JournalList';
import { isStoryteller, remoteWriteBlocked } from '../model';
import { ActionCard } from '../night/ActionCard';
import { NightQueue } from '../night/NightQueue';
import { FirstNightControl } from '../preparation/FirstNightControl';
import { PlayerSelection } from '../selection/SelectionChoices';
import { GrimoireControls } from './GrimoirePanel';
import type { AskConfirm, PanelProps } from './types';

export function DecisionsPanel(props: PanelProps & { confirm: AskConfirm }) {
  const { snapshot, send, begin, now, confirm } = props;
  if (!isStoryteller(snapshot)) return null;
  const action = snapshot.queue.find(item => item.decision && ['active', 'delegated'].includes(item.status));
  return <div className="game-panel-body game-stack">
    {snapshot.phase === 'setup' && (action ? <ActionCard key={action.id} action={action} snapshot={snapshot} begin={begin} send={send} host now={now} /> : snapshot.rolesDealt ? <FirstNightControl snapshot={snapshot} send={send} /> : <EmptyState title="暂无待决策行动" description="分发角色并进入首夜后，行动队列和决策卡片会出现在这里。" icon={<Moon size={30} />} />)}
    {snapshot.phase === 'night' && <><NightQueue snapshot={snapshot} />{snapshot.grimoire?.id ? <GrimoireControls snapshot={snapshot} send={send} now={now} /> : action ? <><ActionCard key={action.id} action={action} snapshot={snapshot} begin={begin} send={send} host now={now} /></> : <section className="dawn-review"><Sun size={30} /><h3>黎明结算</h3><p>夜晚队列已完成。审核死亡、复活与状态变化后，迎接白天。</p><JournalList entries={snapshot.journal.filter(entry => entry.phase === 'night' && entry.day + 1 === snapshot.round && (entry.category === 'state' || entry.category === 'ruling' || entry.event.type === 'death.resolved'))} seats={snapshot.seats} /><button className="button button--primary button--wide" disabled={remoteWriteBlocked(snapshot)} onClick={() => confirm('确认黎明结算', '公开本夜死亡与复活结果，并进入白天。', () => send({ type: 'dawn' }))}>确认结算，进入白天</button></section>}</>}
    {snapshot.phase === 'day' && <>{action && <ActionCard key={action.id} action={action} snapshot={snapshot} begin={begin} send={send} host now={now} />}<VotingPanel {...props} /></>}
    {(snapshot.phase === 'night' || snapshot.phase === 'day') && <details className="game-section"><summary>说书人裁定死亡</summary><p className="muted">由服务器处理死亡与角色效果。</p><PlayerSelection snapshot={snapshot} begin={begin} eligible={snapshot.seats.filter(seat => seat.playerId && seat.alive).map(seat => seat.id)} label="选择裁定死亡的玩家" disabled={remoteWriteBlocked(snapshot)} onChange={ids => { const seat = snapshot.seats.find(seat => seat.id === ids[0]); if (seat) confirm('裁定死亡', `确认裁定 ${seat.name} 死亡？`, () => send({ type: 'storytellerKill', id: seat.id })); }} /></details>}
    {snapshot.storytellerControl && <section className="game-section"><h3>说书人控制</h3><p>{snapshot.storytellerControl.mode === 'automated' ? '自动处理' : '人工处理'} · {snapshot.storytellerControl.status}</p><button className="button button--secondary" disabled={remoteWriteBlocked(snapshot) || (!snapshot.storytellerControl.available && snapshot.storytellerControl.mode === 'human')} onClick={() => send({ type: 'control', yes: snapshot.storytellerControl?.mode !== 'automated' })}>{snapshot.storytellerControl.mode === 'automated' ? '切换人工处理' : '切换自动处理'}</button></section>}

  </div>;
}
