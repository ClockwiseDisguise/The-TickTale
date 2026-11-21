import { Disclosure } from '../../../shared/ui/Disclosure';
import { Moon, Sun } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { EmptyState } from '../../../shared/ui/EmptyState';
import { VotingPanel } from '../day/VotingPanel';
import { JournalList } from '../journal/JournalList';
import { isStoryteller, remoteWriteBlocked, type RoomSnapshot } from '../model';
import { ActionCard } from '../night/ActionCard';
import { NightQueue } from '../night/NightQueue';
import { FirstNightControl } from '../preparation/FirstNightControl';
import { PlayerSelection } from '../selection/SelectionChoices';
import { GrimoireControls } from './GrimoirePanel';
import type { AskConfirm, PanelProps } from './types';

function livingTargets(snapshot: RoomSnapshot) {
  if (!isStoryteller(snapshot) || !['day', 'night'].includes(snapshot.phase)) return [];
  return snapshot.seats.filter(seat => seat.playerId && seat.alive).map(seat => seat.id);
}

function DeathRuling({ snapshot, begin, send, confirm }: PanelProps & { confirm: AskConfirm }) {
  const [target, setTarget] = useState('');
  const eligible = livingTargets(snapshot);
  const selected = eligible.includes(target) ? snapshot.seats.find(seat => seat.id === target) : undefined;
  const blocked = remoteWriteBlocked(snapshot);
  const latest = useRef<RoomSnapshot | null>(snapshot);
  useEffect(() => {
    latest.current = snapshot;
    return () => { latest.current = null; };
  }, [snapshot]);
  useEffect(() => { if (target && !selected) setTarget(current => current === target ? '' : current); }, [target, selected]);

  function rule() {
    if (!selected || blocked) return;
    confirm('裁定死亡', `确认裁定 ${selected.number}号 ${selected.name} 死亡？`, () => {
      const state = latest.current;
      if (state && !remoteWriteBlocked(state) && livingTargets(state).includes(selected.id) && send({ type: 'storytellerKill', id: selected.id })) setTarget('');
    });
  }
  return <Disclosure title="说书人裁定死亡" className="game-section"><p className="muted">由服务器处理死亡与角色效果。</p>
    <PlayerSelection snapshot={snapshot} begin={begin} eligible={eligible} currentCandidates={livingTargets} selected={selected ? [selected.id] : []}
      label="选择裁定死亡的玩家" disabled={blocked} onChange={([id]) => setTarget(id ?? '')} />
    <button type="button" className="button button--danger" disabled={blocked || !selected} onClick={rule}>裁定死亡</button>
  </Disclosure>;
}

export function DecisionsPanel(props: PanelProps & { confirm: AskConfirm }) {
  const { snapshot, send, begin, now, confirm } = props;
  if (!isStoryteller(snapshot)) return null;
  const action = snapshot.queue.find(item => item.decision && ['active', 'delegated'].includes(item.status));
  return <div className="game-panel-body game-stack">
    {snapshot.phase === 'setup' && (action ? <ActionCard key={action.id} action={action} snapshot={snapshot} begin={begin} send={send} host now={now} /> : snapshot.rolesDealt ? <FirstNightControl snapshot={snapshot} send={send} /> : <EmptyState title="暂无待决策行动" description="分发角色并进入首夜后，行动队列和决策卡片会出现在这里。" icon={<Moon size={30} />} />)}
    {snapshot.phase === 'night' && <><NightQueue snapshot={snapshot} />{snapshot.grimoire?.id ? <GrimoireControls snapshot={snapshot} send={send} now={now} /> : action ? <><ActionCard key={action.id} action={action} snapshot={snapshot} begin={begin} send={send} host now={now} /></> : <section className="dawn-review"><Sun size={30} /><h3>黎明结算</h3><p>夜晚队列已完成。审核死亡、复活与状态变化后，迎接白天。</p><JournalList entries={snapshot.journal.filter(entry => entry.phase === 'night' && entry.day + 1 === snapshot.round)} history={snapshot.journal} includeEntry={entry => entry.category === 'state' || entry.category === 'ruling' || entry.event.type === 'death.resolved'} seats={snapshot.seats} reader={{ storyteller: true }} /><button className="button button--primary button--wide" disabled={remoteWriteBlocked(snapshot)} onClick={() => confirm('确认黎明结算', '公开本夜死亡与复活结果，并进入白天。', () => send({ type: 'dawn' }))}>确认结算，进入白天</button></section>}</>}
    {snapshot.phase === 'day' && <>
      <VotingPanel {...props} decisionCard={action && <ActionCard key={action.id} action={action} snapshot={snapshot} begin={begin} send={send} host now={now} />} />
      {!!snapshot.dayPreview?.length && <section className="game-section" aria-label="相关技能影响"><h3>相关技能影响</h3>{snapshot.dayPreview.map(text => <p key={text} className="game-callout">{text}</p>)}</section>}
    </>}
    {(snapshot.phase === 'night' || snapshot.phase === 'day') && <DeathRuling key={`${snapshot.phase}:${snapshot.round}`} {...props} />}
    {snapshot.storytellerControl && <section className="game-section"><h3>说书人控制</h3><p>{snapshot.storytellerControl.mode === 'automated' ? '自动处理' : '人工处理'} · {snapshot.storytellerControl.status}</p><button className="button button--secondary" disabled={remoteWriteBlocked(snapshot) || (!snapshot.storytellerControl.available && snapshot.storytellerControl.mode === 'human')} onClick={() => send({ type: 'control', yes: snapshot.storytellerControl?.mode !== 'automated' })}>{snapshot.storytellerControl.mode === 'automated' ? '切换人工处理' : '切换自动处理'}</button></section>}

  </div>;
}
