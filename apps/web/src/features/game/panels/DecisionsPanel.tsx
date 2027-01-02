import { useCopy, getCopy } from '../../../shared/i18n';
import { useLive } from '../../single-player/live-storytelling/context';
import { LiveActionDeck } from '../../single-player/live-storytelling/LiveActionDeck';
import { OpeningSequence } from '../../single-player/live-storytelling/OpeningNotice';
import { EyeOff } from 'lucide-react';
import type { ReactNode } from 'react';
import { LiveUndo } from '../../single-player/live-storytelling/LiveUndo';
import { LiveInitiative, LiveDayAbility, liveDayGroups, useLiveInitiatives, type LiveDayCard } from '../day/LiveInitiative';
import { ArrowRight, Moon, Sun } from 'lucide-react';
import { EmptyState } from '../../../shared/ui/EmptyState';
import { JournalList } from '../journal/JournalList';
import { journalRoster } from '../journal/journalGroups';
import { guestAiRestricted, isStoryteller, remoteWriteBlocked, type NightAction, type RoomSnapshot, type Seat, type StorytellerPhraseTool } from '../model';
import { ActionCard } from '../night/ActionCard';
import { FirstNightControl } from '../preparation/FirstNightControl';
import type { AskConfirm, PanelProps } from './types';
import { ActionDeck } from '../actions/ActionDeck';
import { ActionCardShell } from '../actions/ActionCardShell';
import { ActionIcon } from '../night/ActionIcon';
import { composeStorytellerTimeline, storytellerTimelineGroups } from '../actions/storytellerTimeline';
import { needsDecision, type DeckCursor, type DeckGroup } from '../actions/useActionDeck';
import { DeclarationReviewCard } from '../day/DeclarationReviewCard';
import { CLAIM_META, declarationRole } from '../day/declarations';
import { journalRoleName } from '../journal/journalRendering';
import { MezephelesToolCard, YaggababbleToolCard } from '../day/PhraseToolsCard';
import { ImmediateMadnessCard } from '../day/ImmediateMadnessCard';
import {
  MadnessEnforcerCard,
  TinkerRulingCard,
  deriveLivingTinkerSeats,
  deriveStorytellerMadnessCards,
  type StorytellerMadnessCardSpec,
} from '../day/StorytellerRulingCards';

const STORYTELLER_STATUS_LABELS: Record<string, string> = {
  idle: '空闲',
  running: '处理中',
  waiting: '等待中',
  failed: '异常',
  paused: '已暂停',
};

type SpeechCard = { id: string; kind: 'speech' };
type DayDeckCard =
  | SpeechCard
  | LiveDayCard
  | { id: string; kind: 'tinker'; seat: Seat }
  | { id: string; kind: 'madness'; spec: StorytellerMadnessCardSpec }
  | { id: string; kind: 'staticPhrase'; tool: StorytellerPhraseTool }
  | { id: string; kind: 'declarationReview' }
  | { id: string; kind: 'action'; action: NightAction };

type NightDeckCard =
  | {id:'__opening';kind:'opening'}
  | SpeechCard
  | { id: string; kind: 'yaggababble'; tool: StorytellerPhraseTool }
  | { id: '__dawn'; kind: 'dawn' }
  | { id: string; kind: 'action'; action: NightAction };

export type DecisionsPanelProps = PanelProps & {
  confirm: AskConfirm;
  onOpenVote?(): void;
  seatHistoryHint?: ReactNode;
  declarationReview?: RoomSnapshot['pendingDeclarationReview'];
  declarationProcessingAction?: NightAction;
  legacyDeclarationAction?: NightAction;
};

export function DecisionsPanel(props: DecisionsPanelProps) {
  const { t } = useCopy();
  const { snapshot, send, begin, now, confirm, declarationReview, declarationProcessingAction, legacyDeclarationAction } = props;
  const live = useLive();
  const initiatives = useLiveInitiatives(snapshot);
  if (!isStoryteller(snapshot)) return null;
  const preparing = snapshot.phase === 'setup';
  const night = snapshot.phase === 'night';
  const settlingDeclaration = snapshot.declarationReviewDetails?.stage === 'settling';
  const queue = live && settlingDeclaration ? snapshot.queue.filter(item => !item.decision) : snapshot.queue;
  const action = queue.find(item => item.decision && ['active', 'delegated'].includes(item.status));

  // Completed death-triggered decisions can retain active history entries.
  const nightComplete = !snapshot.unifiedActions || snapshot.phaseCompletions?.some(completion => completion.phaseKey === `N${snapshot.round}`);
  const waitingForNight = snapshot.resolving || !nightComplete || snapshot.queue.some(item => item.status !== 'done' && item.status !== 'skipped');
  const visibleQueue = snapshot.phase === 'day'
    ? queue.filter(item => item.phaseKey === `D${snapshot.round}`
      || (item.decision && ['active', 'delegated'].includes(item.status)))
    : snapshot.queue;
  const seenGroups = new Set<string>();
  const timeline = composeStorytellerTimeline(!live ? visibleQueue : visibleQueue.filter(item => {
    const group = item.decision?.group;
    if (group?.mode !== 'parallel') return true;
    if (seenGroups.has(group.id)) return false;
    seenGroups.add(group.id);
    return true;
  }), snapshot.seats);
  const baseGroups = storytellerTimelineGroups(timeline, snapshot.seats, snapshot.secretSeats, snapshot);
  const preparingRoles=!!live?.openingPending;
  const includeOpening=!!(night && snapshot.round===1 && live?.opening && live.firstNightStarted);
  const dawnReady = night && !preparingRoles && !waitingForNight && !snapshot.grimoire?.id;
  const phraseTools = (snapshot.storytellerPhraseTools ?? []).filter(tool => snapshot.seats.some(seat => seat.id === tool.seatId && seat.alive));
  const speech = snapshot.immediateMadness;
  const speechGroups: DeckGroup<SpeechCard>[] = speech && !speech.queued ? [{
    id: '__immediate_madness', label: '禁卫军', title: '禁卫军 · 裁定求死言论', roleId: speech.role,
    isStatic: true, cards: [{ id: '__immediate_madness', kind: 'speech' }],
  }] : [];
  const speechCard = speech && <ImmediateMadnessCard key={`${snapshot.phase}:${snapshot.round}`}
    snapshot={snapshot} tool={speech} send={send} begin={begin} now={now} />;

  const nightPhraseGroups: DeckGroup<NightDeckCard>[] = phraseTools
    .filter(tool => tool.kind === 'yaggababble' && (snapshot.round > 1 && !tool.triggeredToday || (tool.triggeredToday ?? 0) > (tool.killsUsedToday ?? 0)))
    .map((tool, index, list) => {
      const remaining = Math.max(0, (tool.triggeredToday ?? 0) - (tool.killsUsedToday ?? 0));
      const id = `__night_yagg:${tool.seatId}`;
      return {
        id,
        label: '牙噶巴卜',
        title: '牙噶巴卜 · 选择死亡玩家',
        roleId: 'Yaggababble',
        isStatic: true,
        ...(remaining ? { badge: remaining } : {}),
        ...(index === list.length - 1 && baseGroups.length > 0 ? { dividerAfter: true } : {}),
        cards: [{ id, kind: 'yaggababble' as const, tool }],
      };
    });

  const nightActionGroups: DeckGroup<NightDeckCard>[] = baseGroups.map(group => ({
    id: group.id,
    label: group.label,
    title: group.title,
    roleId: group.roleId,
    cards: group.cards.map(card => ({ id: card.id, kind: 'action' as const, action: card.action })),
  }));

  const nightGroups: DeckGroup<NightDeckCard>[] = [
    ...(includeOpening?[{id:'__opening',label:'首夜准备',roleId:'__opening',cards:[{id:'__opening' as const,kind:'opening' as const}]}]:[]),
    ...(night ? speechGroups : []),
    ...(night ? nightPhraseGroups : []),
    ...nightActionGroups,
    ...(night && (live || nightActionGroups.length || speechGroups.length) ? [{
      id: '__dawn',
      disabled:preparingRoles,
      label: t('黎明结算'),
      title: t('黎明结算'),
      roleId: '__dawn',
      cards: [{ id: '__dawn' as const, kind: 'dawn' as const }],
    }] : []),
  ];

  const currentAction = action ?? queue.find(item => item.status === 'active' || item.status === 'delegated')
    ?? (waitingForNight ? queue.find(item => item.status === 'waiting') : undefined) ?? queue.at(-1);
  const currentCard = currentAction && timeline.find(item => item.sourceIds.includes(currentAction.id));
  const nightCursor: DeckCursor | undefined = preparingRoles ? {groupId:'__opening',cardId:'__opening'} : dawnReady && (live || nightActionGroups.length)
    ? { groupId: '__dawn', cardId: '__dawn' }
    : currentCard ? { groupId: currentCard.action.groupId ?? currentCard.action.actionId ?? currentCard.action.id, cardId: currentCard.id } : undefined;
  const completedGroups = baseGroups.filter(group => group.cards.every(card => ['done', 'skipped'].includes(card.action.status))).length;
  const dawnEntries = snapshot.journal.filter(entry => entry.phase === 'night' && entry.day + 1 === snapshot.round);

  const Deck = live ? LiveActionDeck : ActionDeck;
  const nightDeck = !!nightGroups.length && <Deck key={live ? `N${snapshot.round}` : undefined} groups={nightGroups} current={nightCursor} historyBlocked={remoteWriteBlocked(snapshot)}
    returnHint={needsDecision(action) ? t('有行动待你决策') : undefined} render={(item, controls) => {
    if (item.kind === 'opening') return <OpeningSequence snapshot={snapshot}/>;
    if (item.kind === 'speech') return speechCard;
    if (item.kind === 'yaggababble') {
      return <YaggababbleToolCard {...props} tool={item.tool} />;
    }
    if (item.kind === 'dawn') {
      return <ActionCardShell viewer="storyteller"
        header={<div className="action-shell__role"><ActionIcon roleId="__dawn" size={56} /><div className="action-shell__identity"><h3>{t('黎明结算')} · {getCopy().phase(true, snapshot.round)}</h3></div></div>}
        prompt={dawnReady ? t('今夜行动已全部完成，核对变化后即可进入白天：') : null}
        choice={dawnReady
          ? <div className="dawn-review__list"><JournalList showPhase={false} entries={dawnEntries} history={snapshot.journal} includeEntry={entry => entry.category === 'state' || entry.category === 'ruling' || entry.event.type === 'death.resolved'} seats={journalRoster(snapshot)} reader={{ storyteller: true }} /></div>
          : <div className="action-shell__waiting"><span className="action-shell__orb" aria-hidden="true"><Sun size={22} /></span><p role="status">{t('等待今夜剩余行动完成…')}</p></div>}
        effects={null}
        footer={dawnReady
          ? <button type="button" className="button button--primary button--wide" disabled={live?.busy || remoteWriteBlocked(snapshot)} onClick={() => send({ type: 'dawn' })}>{t('进入白天')}</button>
          : null} />;
    }
    return <ActionCard action={item.action} snapshot={snapshot} begin={begin} send={send} host now={now} stepControls={controls} />;
  }} label={t('说书人行动队列')} />;

  // Daytime unified storyteller queue: [Role-specific static cards (left)] | [Dynamic events (right)]
  const livingTinkers = deriveLivingTinkerSeats(snapshot);
  const madnessCards = deriveStorytellerMadnessCards(snapshot);
  const dayStaticGroups: DeckGroup<DayDeckCard>[] = [
    ...liveDayGroups(initiatives),
    ...speechGroups,
    ...livingTinkers.map(seat => {
      const id = `__tinker:${seat.id}`;
      return {
        id,
        label: '修补匠',
        title: `修补匠 · ${seat.number}号 ${seat.name ?? ''}`,
        roleId: 'Tinker',
        isStatic: true,
        cards: [{ id, kind: 'tinker' as const, seat }],
      };
    }),
    ...madnessCards.map(spec => ({
      id: spec.id,
      label: spec.label,
      title: spec.title,
      roleId: spec.enforcerRoleId,
      isStatic: true,
      cards: [{ id: spec.id, kind: 'madness' as const, spec }],
    })),
    ...phraseTools.map(tool => {
      const remaining = Math.max(0, (tool.triggeredToday ?? 0) - (tool.killsUsedToday ?? 0));
      const id = `__static_phrase:${tool.kind}:${tool.seatId}`;
      return {
        id,
        label: tool.kind === 'mezepheles' ? '灵言师' : '牙噶巴卜',
        title: tool.kind === 'mezepheles' ? '灵言师 · 记录秘密词触发' : '牙噶巴卜 · 裁定死亡',
        roleId: tool.kind === 'mezepheles' ? 'Mezepheles' : 'Yaggababble',
        isStatic: true,
        ...(tool.kind === 'yaggababble' && remaining > 0 ? { badge: remaining } : {}),
        cards: [{ id, kind: 'staticPhrase' as const, tool }],
      };
    }),
  ];

  const dayDynamicGroups: DeckGroup<DayDeckCard>[] = [];
  const hasDeclarationCard = !live && (!!declarationReview || settlingDeclaration);
  const declarationCardId = `decl:${declarationReview?.id ?? snapshot.declarationReviewDetails?.id ?? 'active'}`;

  if (hasDeclarationCard) {
    const role = declarationRole(declarationReview?.claim, snapshot.declarationReviewDetails?.ability);
    const roleId = role ?? declarationProcessingAction?.roleId;
    dayDynamicGroups.push({
      id: declarationCardId,
      label: role ? CLAIM_META[role].title : roleId ? journalRoleName(roleId) : t('白天行动'),
      roleId,
      badge: true,
      cards: [{ id: declarationCardId, kind: 'declarationReview' }],
    });
  } else if (legacyDeclarationAction) {
    dayDynamicGroups.push({
      id: legacyDeclarationAction.id,
      label: journalRoleName(legacyDeclarationAction.roleId),
      roleId: legacyDeclarationAction.roleId,
      badge: true,
      cards: [{ id: legacyDeclarationAction.id, kind: 'action', action: legacyDeclarationAction }],
    });
  }

  for (const group of baseGroups) {
    if (legacyDeclarationAction && group.cards.some(card => card.sourceIds.includes(legacyDeclarationAction.id))) continue;
    if (declarationProcessingAction && settlingDeclaration && group.cards.some(card => card.sourceIds.includes(declarationProcessingAction.id))) continue;
    const isPending = group.cards.some(card => card.action.decision && ['active', 'delegated'].includes(card.action.status));
    // Follow-up rulings belong to the same role holder's standing tool.
    const standingGroup = dayStaticGroups.find(candidate => candidate.roleId === group.roleId && candidate.cards.some(card => {
      const holderId = card.kind === 'speech' ? snapshot.seats.find(seat => seat.number === speech?.seat)?.id
        : card.kind === 'madness' ? (card.spec.enforcerSeat ?? card.spec.targetSeat).id
        : card.kind === 'tinker' ? card.seat.id : card.kind === 'staticPhrase' ? card.tool.seatId : undefined;
      return holderId && group.cards.every(item => item.action.actorId === holderId);
    }));
    if (standingGroup) {
      standingGroup.cards.push(...group.cards.map(card => ({ id: card.id, kind: 'action' as const, action: card.action })));
      if (isPending) standingGroup.badge = true;
      continue;
    }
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

  const activeDayCard = [...dayDynamicGroups, ...dayStaticGroups].flatMap(group => group.cards.map(card => ({ group, card })))
    .find(({ card }) => card.kind === 'declarationReview'
      || card.kind === 'action' && card.action.decision && ['active', 'delegated'].includes(card.action.status));
  const currentDayGroup = currentCard && dayGroups.find(group => group.cards.some(card => card.id === currentCard.id));
  const dayCursor: DeckCursor | undefined = activeDayCard
    ? { groupId: activeDayCard.group.id, cardId: activeDayCard.card.id }
    : currentDayGroup && currentCard
      ? { groupId: currentDayGroup.id, cardId: currentCard.id }
      : dayDynamicGroups.length
        ? { groupId: dayDynamicGroups[dayDynamicGroups.length - 1]!.id, cardId: dayDynamicGroups[dayDynamicGroups.length - 1]!.cards[0]!.id }
        : dayStaticGroups.length
          ? { groupId: dayStaticGroups[0]!.id, cardId: dayStaticGroups[0]!.cards[0]!.id }
          : undefined;

  const dayNeedsDecision = activeDayCard?.card.kind === 'declarationReview'
    ? settlingDeclaration ? needsDecision(declarationProcessingAction) : !!declarationReview
    : activeDayCard?.card.kind === 'action' && needsDecision(activeDayCard.card.action);
  const showNominationLink = snapshot.dayStage === 'chat' && props.onOpenVote && !activeDayCard
    && !snapshot.pendingDeclaration && !snapshot.paused && !snapshot.resolving;
  const recordClaim = live && initiatives.some(item => item.claims)
    ? <LiveInitiative snapshot={snapshot} begin={begin} choices={initiatives} inDeck={dayGroups.length > 0} /> : undefined;
  const dayDeck = dayGroups.length > 0
    ? <Deck key={live ? `D${snapshot.round}` : undefined} groups={dayGroups} current={dayCursor} leadingAction={recordClaim} historyBlocked={remoteWriteBlocked(snapshot)}
        returnHint={dayNeedsDecision ? t('有行动待你决策') : undefined} render={(item, controls) => {
        if (item.kind === 'initiative') return <LiveDayAbility item={item} begin={begin} />;
        if (item.kind === 'tinker') return <TinkerRulingCard seat={item.seat} snapshot={snapshot} send={send} confirm={confirm} />;
        if (item.kind === 'speech') return speechCard;
        if (item.kind === 'madness') return <MadnessEnforcerCard spec={item.spec} snapshot={snapshot} send={send} />;
        if (item.kind === 'staticPhrase') {
          return item.tool.kind === 'mezepheles'
            ? <MezephelesToolCard {...props} tool={item.tool} />
            : <YaggababbleToolCard {...props} tool={item.tool} />;
        }
        if (item.kind === 'declarationReview') {
          return <DeclarationReviewCard snapshot={snapshot} review={declarationReview} processingAction={declarationProcessingAction} send={send} begin={begin} now={now} />;
        }
        return <ActionCard action={item.action} snapshot={snapshot} begin={begin} send={send} host now={now} stepControls={controls} />;
      }} label={t('说书人白天决策队列')} />
    : recordClaim ? <div className="action-deck__tabs-row">{recordClaim}</div>
    : <EmptyState title={t('当前暂无待处理白天决策')} description={live ? "有可处理的行动时，卡片会出现在这里。" : t('玩家发起公开声明、私访或触发白天角色效果时，决策卡片会出现在这里。')} icon={<Sun size={30} />} />;

  return <div className="game-panel-body game-stack decisions-panel">
    {preparing && !action && (snapshot.rolesDealt
      ? <FirstNightControl snapshot={snapshot} send={send} />
      : <EmptyState title={t('暂无待决策行动')} description={t('分发角色后，待处理的行动会出现在这里。')} icon={<Moon size={30} />} />)}
    {preparing && action && <ActionCard action={action} snapshot={snapshot} begin={begin} send={send} host now={now} />}
    {night && <>
      <div className="night-actions__heading">
        <div className="night-actions__title-row"><h2>{t('夜晚行动')}</h2>{!preparingRoles && baseGroups.length+Number(includeOpening)>0 && <span>{completedGroups+Number(includeOpening)}/{baseGroups.length+Number(includeOpening)}</span>}</div>
        {live && <div className="live-header-tools">
          {preparingRoles&&<button type="button" className="live-tool" aria-label="遮屏" onClick={live.shield} disabled={live.busy}><EyeOff size={16}/></button>}
          <LiveUndo blocked={remoteWriteBlocked(snapshot)} /></div>}
        {!live && night && snapshot.confirmRoutineActions !== undefined && <label className="night-actions__routine"><span>{t('逐项确认常规行动')}</span><input type="checkbox" className="sr-only" checked={snapshot.confirmRoutineActions} disabled={remoteWriteBlocked(snapshot)} onChange={event => send({ type: 'setRoutineConfirmation', yes: event.target.checked })} /><span className="night-actions__switch" aria-hidden="true" /></label>}
      </div>
      {props.seatHistoryHint}
      {speech?.queued && action && action.decision?.type !== 'madness' && <p className="game-callout" role="status">已记录发言。请先完成当前行动，随后裁定仍有效的言论。</p>}
      {nightDeck}
      {night && !nightGroups.length && waitingForNight && <div className="action-shell__waiting" role="status"><span className="action-shell__orb" aria-hidden="true"><Moon size={22} /></span><p>{t('等待夜晚推进…')}</p></div>}
    </>}
    {snapshot.phase === 'day' && <>
      <div className="night-actions__heading day-discussion">
        <div className="night-actions__title-row">
          <h2>{t('白天决策')}</h2>
          <span>{getCopy().phase(false, snapshot.round)}{dayDynamicGroups.length > 0 ? ` · ${getCopy().eventCount(dayDynamicGroups.length)}` : ''}</span>
        </div>
        <div className={live ? 'live-header-tools' : undefined}>
          {live && <LiveUndo blocked={remoteWriteBlocked(snapshot)} />}
          {showNominationLink && <button type="button" className={live ? 'live-tool' : 'text-button'} onClick={props.onOpenVote}>
            {t('前往提名')}<ArrowRight size={16} aria-hidden="true" />
          </button>}
        </div>
      </div>
      {dayDeck}
      {!!snapshot.dayPreview?.length && <section className="game-section" aria-label={t('相关技能影响')}><h3>{t('相关技能影响')}</h3>{snapshot.dayPreview.map(text => <p key={text} className="game-callout">{text}</p>)}</section>}
    </>}
    {!live && snapshot.storytellerControl && (!guestAiRestricted(snapshot) || snapshot.storytellerControl.mode === 'automated') && <section className="decisions-panel__section storyteller-control-row" aria-label={t('说书人控制')}>
      <div className="storyteller-control-row__info">
        <h3 className="panel-subheading">{t('说书人控制')}</h3>
        <span className="storyteller-control-row__status">{snapshot.storytellerControl.mode === 'automated' ? '自动处理' : '人工处理'} · {STORYTELLER_STATUS_LABELS[snapshot.storytellerControl.status] ?? snapshot.storytellerControl.status}</span>
      </div>
      <button type="button" className="button button--secondary button--small" disabled={remoteWriteBlocked(snapshot) || (!snapshot.storytellerControl.available && snapshot.storytellerControl.mode === 'human')} onClick={() => send({ type: 'control', yes: snapshot.storytellerControl?.mode !== 'automated' })}>{snapshot.storytellerControl.mode === 'automated' ? '切换人工处理' : '切换自动处理'}</button>
    </section>}
  </div>;
}
