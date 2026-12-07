import { Disclosure } from '../../../shared/ui/Disclosure';
import { Moon, Sun } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { EmptyState } from '../../../shared/ui/EmptyState';
import { VotingPanel } from '../day/VotingPanel';
import { JournalList } from '../journal/JournalList';
import { isStoryteller, remoteWriteBlocked, type Faction, type RoomSnapshot } from '../model';
import { ActionCard } from '../night/ActionCard';
import { FirstNightControl } from '../preparation/FirstNightControl';
import { PlayerSelection } from '../selection/SelectionChoices';
import type { AskConfirm, PanelProps } from './types';
import { ActionDeck } from '../actions/ActionDeck';
import { ActionCardShell } from '../actions/ActionCardShell';
import { ActionIcon } from '../night/ActionIcon';
import { formatActionCopy } from '../actions/actionCopy';
import { composeStorytellerTimeline, storytellerTimelineGroups } from '../actions/storytellerTimeline';

const STORYTELLER_STATUS_LABELS: Record<string, string> = {
  idle: '空闲',
  running: '处理中',
  waiting: '等待中',
  failed: '异常',
  paused: '已暂停',
};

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
  return <Disclosure title="说书人裁定死亡" className="game-section"><div data-selection-form><p className="muted">死亡及其引发的角色效果将按规则自动结算。</p>
    <PlayerSelection snapshot={snapshot} begin={begin} eligible={eligible} currentCandidates={livingTargets} selected={selected ? [selected.id] : []}
      label="选择裁定死亡的玩家" disabled={blocked} onChange={([id]) => setTarget(id ?? '')} />
    <button type="button" className="button button--danger" data-selection-submit disabled={blocked || !selected} onClick={rule}>裁定死亡</button>
  </div></Disclosure>;
}

function MadnessRuling({ snapshot, begin, send }: PanelProps) {
  const key = `madness-ruling:${snapshot.gameId ?? snapshot.startedAt}:${snapshot.phase}:${snapshot.round}`;
  const [target, setTarget] = useState('');
  const [evidence, setEvidence] = useState('');
  const [retry, setRetry] = useState<{id:string;text:string;intentId:string} | undefined>(() => {
    try { const value=JSON.parse(sessionStorage.getItem(key)??'null'); return typeof value?.id==='string' && typeof value?.text==='string' && typeof value?.intentId==='string' ? value : undefined; } catch { return undefined; }
  });
  const eligible = livingTargets(snapshot);
  const blocked = remoteWriteBlocked(snapshot) || (snapshot.phase==='day' && (snapshot.executedToday===true || snapshot.dayStage==='complete'));
  const submit = () => {
    if (blocked) return;
    const value = retry ?? {id:target,text:evidence.trim(),intentId:crypto.randomUUID()};
    if (!value.id || !value.text) return;
    try { sessionStorage.setItem(key,JSON.stringify(value)); } catch { /* The mounted form retains its intent. */ }
    setRetry(value); send({type:'judgeMadness',...value});
  };
  return <Disclosure title="疯狂判定" className="game-section"><div className="game-stack" data-selection-form>
    <p className="muted">记录玩家的公开表现，系统将结合相关角色能力判断是否触发处决裁定。</p>
    {retry ? <><p role="status">已提交{snapshot.seats.find(seat=>seat.id===retry.id)?.number ?? retry.id}号的疯狂证据。如未生效可重新提交，或在结算后记录新证据。</p>
      <button className="button button--secondary" disabled={blocked} onClick={submit}>重新提交</button>
      <button className="button button--ghost" disabled={blocked} onClick={()=>{setRetry(undefined);setTarget('');setEvidence('');try{sessionStorage.removeItem(key);}catch{/* Local state is already cleared. */}}}>记录新证据</button></> : <>
      <PlayerSelection snapshot={snapshot} begin={begin} eligible={eligible} selected={eligible.includes(target)?[target]:[]} label="选择疯狂裁定对象" disabled={blocked} onChange={([id])=>setTarget(id??'')} />
      <label className="game-field"><span>疯狂行为证据</span><textarea rows={3} maxLength={4096} disabled={blocked} value={evidence} onChange={event=>setEvidence(event.target.value)} /></label>
      <button className="button button--primary" data-selection-submit disabled={blocked || !eligible.includes(target) || !evidence.trim()} onClick={submit}>提交疯狂判定</button>
    </>}
  </div></Disclosure>;
}

export function DecisionsPanel(props: PanelProps & { confirm: AskConfirm }) {
  const { snapshot, send, begin, now, confirm } = props;
  const [forcedWinner, setForcedWinner] = useState<Faction>('good');
  if (!isStoryteller(snapshot)) return null;
  const action = snapshot.phase === 'setup' ? snapshot.preparationAction ?? snapshot.queue.find(item => item.decision && ['active', 'delegated'].includes(item.status))
    : snapshot.queue.find(item => item.decision && ['active', 'delegated'].includes(item.status));
  // Completed death-triggered decisions can retain active history entries.
  const nightComplete = !snapshot.unifiedActions || snapshot.phaseCompletions?.some(completion => completion.phaseKey === `N${snapshot.round}`);
  const waitingForNight = snapshot.resolving || !nightComplete || snapshot.queue.some(item => item.status !== 'done' && item.status !== 'skipped');
  const timeline = composeStorytellerTimeline(snapshot.queue, snapshot.seats);
  const baseGroups = storytellerTimelineGroups(timeline, snapshot.seats);
  const dawnReady = !waitingForNight && !snapshot.grimoire?.id;
  const dawnItem = { id: '__dawn', sourceIds: ['__dawn'], action: { id: '__dawn', actorId: '', roleId: '__dawn', mode: 'M3' as const, stage: 'complete' as const, status: dawnReady ? 'active' as const : 'waiting' as const, targets: [], roleTargets: [], targetCount: 0, roleCount: 0, eligiblePlayers: [], eligibleRoles: [] } };
  const groups = baseGroups.length ? [...baseGroups, { id: '__dawn', label: '黎明结算', title: '黎明结算', roleId: '__dawn', cards: [dawnItem] }] : [];
  const currentAction = action ?? snapshot.queue.find(item => item.status === 'active' || item.status === 'delegated')
    ?? (waitingForNight ? snapshot.queue.find(item => item.status === 'waiting') : undefined) ?? snapshot.queue.at(-1);
  const currentCard = currentAction && timeline.find(item => item.sourceIds.includes(currentAction.id));
  const currentCursor = dawnReady && groups.length ? { groupId: '__dawn', cardId: '__dawn' }
    : currentCard ? { groupId: currentCard.action.groupId ?? currentCard.action.actionId ?? currentCard.action.id, cardId: currentCard.id } : undefined;
  const completedGroups = baseGroups.filter(group => group.cards.every(card => ['done', 'skipped'].includes(card.action.status))).length;
  const dawnEntries = snapshot.journal.filter(entry => entry.phase === 'night' && entry.day + 1 === snapshot.round);
  const deck = !!groups.length && <ActionDeck groups={groups} current={currentCursor} render={item => {
    if (item.id === '__dawn') {
      return <ActionCardShell viewer="storyteller"
        header={<div className="action-shell__role"><ActionIcon roleId="__dawn" size={56} /><div className="action-shell__identity"><h3>黎明结算</h3><span className="action-shell__source">第 {snapshot.round} 夜结束</span></div></div>}
        prompt={dawnReady ? '今夜行动已全部完成，核对变化后即可进入白天：' : '等待今夜剩余行动完成…'}
        choice={dawnReady
          ? <div className="dawn-review__list"><JournalList entries={dawnEntries} history={snapshot.journal} includeEntry={entry => entry.category === 'state' || entry.category === 'ruling' || entry.event.type === 'death.resolved'} seats={snapshot.seats} reader={{ storyteller: true }} /></div>
          : <div className="action-shell__waiting"><span className="action-shell__orb" aria-hidden="true"><Sun size={22} /></span><p>等待今夜剩余行动完成…</p></div>}
        hasEffects={false}
        effects={<p>{formatActionCopy('host.no.effects')}</p>}
        footer={dawnReady
          ? <button className="button button--primary button--wide" disabled={remoteWriteBlocked(snapshot)} onClick={() => send({ type: 'dawn' })}>进入白天</button>
          : <p role="status" className="action-shell__status--muted">等待夜间行动完成</p>} />;
    }
    return <ActionCard action={item.action} snapshot={snapshot} begin={begin} send={send} host now={now} />;
  }} label="说书人行动队列" />;
  return <div className="game-panel-body game-stack decisions-panel">
    {snapshot.phase === 'setup' && (action ? <ActionCard key={action.id} action={action} snapshot={snapshot} begin={begin} send={send} host now={now} /> : snapshot.rolesDealt ? <FirstNightControl snapshot={snapshot} send={send} /> : <EmptyState title="暂无待决策行动" description="分发角色并进入首夜后，行动队列和决策卡片会出现在这里。" icon={<Moon size={30} />} />)}
    {snapshot.phase === 'night' && <><div className="night-actions__heading"><div className="night-actions__title-row"><h2>夜晚行动</h2>{baseGroups.length > 0 && <span>{completedGroups}/{baseGroups.length}</span>}</div>{snapshot.confirmRoutineActions !== undefined && <label className="night-actions__routine"><span>逐项确认常规行动</span><input type="checkbox" className="sr-only" checked={snapshot.confirmRoutineActions} disabled={remoteWriteBlocked(snapshot)} onChange={event => send({ type: 'setRoutineConfirmation', yes: event.target.checked })} /><span className="night-actions__switch" aria-hidden="true" /></label>}</div>{deck}{!groups.length && waitingForNight && <div className="action-shell__waiting" role="status"><span className="action-shell__orb" aria-hidden="true"><Moon size={22} /></span><p>等待夜晚推进…</p></div>}</>}
    {snapshot.phase === 'day' && <>
      <VotingPanel {...props} decisionCard={action && <ActionCard key={action.id} action={action} snapshot={snapshot} begin={begin} send={send} host now={now} />} />
      {!!snapshot.dayPreview?.length && <section className="game-section" aria-label="相关技能影响"><h3>相关技能影响</h3>{snapshot.dayPreview.map(text => <p key={text} className="game-callout">{text}</p>)}</section>}
    </>}
    {(snapshot.phase === 'night' || snapshot.phase === 'day') && <div className="decisions-panel__section">
      <MadnessRuling key={`madness:${snapshot.phase}:${snapshot.round}`} {...props} />
      <DeathRuling key={`${snapshot.phase}:${snapshot.round}`} {...props} />
      <Disclosure title="异常结束对局" className="game-section">
        <p className="muted settings-hint">选定获胜阵营后提前结束本局并保存结算。</p>
        <div className="force-finish-row">
          <div className="button-row"><label className="checkbox-row"><input type="radio" name="forced-winner" checked={forcedWinner === 'good'} onChange={() => setForcedWinner('good')} />善良</label><label className="checkbox-row"><input type="radio" name="forced-winner" checked={forcedWinner === 'evil'} onChange={() => setForcedWinner('evil')} />邪恶</label></div>
          <button className="button button--danger button--small" disabled={remoteWriteBlocked(snapshot)} onClick={() => confirm('强制结束游戏', `仅用于异常情况。结束对局并记录${forcedWinner === 'good' ? '善良' : '邪恶'}阵营获胜，是否继续？`, () => send({ type: 'forceFinish', faction: forcedWinner, text: '说书人手动结束对局' }))}>强制结束本局</button>
        </div>
      </Disclosure>
    </div>}
    {snapshot.storytellerControl && <section className="decisions-panel__section storyteller-control-row" aria-label="说书人控制">
      <div className="storyteller-control-row__info">
        <h3 className="panel-subheading">说书人控制</h3>
        <span className="storyteller-control-row__status">{snapshot.storytellerControl.mode === 'automated' ? '自动处理' : '人工处理'} · {STORYTELLER_STATUS_LABELS[snapshot.storytellerControl.status] ?? snapshot.storytellerControl.status}</span>
      </div>
      <button className="button button--secondary button--small" disabled={remoteWriteBlocked(snapshot) || (!snapshot.storytellerControl.available && snapshot.storytellerControl.mode === 'human')} onClick={() => send({ type: 'control', yes: snapshot.storytellerControl?.mode !== 'automated' })}>{snapshot.storytellerControl.mode === 'automated' ? '切换人工处理' : '切换自动处理'}</button>
    </section>}

  </div>;
}
