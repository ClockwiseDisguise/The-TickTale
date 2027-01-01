import { useCopy } from '../../../shared/i18n';
import { BookOpen, Moon, Sun } from 'lucide-react';
import { useContext } from 'react';
import { NightEyes, NightObservationContext } from '../../single-player/NightEyes';
import { ROOM_CATEGORY_NAMES, roomRoleById } from '../../../shared/roles/roomCatalog';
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
import { needsDecision } from '../actions/useActionDeck';
import { composePlayerTimeline, playerPhaseGroups, type PlayerTimelineItem as TimelineItem } from '../actions/playerTimeline';
import { DayAbilityCard, lostDayAbilities, ownDayAbilityKinds, type DayAbilityKind } from '../day/DayAbilityCard';

import { DeclarationSummary } from '../day/DeclarationContent';
import { historicalCardSnapshot, tableHistory } from '../table-extras/history';
import { tableDeclaration } from '../table-extras/DayActions';
import { declarationRole, type DeclarationClaim } from '../day/declarations';

type RoleDeckItem = TimelineItem & { dayAbility?: DayAbilityKind; declaration?: DeclarationClaim; declarationId?: string };

export function MyRolePanel({ room, snapshot, send, begin, now }: PanelProps) {
  const copy = useCopy();
  const { t } = copy;
  const phone = useViewportMatch(phoneViewportQuery);
  const observation = useContext(NightObservationContext);
  const role = roomRoleById(snapshot.myRole?.roleId);
  if (room.viewer === 'spectator' && snapshot.phase !== 'setup') return <EmptyState title={t('观众席')} description={t('你可以查看公开对局状态、剧本与公开事件。角色和技能内容对观众保密。')} icon={<BookOpen />} />;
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
  if (!role) return <div className="game-panel-body"><EmptyState title={t('角色尚未分发')} description={snapshot.selfSeatId ? t('你已落座，等待说书人完成配置并分发角色。') : t('请选择一个空座位入座。')} icon={<Moon size={38} />} /></div>;
  const selfSeat = snapshot.seats.find(seat => seat.id === snapshot.selfSeatId)?.number;
  const personalEntries = personalJournalEntries(snapshot.journal, selfSeat);
  const seatId = (number: number) => snapshot.seats.find(seat => seat.number === number)?.id ?? String(number);
  const forgotten = lostDayAbilities(snapshot, selfSeat);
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
    timeline.push({ id: `journal:${entry.id}`, phaseKey, action: { id: `journal:${entry.id}`, eventId: entry.id, actionId: visibleActionId(entry.actionId), actorId: seatId(event.chooserSeat), roleId: journalRoleId(event.displayRole), phaseKey, mode: 'M3', stage: 'complete', status: 'done',
      cardStage: snapshot.phaseCompletions?.some(completion => completion.phaseKey === phaseKey) ? 'completed' : 'accepted',
      grantedByOther: event.grantedByOther,
      choiceOperation: event.choiceOperation, choiceIndex: event.choiceIndex, choiceTotal: event.choiceTotal,
      choiceContext: event.choiceContext,
      content: { type: 'selection', seats, roles }, targets: seats.map(seatId), roleTargets: roles.map(journalRoleId),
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
  const table = tableHistory(snapshot.journal);
  for (const { id, day, event, seq } of snapshot.journal) {
    if (event.type !== 'public.claim' || event.seat !== selfSeat || !table.currentSeat(event.seat, seq) || nativeEventIds.has(id)) continue;
    const claim = event.claim;
    const declaration: DeclarationClaim = claim.type === 'roleGuess'
      ? { ...claim, guesses: claim.guesses.map(({ target, role }) => ({ target: target.seat, role })) }
      : claim.type === 'teamGuess'
        ? { ...claim, guesses: claim.guesses.map(({ target, team }) => ({ target: target.seat, team })) }
        : claim;
    if (declarationRole(declaration) || tableDeclaration(declaration)) cards.push({ id: `claim:${id}`, phaseKey: `D${day}`, declaration, declarationId: id });
  }
  if (snapshot.phase === 'day') {
    for (const kind of ownDayAbilityKinds(snapshot)) {
      cards.push({ id: `dayAbility:${currentPhase}:${kind}`, phaseKey: currentPhase, dayAbility: kind });
    }
  }
  if (!cards.some(item => item.phaseKey === currentPhase)) cards.push({ id: `idle:${currentPhase}`, phaseKey: currentPhase, idle: true });
  const groups = playerPhaseGroups<RoleDeckItem>(cards, currentPhase, phaseKey => ({ id: `empty:${phaseKey}`, phaseKey, idle: true }));
  const currentItem = cards.find(item => action && (action.decision || action.phaseKey === currentPhase)
    && (item.id === action.id || item.sourceIds?.includes(action.id)))
    ?? cards.find(item => item.phaseKey === currentPhase && item.dayAbility)
    ?? cards.findLast(item => item.phaseKey === currentPhase);
  const faction = snapshot.myRole?.faction ?? 'good';
  const extraAbilities = [...new Set([
    ...(snapshot.myRole?.abilityRoleIds ?? []),
    ...(snapshot.myRole?.abilityRoleId ? [snapshot.myRole.abilityRoleId] : []),
  ])].filter(id => id !== role.id).map(id => roomRoleById(id)).filter((item): item is NonNullable<typeof item> => !!item);
  const eyes = snapshot.phase === 'night' && observation?.view.seat === selfSeat && observation?.view.night === snapshot.round ? observation : undefined;
  const idle = snapshot.phase === 'night' ? eyes ? t('当前没有需要提交的选择。') : snapshot.grimoireCompleted ? t('本夜魔典展示已结束，等待黎明。')
    : roleIdle(role.id, snapshot.round, snapshot.seats.find(seat => seat.id === snapshot.selfSeatId)?.alive, extraAbilities.map(item => item.id), snapshot.myRole?.remaining)
    : snapshot.phase === 'finished' ? t('本局已结束。') : t('当前无需操作。');
  return <div className="game-panel-body"><div className="my-role-summary">
    <div className="my-role-heading"><RoleIcon role={role} size={94} /><div><h2><RoleName id={role.id} /></h2><div className="my-role-meta"><span className={`faction-label faction-label--${faction}`}><GameText text={faction === 'good' ? t('善良阵营') : t('邪恶阵营')} /></span><span className={`role-category-label role-category-label--${role.category}`}>{copy.label(ROOM_CATEGORY_NAMES[role.category])}</span>{snapshot.myRole?.remaining !== undefined && <span className="remaining-uses-inline">{t('剩余')} <strong>{snapshot.myRole.remaining}</strong> 次</span>}</div></div></div>
    <p className="ability-description">{forgotten ? copy.label('你没有能力。') : copy.ability(role)}</p>
    {!forgotten && extraAbilities.length > 0 && <div className="my-role-abilities" aria-label={t('当前拥有的额外能力')}>
      <div className="my-role-abilities__rule" aria-hidden="true" />
      <div className="my-role-abilities__content">
        <span className="my-role-abilities__label">你当前拥有的能力为</span>
        <div className="my-role-abilities__list">
          {extraAbilities.map(extra => (
            <span key={extra.id} className="my-role-abilities__item" title={copy.ability(extra)}>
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
    <section className="game-section player-action-timeline"><h3>{t('行动时间线')}</h3>
      <ActionDeck groups={groups} onGroupChange={key => send({ type: 'loadHistory', key })} current={currentItem && { groupId: currentItem.phaseKey, cardId: currentItem.id }}
        returnHint={needsDecision(currentItem?.action) ? '有行动待你选择' : undefined} render={item => {
        if (item.dayAbility) return <DayAbilityCard kind={item.dayAbility} snapshot={snapshot} begin={begin} send={send} />;
        if (item.declaration && selfSeat !== undefined) return <ActionCardShell viewer="player" abilityRoleId={declarationRole(item.declaration) ?? tableDeclaration(item.declaration)} header={null} prompt={null} footer={null}
          choice={<DeclarationSummary actor={selfSeat} claim={item.declaration} snapshot={historicalCardSnapshot(snapshot, item.declarationId)} />} />;
        if (item.action) return <ActionCard action={item.action} snapshot={snapshot} begin={begin} send={send} host={false} now={now} />;
        const info = item.information;
        if (info) return <ActionCard action={{ id: item.id, eventId: info.eventId, phaseKey: item.phaseKey, actionId: info.actionId,
          actorId: snapshot.selfSeatId ?? '', roleId: info.sourceRoleId, mode: 'M3', stage: 'complete', status: 'done', cardStage: 'delivered',
          targets: [], roleTargets: [], targetCount: 0, roleCount: 0, eligiblePlayers: [], eligibleRoles: [], information: info,
        }} snapshot={snapshot} begin={begin} send={send} host={false} now={now} />;
        const isCurrent = item.phaseKey === currentPhase;
        const message = isCurrent ? copy.label(idle) : snapshot.journalStatus?.loadingEarlier ? t('正在加载本阶段记录…') : t('本阶段无行动或信息。');
        return <ActionCardShell viewer="player" abilityRoleId={role.id} header={<div className="action-shell__role"><RoleIcon role={role} size={56} /><div className="action-shell__identity"><h3><RoleName id={role.id} /></h3></div></div>}
          prompt={null} footer={null}
          choice={<div className="action-shell__waiting"><span className="action-shell__orb" aria-hidden="true">{item.phaseKey.startsWith('D') ? <Sun size={22} /> : <Moon size={22} />}</span><p role="status">{message}</p></div>} />;
      }} />
    </section>
    {snapshot.network.connection !== 'connected' && <p role="status">{t('连接中断，恢复后同步当前行动。')}</p>}
    <Disclosure title={t('能力日志')} className="game-section" defaultOpen={phone && personalEntries.length > 0}><JournalList entries={personalEntries} seats={snapshot.seats} reader={{ selfSeat }} /></Disclosure>
  </div>;
}
