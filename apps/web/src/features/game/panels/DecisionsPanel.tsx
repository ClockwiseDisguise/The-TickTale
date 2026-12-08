import { Disclosure } from '../../../shared/ui/Disclosure';
import { Moon, Sun } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { EmptyState } from '../../../shared/ui/EmptyState';
import { JournalList } from '../journal/JournalList';
import { isStoryteller, remoteWriteBlocked, type Faction, type NightAction, type RoomSnapshot, type StorytellerPhraseTool } from '../model';
import { ActionCard } from '../night/ActionCard';
import { FirstNightControl } from '../preparation/FirstNightControl';
import { PlayerSelection } from '../selection/SelectionChoices';
import type { AskConfirm, PanelProps } from './types';
import { ActionDeck } from '../actions/ActionDeck';
import { ActionCardShell } from '../actions/ActionCardShell';
import { ActionIcon } from '../night/ActionIcon';
import { formatActionCopy } from '../actions/actionCopy';
import { composeStorytellerTimeline, storytellerTimelineGroups } from '../actions/storytellerTimeline';
import type { DeckCursor, DeckGroup } from '../actions/useActionDeck';
import { DeclarationReviewCard, declarationClaimRoleId } from '../day/DeclarationReviewCard';
import { MezephelesToolCard, YaggababbleToolCard } from '../day/PhraseToolsCard';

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

function DeathRulingForm({ snapshot, begin, send, confirm, asCard = false }: PanelProps & { confirm: AskConfirm; asCard?: boolean }) {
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

  const hasTinker = isStoryteller(snapshot) && snapshot.secretSeats.some(seat => seat.trueRole?.toLowerCase() === 'tinker');
  const selection = <div>
    <PlayerSelection snapshot={snapshot} begin={begin} eligible={eligible} currentCandidates={livingTargets} selected={selected ? [selected.id] : []}
      label="选择裁定死亡的玩家" disabled={blocked} onChange={([id]) => setTarget(id ?? '')} />
  </div>;
  const submitButton = <button type="button" className="button button--danger" data-selection-submit disabled={blocked || !selected} onClick={rule}>裁定死亡</button>;

  if (asCard) {
    return <div data-selection-form><ActionCardShell viewer="storyteller"
      header={<div className="action-shell__role"><ActionIcon roleId="Tinker" size={56} /><div className="action-shell__identity"><h3>{hasTinker ? '修补匠 · 裁定死亡' : '说书人裁定死亡'}</h3><span className="action-shell__source">随时可发动 · 第 {snapshot.round} 天</span></div></div>}
      prompt="选择一名存活玩家裁定其死亡；死亡及其引发的角色效果将按规则自动结算："
      choice={selection}
      hasEffects={false}
      effects={<p className="muted">适用于修补匠随时死亡或其他需要说书人直接裁定死亡的情形。</p>}
      footer={submitButton} /></div>;
  }

  return <Disclosure title="说书人裁定死亡" className="game-section"><div data-selection-form><p className="muted">死亡及其引发的角色效果将按规则自动结算。</p>
    <PlayerSelection snapshot={snapshot} begin={begin} eligible={eligible} currentCandidates={livingTargets} selected={selected ? [selected.id] : []}
      label="选择裁定死亡的玩家" disabled={blocked} onChange={([id]) => setTarget(id ?? '')} />
    {submitButton}
  </div></Disclosure>;
}

function MadnessRulingForm({ snapshot, begin, send, asCard = false }: PanelProps & { asCard?: boolean }) {
  const key = `madness-ruling:${snapshot.gameId ?? snapshot.startedAt}:${snapshot.phase}:${snapshot.round}`;
  const [target, setTarget] = useState('');
  const [evidence, setEvidence] = useState('');
  const [retry, setRetry] = useState<{ id: string; text: string; intentId: string } | undefined>(() => {
    try { const value = JSON.parse(sessionStorage.getItem(key) ?? 'null'); return typeof value?.id === 'string' && typeof value?.text === 'string' && typeof value?.intentId === 'string' ? value : undefined; } catch { return undefined; }
  });
  const eligible = livingTargets(snapshot);
  const blocked = remoteWriteBlocked(snapshot) || (snapshot.phase === 'day' && (snapshot.executedToday === true || snapshot.dayStage === 'complete'));
  const submit = () => {
    if (blocked) return;
    const value = retry ?? { id: target, text: evidence.trim(), intentId: crypto.randomUUID() };
    if (!value.id || !value.text) return;
    try { sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* The mounted form retains its intent. */ }
    setRetry(value); send({ type: 'judgeMadness', ...value });
  };

  const formBody = <div className="game-stack">
    {retry ? <>
      <p role="status">已提交{snapshot.seats.find(seat => seat.id === retry.id)?.number ?? retry.id}号的疯狂证据。如未生效可重新提交，或在结算后记录新证据。</p>
      <div className="button-row">
        <button className="button button--secondary" disabled={blocked} onClick={submit}>重新提交</button>
        <button className="button button--ghost" disabled={blocked} onClick={() => { setRetry(undefined); setTarget(''); setEvidence(''); try { sessionStorage.removeItem(key); } catch { /* Local state is already cleared. */ } }}>记录新证据</button>
      </div>
    </> : <>
      <PlayerSelection snapshot={snapshot} begin={begin} eligible={eligible} selected={eligible.includes(target) ? [target] : []} label="选择疯狂裁定对象" disabled={blocked} onChange={([id]) => setTarget(id ?? '')} />
      <label className="game-field"><span>疯狂行为证据</span><textarea rows={3} maxLength={4096} disabled={blocked} value={evidence} onChange={event => setEvidence(event.target.value)} /></label>
    </>}
  </div>;
  const submitButton = !retry ? <button className="button button--primary" data-selection-submit disabled={blocked || !eligible.includes(target) || !evidence.trim()} onClick={submit}>提交疯狂判定</button> : undefined;

  if (asCard) {
    return <div data-selection-form><ActionCardShell viewer="storyteller"
      header={<div className="action-shell__role"><ActionIcon roleId="Cerenovus" size={56} /><div className="action-shell__identity"><h3>疯狂判定</h3><span className="action-shell__source">随时可发动 · 第 {snapshot.round} 天</span></div></div>}
      prompt="记录玩家的公开表现，系统将结合洗脑师、变种人、鹰身女妖、小精灵等能力判断是否触发裁定："
      choice={formBody}
      hasEffects={false}
      effects={<p className="muted">若今日已处决或白天已结束，处决类疯狂惩罚将不再触发。</p>}
      footer={submitButton ?? <p role="status" className="action-shell__status--muted">已记录疯狂证据</p>} /></div>;
  }

  return <Disclosure title="疯狂判定" className="game-section"><div className="game-stack" data-selection-form>
    <p className="muted">记录玩家的公开表现，系统将结合相关角色能力判断是否触发处决裁定。</p>
    {formBody}
    {submitButton}
  </div></Disclosure>;
}

type DayDeckCard =
  | { id: '__static_death'; kind: 'staticDeath' }
  | { id: '__static_madness'; kind: 'staticMadness' }
  | { id: string; kind: 'staticPhrase'; tool: StorytellerPhraseTool }
  | { id: string; kind: 'declarationReview' }
  | { id: string; kind: 'action'; action: NightAction };

export type DecisionsPanelProps = PanelProps & {
  confirm: AskConfirm;
  declarationReview?: RoomSnapshot['pendingDeclarationReview'];
  declarationProcessingAction?: NightAction;
  legacyDeclarationAction?: NightAction;
};

export function DecisionsPanel(props: DecisionsPanelProps) {
  const { snapshot, send, begin, now, confirm, declarationReview, declarationProcessingAction, legacyDeclarationAction } = props;
  const [forcedWinner, setForcedWinner] = useState<Faction>('good');
  if (!isStoryteller(snapshot)) return null;
  const action = snapshot.phase === 'setup' ? snapshot.preparationAction ?? snapshot.queue.find(item => item.decision && ['active', 'delegated'].includes(item.status))
    : snapshot.queue.find(item => item.decision && ['active', 'delegated'].includes(item.status));

  // Completed death-triggered decisions can retain active history entries.
  const nightComplete = !snapshot.unifiedActions || snapshot.phaseCompletions?.some(completion => completion.phaseKey === `N${snapshot.round}`);
  const waitingForNight = snapshot.resolving || !nightComplete || snapshot.queue.some(item => item.status !== 'done' && item.status !== 'skipped');
  const timeline = composeStorytellerTimeline(snapshot.queue, snapshot.seats);
  const baseGroups = storytellerTimelineGroups(timeline, snapshot.seats, snapshot.secretSeats);
  const dawnReady = !waitingForNight && !snapshot.grimoire?.id;
  const dawnItem = { id: '__dawn', sourceIds: ['__dawn'], action: { id: '__dawn', actorId: '', roleId: '__dawn', mode: 'M3' as const, stage: 'complete' as const, status: dawnReady ? 'active' as const : 'waiting' as const, targets: [], roleTargets: [], targetCount: 0, roleCount: 0, eligiblePlayers: [], eligibleRoles: [] } };
  const nightGroups = baseGroups.length ? [...baseGroups, { id: '__dawn', label: '黎明结算', title: '黎明结算', roleId: '__dawn', cards: [dawnItem] }] : [];
  const currentAction = action ?? snapshot.queue.find(item => item.status === 'active' || item.status === 'delegated')
    ?? (waitingForNight ? snapshot.queue.find(item => item.status === 'waiting') : undefined) ?? snapshot.queue.at(-1);
  const currentCard = currentAction && timeline.find(item => item.sourceIds.includes(currentAction.id));
  const nightCursor = dawnReady && nightGroups.length ? { groupId: '__dawn', cardId: '__dawn' }
    : currentCard ? { groupId: currentCard.action.groupId ?? currentCard.action.actionId ?? currentCard.action.id, cardId: currentCard.id } : undefined;
  const completedGroups = baseGroups.filter(group => group.cards.every(card => ['done', 'skipped'].includes(card.action.status))).length;
  const dawnEntries = snapshot.journal.filter(entry => entry.phase === 'night' && entry.day + 1 === snapshot.round);

  const nightDeck = !!nightGroups.length && <ActionDeck groups={nightGroups} current={nightCursor} render={item => {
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

  // Daytime unified storyteller queue: [Static tools (left)] | [Dynamic events (right)]
  const hasTinker = isStoryteller(snapshot) && snapshot.secretSeats.some(seat => seat.trueRole?.toLowerCase() === 'tinker');
  const phraseTools = snapshot.storytellerPhraseTools ?? [];
  const dayStaticGroups: DeckGroup<DayDeckCard>[] = [
    {
      id: '__static_death',
      label: hasTinker ? '修补匠' : '裁定死亡',
      title: hasTinker ? '修补匠 · 随时裁定死亡' : '说书人裁定死亡',
      roleId: 'Tinker',
      isStatic: true,
      cards: [{ id: '__static_death', kind: 'staticDeath' }],
    },
    {
      id: '__static_madness',
      label: '疯狂判定',
      title: '记录并裁定疯狂行为',
      roleId: 'Cerenovus',
      isStatic: true,
      cards: [{ id: '__static_madness', kind: 'staticMadness' }],
    },
    ...phraseTools.map(tool => {
      const remaining = Math.max(0, (tool.triggeredToday ?? 0) - (tool.killsUsedToday ?? 0));
      const id = `__static_phrase:${tool.kind}:${tool.seatId}`;
      return {
        id,
        label: tool.kind === 'mezepheles' ? '灵言师' : '牙噶巴卜',
        title: tool.kind === 'mezepheles' ? '灵言师 · 记录秘密词触发' : '牙噶巴卜 · 记录短语与裁定死亡',
        roleId: tool.kind === 'mezepheles' ? 'Mezepheles' : 'Yaggababble',
        isStatic: true,
        ...(tool.kind === 'yaggababble' && remaining > 0 ? { badge: remaining } : {}),
        cards: [{ id, kind: 'staticPhrase' as const, tool }],
      };
    }),
  ];
  const dayDynamicGroups: DeckGroup<DayDeckCard>[] = [];
  const settlingDeclaration = snapshot.declarationReviewDetails?.stage === 'settling';
  const hasDeclarationCard = !!declarationReview || settlingDeclaration;
  const declarationCardId = `decl:${declarationReview?.id ?? snapshot.declarationReviewDetails?.id ?? 'active'}`;

  if (hasDeclarationCard) {
    dayDynamicGroups.push({
      id: declarationCardId,
      label: '公开声明',
      title: '处理玩家公开声明',
      roleId: declarationClaimRoleId(declarationReview?.claim),
      badge: true,
      cards: [{ id: declarationCardId, kind: 'declarationReview' }],
    });
  } else if (legacyDeclarationAction) {
    dayDynamicGroups.push({
      id: legacyDeclarationAction.id,
      label: '公开声明',
      title: '处理玩家公开声明',
      roleId: legacyDeclarationAction.roleId,
      badge: true,
      cards: [{ id: legacyDeclarationAction.id, kind: 'action', action: legacyDeclarationAction }],
    });
  }

  for (const group of baseGroups) {
    if (legacyDeclarationAction && group.cards.some(card => card.sourceIds.includes(legacyDeclarationAction.id))) continue;
    if (declarationProcessingAction && settlingDeclaration && group.cards.some(card => card.sourceIds.includes(declarationProcessingAction.id))) continue;
    const isPending = group.cards.some(card => card.action.decision && ['active', 'delegated'].includes(card.action.status));
    dayDynamicGroups.push({
      id: group.id,
      label: group.label,
      title: group.title,
      roleId: group.roleId,
      ...(isPending ? { badge: true as const } : {}),
      cards: group.cards.map(card => ({ id: card.id, kind: 'action' as const, action: card.action })),
    });
  }

  if (dayStaticGroups.length && dayDynamicGroups.length) {
    dayStaticGroups[dayStaticGroups.length - 1] = { ...dayStaticGroups[dayStaticGroups.length - 1]!, dividerAfter: true };
  }
  const dayGroups: DeckGroup<DayDeckCard>[] = [...dayStaticGroups, ...dayDynamicGroups];

  const activeDayDynamic = dayDynamicGroups.find(group => group.badge) ?? (currentCard && dayDynamicGroups.find(group => group.cards.some(card => card.id === currentCard.id)));
  const dayCursor: DeckCursor | undefined = activeDayDynamic
    ? { groupId: activeDayDynamic.id, cardId: activeDayDynamic.cards[0]!.id }
    : dayDynamicGroups.length
      ? { groupId: dayDynamicGroups[dayDynamicGroups.length - 1]!.id, cardId: dayDynamicGroups[dayDynamicGroups.length - 1]!.cards[0]!.id }
      : dayStaticGroups.length
        ? { groupId: dayStaticGroups[0]!.id, cardId: dayStaticGroups[0]!.cards[0]!.id }
        : undefined;

  const dayDeck = <ActionDeck groups={dayGroups} current={dayCursor} render={item => {
    if (item.kind === 'staticDeath') return <DeathRulingForm {...props} asCard />;
    if (item.kind === 'staticMadness') return <MadnessRulingForm {...props} asCard />;
    if (item.kind === 'staticPhrase') {
      return item.tool.kind === 'mezepheles'
        ? <MezephelesToolCard {...props} tool={item.tool} />
        : <YaggababbleToolCard {...props} tool={item.tool} confirm={confirm} />;
    }
    if (item.kind === 'declarationReview') {
      return <DeclarationReviewCard snapshot={snapshot} review={declarationReview} processingAction={declarationProcessingAction} send={send} begin={begin} now={now} />;
    }
    return <ActionCard action={item.action} snapshot={snapshot} begin={begin} send={send} host now={now} />;
  }} label="说书人白天决策队列" />;

  return <div className="game-panel-body game-stack decisions-panel">
    {snapshot.phase === 'setup' && (action ? <ActionCard key={action.id} action={action} snapshot={snapshot} begin={begin} send={send} host now={now} /> : snapshot.rolesDealt ? <FirstNightControl snapshot={snapshot} send={send} /> : <EmptyState title="暂无待决策行动" description="分发角色并进入首夜后，行动队列和决策卡片会出现在这里。" icon={<Moon size={30} />} />)}
    {snapshot.phase === 'night' && <>
      <div className="night-actions__heading">
        <div className="night-actions__title-row"><h2>夜晚行动</h2>{baseGroups.length > 0 && <span>{completedGroups}/{baseGroups.length}</span>}</div>
        {snapshot.confirmRoutineActions !== undefined && <label className="night-actions__routine"><span>逐项确认常规行动</span><input type="checkbox" className="sr-only" checked={snapshot.confirmRoutineActions} disabled={remoteWriteBlocked(snapshot)} onChange={event => send({ type: 'setRoutineConfirmation', yes: event.target.checked })} /><span className="night-actions__switch" aria-hidden="true" /></label>}
      </div>
      {nightDeck}
      {!nightGroups.length && waitingForNight && <div className="action-shell__waiting" role="status"><span className="action-shell__orb" aria-hidden="true"><Moon size={22} /></span><p>等待夜晚推进…</p></div>}
    </>}
    {snapshot.phase === 'day' && <>
      <div className="night-actions__heading">
        <div className="night-actions__title-row"><h2>白天决策</h2><span>第 {snapshot.round} 天{dayDynamicGroups.length > 0 ? ` · ${dayDynamicGroups.length} 项事件` : ''}</span></div>
      </div>
      {dayDeck}
      {!!snapshot.dayPreview?.length && <section className="game-section" aria-label="相关技能影响"><h3>相关技能影响</h3>{snapshot.dayPreview.map(text => <p key={text} className="game-callout">{text}</p>)}</section>}
    </>}
    {snapshot.phase === 'night' && <div className="decisions-panel__section">
      {phraseTools.filter(tool => tool.kind === 'yaggababble' && (tool.triggeredToday ?? 0) > (tool.killsUsedToday ?? 0)).map(tool => (
        <Disclosure key={`yagg:${tool.seatId}`} title={`牙噶巴卜 · 剩余额度 ${(tool.triggeredToday ?? 0) - (tool.killsUsedToday ?? 0)}`} className="game-section">
          <YaggababbleToolCard {...props} tool={tool} confirm={confirm} />
        </Disclosure>
      ))}
      <MadnessRulingForm key={`madness:${snapshot.phase}:${snapshot.round}`} {...props} />
      <DeathRulingForm key={`${snapshot.phase}:${snapshot.round}`} {...props} />
    </div>}
    {(snapshot.phase === 'night' || snapshot.phase === 'day') && <div className="decisions-panel__section">
      <Disclosure title="异常结束对局" className="game-section">
        <p className="muted settings-hint">选定获胜阵营后提前结束本局并保存结算。</p>
        <div className="force-finish-row">
          <div className="button-row"><label className="checkbox-row"><input type="radio" name="forced-winner" checked={forcedWinner === 'good'} onChange={() => setForcedWinner('good')} />善良</label><label className="checkbox-row"><input type="radio" name="forced-winner" checked={forcedWinner === 'evil'} onChange={() => setForcedWinner('evil')} />邪恶</label></div>
          <button type="button" className="button button--danger button--small" disabled={remoteWriteBlocked(snapshot)} onClick={() => confirm('强制结束游戏', `仅用于异常情况。结束对局并记录${forcedWinner === 'good' ? '善良' : '邪恶'}阵营获胜，是否继续？`, () => send({ type: 'forceFinish', faction: forcedWinner, text: '说书人手动结束对局' }))}>强制结束本局</button>
        </div>
      </Disclosure>
    </div>}
    {snapshot.storytellerControl && <section className="decisions-panel__section storyteller-control-row" aria-label="说书人控制">
      <div className="storyteller-control-row__info">
        <h3 className="panel-subheading">说书人控制</h3>
        <span className="storyteller-control-row__status">{snapshot.storytellerControl.mode === 'automated' ? '自动处理' : '人工处理'} · {STORYTELLER_STATUS_LABELS[snapshot.storytellerControl.status] ?? snapshot.storytellerControl.status}</span>
      </div>
      <button type="button" className="button button--secondary button--small" disabled={remoteWriteBlocked(snapshot) || (!snapshot.storytellerControl.available && snapshot.storytellerControl.mode === 'human')} onClick={() => send({ type: 'control', yes: snapshot.storytellerControl?.mode !== 'automated' })}>{snapshot.storytellerControl.mode === 'automated' ? '切换人工处理' : '切换自动处理'}</button>
    </section>}
  </div>;
}
