import { BookOpen, Moon, Sun } from 'lucide-react';
import { useContext } from 'react';
import { NightEyes, NightObservationContext } from '../../single-player/NightEyes';
import { CATEGORY_NAMES, roleById } from '../../../shared/roles/catalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { EmptyState } from '../../../shared/ui/EmptyState';
import { Disclosure } from '../../../shared/ui/Disclosure';
import { phoneViewportQuery, useViewportMatch } from '../../../shared/useViewportMatch';
import { JournalList } from '../journal/JournalList';
import { journalRoleId, personalJournalEntries } from '../journal/journalRendering';
import { ActionCard } from '../night/ActionCard';
import { roleIdle } from '../night/roleIdle';
import type { PanelProps } from './types';
import { GameText, RoleName } from '../text/GameText';
import { ActionDeck } from '../actions/ActionDeck';
import { ActionCardShell } from '../actions/ActionCardShell';
import { needsDecision, type DeckGroup } from '../actions/useActionDeck';
import { composePlayerTimeline, type PlayerTimelineItem as TimelineItem } from '../actions/playerTimeline';
import { DayAbilityCard, ownDayAbilityKinds, type DayAbilityKind } from '../day/DayAbilityCard';

import { DeclarationSummary } from '../day/DeclarationContent';
import { declarationRole, type DeclarationClaim } from '../day/declarations';

type RoleDeckItem = TimelineItem & { dayAbility?: DayAbilityKind; declaration?: DeclarationClaim };

const phaseIndex = (key: TimelineItem['phaseKey']) => (Number(key.slice(1)) - 1) * 2 + (key.startsWith('D') ? 1 : 0);

export function MyRolePanel({ room, snapshot, send, begin, now }: PanelProps) {
  const phone = useViewportMatch(phoneViewportQuery);
  const observation = useContext(NightObservationContext);
  const role = roleById(snapshot.myRole?.roleId);
  if (room.viewer === 'spectator' && snapshot.phase !== 'setup') return <EmptyState title="观众席" description="你可以查看公开对局状态、剧本与公开事件。角色和技能内容对观众保密。" icon={<BookOpen />} />;
  // Kazali can be asked to assign minions before the first identity is delivered.
  const setupChoice = snapshot.myAction;
  if (!role && snapshot.phase === 'setup' && snapshot.viewer === 'player' && snapshot.selfSeatId
    && setupChoice?.actorId === snapshot.selfSeatId && setupChoice.decision?.kind === 'choose'
    && setupChoice.canAnswer && setupChoice.decision.canAnswer) {
    const steps = [...(snapshot.actionHistory ?? []).filter(a => a.id !== setupChoice.id), setupChoice];
    const current = composePlayerTimeline(steps.map(a => ({ id: a.id, action: a, phaseKey: a.phaseKey ?? 'N1' })))
      .find(item => item.action?.id === setupChoice.id)?.action;
    return <div className="game-panel-body"><ActionCard action={current ?? setupChoice} snapshot={snapshot} begin={begin} send={send} host={false} now={now} /></div>;
  }
  if (!role) return <div className="game-panel-body"><EmptyState title="角色尚未分发" description={snapshot.selfSeatId ? '你已落座，等待说书人完成配置并分发角色。' : '请选择一个空座位入座。'} icon={<Moon size={38} />} /></div>;
  const selfSeat = snapshot.seats.find(seat => seat.id === snapshot.selfSeatId)?.number;
  const personalEntries = personalJournalEntries(snapshot.journal, selfSeat);
  const forgotten = personalEntries.some(({event}) => event.type === 'information.received' && event.recipientSeat === selfSeat
    && event.actualMessage.type === 'abilityState' && event.actualMessage.permanent);
  const initialEventIds = new Set(personalEntries.filter(entry => entry.event.type === 'information.received'
    && entry.event.channel === 'setup' && entry.event.actualMessage.type === 'identity' && entry.day === 0 && !entry.actionId).map(entry => entry.id));
  const initialAction = (item: NonNullable<typeof snapshot.myAction>) => item.information?.initialIdentity
    || item.eventId !== undefined && initialEventIds.has(item.eventId);
  const action = snapshot.myAction && !initialAction(snapshot.myAction) ? snapshot.myAction : undefined;
  const history = (snapshot.actionHistory ?? []).filter(item => !initialAction(item));
  const currentPhase: TimelineItem['phaseKey'] = `${snapshot.phase === 'day' || snapshot.phase === 'finished' ? 'D' : 'N'}${snapshot.round}`;
  const nativeActions = [...history, ...(action ? [action] : [])];
  const nativeByEvent = new Map(nativeActions.flatMap(item => item.eventId ? [[item.eventId, item] as const] : []));
  // The journal and native cards use independent recipient-safe IDs. Only an exact
  // delivered event can bridge those namespaces; never derive IDs from their format.
  const journalActionIds = new Map<string, string>();
  for (const entry of personalEntries) {
    const nativeId = nativeByEvent.get(entry.id)?.actionId;
    if (entry.actionId && nativeId) journalActionIds.set(entry.actionId, nativeId);
  }
  const visibleActionId = (id: string | undefined) => id ? journalActionIds.get(id) ?? id : undefined;
  const timeline: TimelineItem[] = history.filter(item => item.id !== action?.id).map(item => ({ id: item.id, phaseKey: item.phaseKey ?? `N${item.round ?? snapshot.round}`, action: item }));
  const nativeEventIds = new Set(nativeByEvent.keys());
  timeline.push(...(snapshot.nightInformation ?? []).filter(info => !info.eventId || !nativeEventIds.has(info.eventId)).map(information => ({ id: information.id, phaseKey: information.phaseKey ?? `N${information.round}`, information: { ...information, actionId: visibleActionId(information.actionId) } })));
  if (snapshot.unifiedActions) for (const entry of personalEntries) {
    const event = entry.event;
    if (nativeEventIds.has(entry.id) || (event.type !== 'choice.made' && event.type !== 'choice.passed')) continue;
    const phaseKey: TimelineItem['phaseKey'] = `${entry.phase === 'night' ? 'N' : 'D'}${entry.phase === 'night' ? entry.day + 1 : Math.max(1, entry.day)}`;
    const seats = event.type === 'choice.made' && 'seats' in event.selection ? event.selection.seats : [];
    const roles = event.type === 'choice.made' && 'role' in event.selection ? [event.selection.role] : [];
    timeline.push({ id: `journal:${entry.id}`, phaseKey, action: { id: `journal:${entry.id}`, eventId: entry.id, actionId: visibleActionId(entry.actionId), actorId: String(event.chooserSeat), roleId: journalRoleId(event.displayRole), phaseKey, mode: 'M3', stage: 'complete', status: 'done',
      cardStage: snapshot.phaseCompletions?.some(completion => completion.phaseKey === phaseKey) ? 'completed' : 'accepted',
      grantedByOther: event.grantedByOther,
      choiceOperation: event.choiceOperation, choiceIndex: event.choiceIndex, choiceTotal: event.choiceTotal,
      choiceContext: event.choiceContext,
      content: { type: 'selection', seats, roles }, targets: seats.map(String), roleTargets: roles.map(journalRoleId),
      targetCount: 0, roleCount: 0, eligiblePlayers: [], eligibleRoles: [] } });
  }
  if (action) timeline.push({ id: action.id, phaseKey: action.phaseKey ?? currentPhase, action });
  if (snapshot.grimoire?.id && !timeline.some(item => item.phaseKey === currentPhase && item.action?.content?.type === 'grimoireReceipt')) {
    timeline.push({ id: `grimoire:${currentPhase}`, phaseKey: currentPhase, action: {
      id: `grimoire:${currentPhase}`, actorId: snapshot.selfSeatId ?? '', roleId: role.id, phaseKey: currentPhase,
      mode: 'M3', stage: 'complete', status: 'active', cardStage: 'delivered',
      targets: [], roleTargets: [], targetCount: 0, roleCount: 0, eligiblePlayers: [], eligibleRoles: [],
      content: { type: 'grimoireReceipt', completed: false },
    } });
  }
  const cards: RoleDeckItem[] = composePlayerTimeline(timeline);
  // Only the actor's published choices belong in their own read-only history.
  for (const { id, day, event } of snapshot.journal) {
    if (event.type !== 'public.claim' || event.seat !== selfSeat || nativeEventIds.has(id)) continue;
    const claim = event.claim;
    const declaration: DeclarationClaim = claim.type === 'roleGuess'
      ? { ...claim, guesses: claim.guesses.map(({ target, role }) => ({ target: target.seat, role })) }
      : claim.type === 'teamGuess'
        ? { ...claim, guesses: claim.guesses.map(({ target, team }) => ({ target: target.seat, team })) }
        : claim;
    if (declarationRole(declaration)) cards.push({ id: `claim:${id}`, phaseKey: `D${day}`, declaration });
  }
  if (snapshot.phase === 'day') {
    for (const kind of ownDayAbilityKinds(snapshot)) {
      cards.push({ id: `dayAbility:${currentPhase}:${kind}`, phaseKey: currentPhase, dayAbility: kind });
    }
  }
  if (!cards.some(item => item.phaseKey === currentPhase)) cards.push({ id: `idle:${currentPhase}`, phaseKey: currentPhase, idle: true });
  const groups: DeckGroup<RoleDeckItem>[] = Array.from({ length: Math.max(3, snapshot.round) * 2 }, (_, index) => {
    const id: TimelineItem['phaseKey'] = `${index % 2 ? 'D' : 'N'}${Math.floor(index / 2) + 1}`;
    const label = `第${Math.floor(index / 2) + 1}${index % 2 ? '天' : '夜'}`;
    const phaseCards = cards.filter(item => item.phaseKey === id);
    if (!phaseCards.length && index <= phaseIndex(currentPhase)) phaseCards.push({ id: `empty:${id}`, phaseKey: id, idle: true });
    return { id, label, title: label, disabled: index > phaseIndex(currentPhase), cards: phaseCards };
  });
  const currentItem = cards.find(item => action && (action.decision || action.phaseKey === currentPhase)
    && (item.id === action.id || item.sourceIds?.includes(action.id)))
    ?? cards.find(item => item.phaseKey === currentPhase && item.dayAbility)
    ?? cards.findLast(item => item.phaseKey === currentPhase);
  const faction = snapshot.myRole?.faction ?? 'good';
  const extraAbilities = [...new Set([
    ...(snapshot.myRole?.abilityRoleIds ?? []),
    ...(snapshot.myRole?.abilityRoleId ? [snapshot.myRole.abilityRoleId] : []),
  ])].filter(id => id !== role.id).map(id => roleById(id)).filter((item): item is NonNullable<typeof item> => !!item);
  const eyes = snapshot.phase === 'night' && observation?.view.seat === selfSeat && observation?.view.night === snapshot.round ? observation : undefined;
  const idle = snapshot.phase === 'night' ? eyes ? '当前没有需要提交的选择。' : snapshot.grimoireCompleted ? '本夜魔典展示已结束，等待黎明。'
    : roleIdle(role.id, snapshot.round, snapshot.seats.find(seat => seat.id === snapshot.selfSeatId)?.alive, extraAbilities.map(item => item.id), snapshot.myRole?.remaining)
    : snapshot.phase === 'finished' ? '本局已结束。' : '当前无需操作。';
  return <div className="game-panel-body"><div className="my-role-summary">
    <div className="my-role-heading"><RoleIcon role={role} size={94} /><div><h2><RoleName id={role.id} /></h2><div className="my-role-meta"><span className={`faction-label faction-label--${faction}`}><GameText text={faction === 'good' ? '善良阵营' : '邪恶阵营'} /></span><span className={`role-category-label role-category-label--${role.category}`}>{CATEGORY_NAMES[role.category]}</span>{snapshot.myRole?.remaining !== undefined && <span className="remaining-uses-inline">剩余 <strong>{snapshot.myRole.remaining}</strong> 次</span>}</div></div></div>
    <p className="ability-description">{forgotten ? '你没有能力。' : role.text}</p>
    {!forgotten && extraAbilities.length > 0 && <div className="my-role-abilities" aria-label="当前拥有的额外能力">
      <div className="my-role-abilities__rule" aria-hidden="true" />
      <div className="my-role-abilities__content">
        <span className="my-role-abilities__label">你当前拥有的能力为</span>
        <div className="my-role-abilities__list">
          {extraAbilities.map(extra => (
            <span key={extra.id} className="my-role-abilities__item" title={extra.text}>
              <RoleIcon role={extra} size={28} />
              <RoleName id={extra.id} />
            </span>
          ))}
        </div>
      </div>
      <div className="my-role-abilities__rule" aria-hidden="true" />
    </div>}
    {eyes && <NightEyes key={eyes.view.night} {...eyes} seats={snapshot.seats} />}
    </div>
    <section className="game-section player-action-timeline"><h3>行动时间线</h3>
      <ActionDeck groups={groups} onGroupChange={key => send({ type: 'loadHistory', key })} current={currentItem && { groupId: currentItem.phaseKey, cardId: currentItem.id }}
        returnHint={needsDecision(currentItem?.action) ? '有行动待你选择' : undefined} render={item => {
        if (item.dayAbility) return <DayAbilityCard kind={item.dayAbility} snapshot={snapshot} begin={begin} send={send} />;
        if (item.declaration && selfSeat !== undefined) return <ActionCardShell viewer="player" abilityRoleId={declarationRole(item.declaration)} header={null} prompt={null} footer={null}
          choice={<DeclarationSummary actor={selfSeat} claim={item.declaration} snapshot={snapshot} />} />;
        if (item.action) return <ActionCard action={item.action} snapshot={snapshot} begin={begin} send={send} host={false} now={now} />;
        const info = item.information;
        if (info) return <ActionCard action={{ id: item.id, eventId: info.eventId, phaseKey: item.phaseKey, actionId: info.actionId,
          actorId: snapshot.selfSeatId ?? '', roleId: info.sourceRoleId, mode: 'M3', stage: 'complete', status: 'done', cardStage: 'delivered',
          targets: [], roleTargets: [], targetCount: 0, roleCount: 0, eligiblePlayers: [], eligibleRoles: [], information: info,
        }} snapshot={snapshot} begin={begin} send={send} host={false} now={now} />;
        const isCurrent = item.phaseKey === currentPhase;
        const message = isCurrent ? idle : snapshot.journalStatus?.loadingEarlier ? '正在加载本阶段记录…' : '本阶段无行动或信息。';
        return <ActionCardShell viewer="player" abilityRoleId={role.id} header={<div className="action-shell__role"><RoleIcon role={role} size={56} /><div className="action-shell__identity"><h3><RoleName id={role.id} /></h3></div></div>}
          prompt={null} footer={null}
          choice={<div className="action-shell__waiting"><span className="action-shell__orb" aria-hidden="true">{item.phaseKey.startsWith('D') ? <Sun size={22} /> : <Moon size={22} />}</span><p role="status">{message}</p></div>} />;
      }} />
    </section>
    {snapshot.network.connection !== 'connected' && <p role="status">连接中断，恢复后同步当前行动。</p>}
    <Disclosure title="能力日志" className="game-section" defaultOpen={phone && personalEntries.length > 0}><JournalList entries={personalEntries} seats={snapshot.seats} reader={{ selfSeat }} /></Disclosure>
  </div>;
}
