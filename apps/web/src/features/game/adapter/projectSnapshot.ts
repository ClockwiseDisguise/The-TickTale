import { remarkName } from '../../friends/remarkStore';
import { verdictReasonText } from '@ticktale/characters/journal-text';
import { playerName } from '../text/playerName';
import { isHumanStoryteller } from '../../../shared/roomIdentity';
import { aiAvatarUrl } from '@ticktale/content/ai-avatars';
import type { ConfigurationDto, DecisionDto, GameDto, RoomMemberDto, SnapshotDto } from '@ticktale/protocol';
import type { RoomEntry } from '../../../shared/types';
import { informationReceipt, ownInformationEntries, renderJournalEntry } from '../journal/journalRendering';
import type { GameSnapshot, NightAction, RoomMember, RoomSnapshot, SecretSeat, StorytellerPhraseTool, VoteResult } from '../model';
import { informationChoice, type DecisionDrafts } from './decisionDrafts';
import type { JournalView } from './journalSync';
import { projectActionCards } from './projectActionCards';
import { projectStorytellerQueue, setupQueueGroup } from './projectStorytellerQueue';
import { knownSeatRole } from './knownExtraAbilities';
import { tableSeats } from './tableSeats';

const asRecord = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const refSeats = (value: unknown): number[] => Array.isArray(value) ? value.flatMap(item => typeof asRecord(item).seat === 'number' ? [Number(asRecord(item).seat)] : []) : [];

function deriveStorytellerPhraseTools(
  actions: readonly NightAction[] | undefined,
  entries: readonly GameSnapshot['journal'][number][],
  secretSeats: readonly SecretSeat[],
  round: number,
  number: (seatId: string) => number,
): StorytellerPhraseTool[] {
  if (!actions?.length) return [];
  const tools: StorytellerPhraseTool[] = [];
  const seen = new Set<string>();
  const phraseDeathActions = new Set(entries.flatMap(entry =>
    entry.day === round && entry.actionId && entry.event.type === 'action.started' && entry.event.abilityKey === 'phraseDeaths'
      ? [entry.actionId] : [],
  ));
  const killsUsedToday = entries.filter(entry =>
    entry.actionId && phraseDeathActions.has(entry.actionId)
    && entry.event.type === 'death.resolved' && entry.event.outcome === 'killed',
  ).length;
  for (let i = actions.length - 1; i >= 0; i--) {
    const action = actions[i]!;
    const ref = asRecord(action.cardReference);
    const phraseKey = typeof ref.phraseKey === 'string' ? ref.phraseKey : undefined;
    if (!phraseKey) continue;
    const seatId = action.actorId;
    const seat = secretSeats.find(item => item.id === seatId);
    if (phraseKey.startsWith('mezepheles.word:') && !seen.has(`mezepheles:${seatId}`)) {
      if (seat && seat.trueRole && seat.trueRole.toLowerCase() !== 'mezepheles') continue;
      seen.add(`mezepheles:${seatId}`);
      const wordEntry = entries.findLast(entry =>
        entry.event.type === 'information.received' && entry.event.recipientSeat === number(seatId)
        && entry.event.actualMessage.type === 'secretWord',
      );
      const wordFromCard = actions.findLast(item =>
        item.actorId === seatId && item.content?.type === 'information' && item.content.message.type === 'secretWord',
      );
      const text = wordEntry?.event.type === 'information.received' && wordEntry.event.actualMessage.type === 'secretWord'
        ? wordEntry.event.actualMessage.word
        : wordFromCard?.content?.type === 'information' && wordFromCard.content.message.type === 'secretWord'
          ? wordFromCard.content.message.word : '';
      const triggered = entries.some(entry => entry.event.type === 'phrase.triggered' && entry.event.phraseKey === phraseKey);
      tools.push({ kind: 'mezepheles', seatId, phraseKey, text, triggered });
    } else if (phraseKey.startsWith('yaggababble.phrase:') && !seen.has(`yaggababble:${seatId}`)) {
      if (seat && seat.trueRole && seat.trueRole.toLowerCase() !== 'yaggababble') continue;
      seen.add(`yaggababble:${seatId}`);
      const instanceId = phraseKey.slice('yaggababble.phrase:'.length) || undefined;
      const phraseEntry = entries.findLast(entry =>
        entry.event.type === 'information.received' && entry.event.recipientSeat === number(seatId)
        && entry.event.actualMessage.type === 'secretPhrase',
      );
      const phraseFromCard = actions.findLast(item =>
        item.actorId === seatId && item.content?.type === 'information' && item.content.message.type === 'secretPhrase',
      );
      const text = phraseEntry?.event.type === 'information.received' && phraseEntry.event.actualMessage.type === 'secretPhrase'
        ? phraseEntry.event.actualMessage.phrase
        : phraseFromCard?.content?.type === 'information' && phraseFromCard.content.message.type === 'secretPhrase'
          ? phraseFromCard.content.message.phrase : '';
      const triggeredToday = entries.reduce((sum, entry) =>
        entry.phase === 'day' && entry.day === round && entry.event.type === 'phrase.triggered'
        && entry.event.phraseKey === phraseKey && entry.event.channel === 'public'
          ? sum + entry.event.count : sum, 0);
      tools.push({ kind: 'yaggababble', seatId, phraseKey, text, instanceId, triggeredToday, killsUsedToday });
    }
  }
  return tools.reverse();
}

interface ProjectionInput {
  latest: SnapshotDto | undefined;
  room: RoomEntry;
  local: (ConfigurationDto & { canRandomize: boolean }) | undefined;
  isStoryteller: boolean;
  selfSeat: number | undefined;
  uiRole: (id: string | undefined) => string;
  drafts: DecisionDrafts;
  submitted: ReadonlySet<string>;
  accepted: ReadonlySet<string>;
  journal: JournalView;
  connectionState: GameSnapshot['network']['connection'];
  busy: boolean;
  error: string | undefined;
  commandFailure?: number;
  now: () => number;
  liveStorytelling?: boolean;
}

export function projectSnapshot({
  latest, room, local, isStoryteller, selfSeat, uiRole, drafts, submitted, accepted, journal, connectionState, busy, error, commandFailure, now, liveStorytelling = false,
}: ProjectionInput): RoomSnapshot {
  const table = tableSeats(latest?.room);
  const { id: seatId } = table;
  const avatar = (member: RoomMemberDto) => (room.profile.guest ? undefined : member.avatar)
    ?? (member.ai ? aiAvatarUrl(member.aiAvatarId) : undefined);
  const roomMembers: RoomMember[] = (latest?.room.members ?? []).map(member => ({
    id: member.accountId, name: remarkName(member.accountId, member.displayName), seat: member.seat,
    avatar: avatar(member), avatarFrameId: member.avatarFrameId, bubbleThemeId: member.bubbleThemeId,
    ...(member.guest ? { guest: true } : {}),
    ...(member.personaId ? { personaId: member.personaId } : {}),
    ...(member.ai ? { aiControlled: true } : {}),
    host: member.accountId === latest!.room.hostId,
    storyteller: isHumanStoryteller(latest!.room, member.accountId),
    self: member.accountId === room.profile.id,
  }));
  const name = (id: string | number | undefined): string => {
    const seat = table.number(id);
    const member = latest?.room.members.find(candidate => candidate.seat === seat);
    return Number.isSafeInteger(seat) && seat >= 0 && id !== ''
      ? playerName(seat, member ? remarkName(member.accountId, member.displayName) : undefined) : '玩家';
  };

  function actionFor(decision: DecisionDto, game: GameDto): NightAction {
    const actorSeat = decision.actorSeat ?? decision.ownerSeat ?? game.self?.seat;
    const sourceRole = !isStoryteller && decision.grantedByOther ? game.self?.role : decision.roleId ?? game.players.find(player => player.seat === actorSeat)?.role ?? game.self?.role ?? undefined;
    const disguise = historicalDisplayRole(actorSeat);
    const role = uiRole((sourceRole === 'drunk' || sourceRole === 'marionette') && disguise && game.lifecycle !== 'starting' ? disguise : sourceRole ?? undefined);
    const bluffs = decision.type === 'bluffs' && !decision.bluffRecipients;
    const selectedBluffs = drafts.bluffs[decision.id];
    const reference = asRecord(decision.reference);
    const recognition = decision.type === 'recognition';
    const minions = refSeats(reference.minions).map(seatId);
    const demonSeat = asRecord(reference.demon).seat;
    const demon = typeof demonSeat === 'number' ? seatId(demonSeat) : '';
    const demons = Array.isArray(reference.demons) ? refSeats(reference.demons).map(seatId) : demon ? [demon] : [];
    const recipients = Array.isArray(reference.recipientSeats) ? reference.recipientSeats.filter((seat): seat is number => typeof seat === 'number').map(seatId) : reference.audience === 'minions' ? minions : [demon];
    return {
      decision, draftNotice: drafts.notices[decision.id], trigger: decision.prompt, id: decision.id, actorId: actorSeat === undefined ? '' : seatId(actorSeat), roleId: recognition ? reference.audience === 'minions' ? '__minions' : '__demon' : bluffs ? '__bluffs' : role,
      ...(recognition ? { recognition: { recipientIds: recipients, playerIds: [...demons, ...minions], text: decision.prompt } } : {}),
      mode: bluffs ? 'M7' : decision.type === 'pairInformation' ? 'M1' : 'M3',
      stage: bluffs ? selectedBluffs?.length === decision.max ? 'decision' : 'choose' : ['abilitySet', 'pairInformation', 'information', 'confirmation', 'registerPlayer', 'dreamerInformation', 'savantInformation', 'artistInformation', 'madness', 'booleanRuling', 'textInput', 'subjectiveInformation', 'fishermanAdvice', 'informationPlan', 'informationPlanFilter', 'roleListInformation'].includes(decision.type) ? 'decision' : 'choose',
      status: decision.delegated ? 'delegated' : 'active', deadline: decision.deadline, canAnswer: decision.canAnswer && !submitted.has(decision.id),
      cardStage: accepted.has(decision.id) ? 'accepted' : submitted.has(decision.id) ? 'submitting' : undefined,
      grantedByOther: decision.grantedByOther,
      choiceOperation: decision.choiceOperation, choiceIndex: decision.choiceIndex, choiceTotal: decision.choiceTotal,
      choiceContext: decision.choiceContext,
      targets: [], roleTargets: selectedBluffs?.map(uiRole) ?? [],
      targetCount: decision.type === 'choosePlayer' ? decision.max : 0,
      roleCount: bluffs ? decision.max : decision.type === 'chooseRole' ? 1 : 0,
      eligiblePlayers: decision.candidates.map(seatId), eligibleRoles: decision.roles.map(uiRole),
      ...(role === 'Fortuneteller' && decision.kind === 'storyteller' && decision.type === 'choosePlayer' && decision.max === 1 ? { setup: 'redHerring' as const } : {}),
      canAdjust: reference.reason === 'malady',
      ...(decision.type === 'pairInformation' && decision.canAnswer ? { informationChoice: informationChoice(decision, drafts, uiRole, seatId) } : {}),
    };
  }

  function historicalDisplayRole(seat: number | undefined): string | undefined {
    const receipt = ownInformationEntries(journal.entries, seat).findLast(entry => entry.event.channel === 'setup' && entry.event.actualMessage.type === 'identity');
    return receipt?.event.actualMessage.type === 'identity' ? receipt.event.actualMessage.role : undefined;
  }

  const game = latest?.game;
  const configuration = local ?? latest?.configuration;
  const setup = local ?? latest?.setup;
  const viewer = isStoryteller ? 'storyteller' : selfSeat !== undefined || !game ? 'player' : 'spectator';
  const gamePlayers = game?.players ?? [];
  const publicRoles = new Map<number, string>();
  if (game && game.lifecycle !== 'ended') {
    for (const entry of journal.entries) {
      const event = entry.event;
      if (event.type === 'ability.announced') {
        if (event.fact?.key === 'banshee.activation' && event.fact.value === true && typeof event.fact.seat === 'number') {
          publicRoles.set(event.fact.seat, uiRole('banshee'));
        } else {
          const vizierMatch = /^([1-9]\d*)号是维齐尔[。.]?$/.exec(event.text.trim());
          if (vizierMatch) publicRoles.set(Number(vizierMatch[1]), uiRole('vizier'));
        }
      } else if (event.type === 'life.announced' && event.alive && publicRoles.get(event.seat) === uiRole('banshee')) {
        publicRoles.delete(event.seat);
      }
    }
  }
  const seats = table.order.map(number => {
    const traveler = table.travelers.get(number);
    const member = latest?.room.members.find(candidate => candidate.seat === number);
    const player = gamePlayers.find(candidate => candidate.seat === number);
    const publicRole = traveler?.role ?? publicRoles.get(number);
    return { id: seatId(number), number, playerId: member?.accountId ?? traveler?.accountId, guest: member?.guest, cardBackId: member?.cardBackId,
      name: member ? remarkName(member.accountId, member.displayName) : traveler?.name, avatar: member && avatar(member), online: !!member && connectionState === 'connected', alive: player?.alive ?? true,
      deadVoteUsed: player?.alive === false && player.deadVoteAvailable === false,
      ...(publicRole ? { publicRole } : {}),
      ...(game?.lifecycle === 'ended' && player?.role ? { revealedRole: uiRole(player.role), revealedFaction: player.alignment } : {}),
      ...(game?.lifecycle === 'ended' && (player?.role === 'drunk' || player?.role === 'marionette' || player?.role === 'lunatic') ? { perceivedReveal: uiRole(historicalDisplayRole(number)) || undefined } : {}),
    };
  });
  const phase = !game ? 'setup' : game.lifecycle === 'ended' ? 'finished' : game.operation === 'enterNight' ? 'night' : game.lifecycle === 'ready' || game.lifecycle === 'starting' ? 'setup' : game.phase;
  const round = game ? game.phase === 'night' || game.operation === 'enterNight' ? game.dayNumber + 1 : Math.max(1, game.dayNumber) : 1;
  const secretSeats: SecretSeat[] = seats.map(seat => {
    const player = gamePlayers.find(candidate => candidate.seat === seat.number);
    const traveler = table.travelers.get(seat.number);
    const trueRole = player?.role ? uiRole(player.role) : traveler?.role;
    return { id: seat.id, trueRole, perceivedRole: (player?.role === 'drunk' || player?.role === 'marionette' || player?.role === 'lunatic' || player?.role === 'wudaozhe') ? uiRole(historicalDisplayRole(seat.number)) || undefined : trueRole,
      trueFaction: player?.alignment ?? traveler?.alignment ?? 'good', drunk: player?.drunk ?? false, poisoned: player?.poisoned ?? false,
      ...(!game && configuration?.rolePresets.find(preset => preset.seat === seat.number) ? { presetRole: uiRole(configuration.rolePresets.find(preset => preset.seat === seat.number)!.role), presetPerceivedRole: uiRole(configuration.rolePresets.find(preset => preset.seat === seat.number)!.requirements.find(requirement => requirement.value)?.value) || undefined } : {}),
    };
  });
  const information = viewer === 'player' && game ? ownInformationEntries(journal.entries, selfSeat).map(entry => table.info(informationReceipt(entry, journal.epoch, name))) : [];
  const nativeActions = game?.actionCards !== undefined && viewer !== 'spectator' ? projectActionCards(game, viewer, actionFor, uiRole, name, submitted, accepted, liveStorytelling, table) : undefined;
  const pendingActions = nativeActions?.filter(action => action.decision) ?? game?.decisions.map(decision => actionFor(decision, game)) ?? [];
  const history: NightAction[] = nativeActions?.filter(action => !action.decision) ?? (game?.actions ?? []).map(summary => ({
    id: summary.id, actorId: seatId(summary.actorSeat),
    roleId: summary.setup ? { minionRecognition: '__minions', demonRecognition: '__demon', demonBluffs: '__bluffs' }[summary.setup.kind] : uiRole(summary.roleId), mode: 'M3',
    ...(summary.setup ? { recipientIds: summary.setup.recipientSeats.map(seatId) } : {}),
    ...setupQueueGroup(summary, game?.actions, uiRole, game?.players.find(player => player.seat === summary.actorSeat)?.role),
    stage: 'complete', status: summary.state === 'queued' ? 'waiting' : summary.state === 'skipped' ? 'skipped' : ['choosing','running','submitted'].includes(summary.state) ? 'active' : 'done',
    targets: summary.targets.map(seatId), roleTargets: summary.roleTargets.map(uiRole), targetCount: 0, roleCount: 0,
    eligiblePlayers: [], eligibleRoles: [], canAnswer: false, round: summary.night,
    result: summary.state === 'received' ? (liveStorytelling ? '本夜信息已告知。' : '本夜信息已送达。') : summary.state === 'submitted' ? '选择已记录，等待处理。' : summary.state === 'queued' ? '等待行动' : '行动已结束。',
  }));
  const placed = new Set<string>();
  const legacyQueue = history.filter(action => action.round === round).flatMap(action => {
    const pending = action.status === 'active' ? pendingActions.filter(pending => pending.decision?.presentation?.groupId === action.id || pending.decision?.presentation?.actionId === action.id || pending.id === action.id) : [];
    pending.forEach(item => placed.add(item.id));
    if (pending.length) return pending.map(item => ({ ...item, groupId: action.groupId, queueLabel: action.queueLabel, queueRoleId: action.queueRoleId, recipientIds: action.recipientIds,
      targets: item.targets.length ? item.targets : action.targets, roleTargets: item.roleTargets.length ? item.roleTargets : action.roleTargets }));
    // First-night Drunk setup and scheduling are internal; keep real decisions above.
    return action.round === 1 && action.roleId === uiRole('drunk') ? [] : [action];
  });
  legacyQueue.push(...pendingActions.filter(action => !placed.has(action.id)));
  const queue = nativeActions && isStoryteller && game ? projectStorytellerQueue(game, nativeActions, round, uiRole, seatId) : legacyQueue;
  const voting = game?.voting;
  const pendingNomination = game?.pendingNomination;
  const nomination = voting ? {
    actorId: seatId(voting.nominator), targetId: seatId(voting.nominee), order: voting.order.map(seatId), cursor: voting.cursor,
    ...(voting.visibility ? { visibility: voting.visibility } : {}),
    votes: Object.fromEntries(voting.ballots.filter(ballot => ballot.counted !== undefined).map(ballot => [seatId(ballot.seat), !!ballot.counted])),
    voteCounts: Object.fromEntries(voting.ballots.filter(ballot => ballot.counted !== undefined && ballot.votes !== undefined).map(ballot => [seatId(ballot.seat), ballot.votes!])),
    hands: Object.fromEntries(voting.ballots.map(ballot => [seatId(ballot.seat), { raised: ballot.raised, ...(ballot.votes !== undefined ? { votes: ballot.votes } : {}), useDeadVote: ballot.useDeadVote === true }])),
  } : pendingNomination ? { actorId: seatId(pendingNomination.nominator), targetId: seatId(pendingNomination.nominee), order: [], cursor: 0, votes: {} } : undefined;
  const networkError = error ?? game?.error ?? (connectionState === 'connected' ? journal.error : undefined);
  const selfSeatId = selfSeat === undefined ? undefined : seatId(selfSeat);
  const snapshot: GameSnapshot = {
    extras: latest?.room.extras,
    ...(nativeActions ? { unifiedActions: true } : {}),
    phaseCompletions: game?.phaseCompletions,
    confirmRoutineActions: isStoryteller ? game?.confirmRoutineActions ?? latest?.configuration?.confirmRoutineActions : undefined,
    declarationPresentation: game?.declarationPresentation,
    declarationReviewDetails: isStoryteller ? game?.declarationReviewDetails : undefined,
    draftNotices: Object.entries(drafts.noticeVersions).map(([actionId, version]) => ({ actionId, version, message: drafts.notices[actionId]! })),
    manualProgression: game?.manualProgression,
    evilChat: game?.evilChat && {
      members: game.evilChat.members.map(member => ({ ...member, displayName: remarkName(member.accountId, member.displayName) })),
    },
    deliveryDelay: latest?.setup.deliveryDelay ?? { minSeconds: 0, maxSeconds: 0 },
    aiSpeech: structuredClone(latest?.setup.aiSpeech ?? { preset: 'balanced' }),
    grimoire: connectionState === 'connected' ? game?.grimoire : undefined,
    grimoireCompleted: connectionState === 'connected' ? game?.grimoireCompleted : undefined,
    gameId: game?.id, completedDeclarationIntents: game?.self?.completedDeclarationIntents, pendingDeclaration: game?.pendingDeclaration, declarationResult: game?.declarationResult,
    pendingDeclarationReview: game?.pendingDeclarationReview, declarationReviewResult: game?.declarationReviewResult,
    usedDeclarationsToday: game?.self?.usedDeclarationsToday,
    dayAbilities:game?.self?.dayAbilities,
    dayPolicy: viewer === 'player' ? game?.self?.dayPolicy : undefined,
    nominationCandidates: (isStoryteller ? game?.nominationCandidates : game?.self?.nominationCandidates)?.map(seatId),
    tallyConcealed: game?.tallyConcealed,
    dayPreview: isStoryteller ? game?.dayPreview : undefined, executedToday: game?.executedToday, voteThreshold: game?.voting?.threshold,
    dawn: game?.dawn ? { day: game.dawn.day, deathIds: game.dawn.deaths.map(seatId) } : undefined,
    lifecycle: game?.lifecycle,
    resolving: game?.busy === true,
    rolesDealt: !!game,
    canRandomize: local?.canRandomize,
    ...(isStoryteller && configuration ? {
      ...(!game ? { canReserveMarionette: configuration.canReserveMarionette, reservedMinion: configuration.reservedMinion } : {}),
      distribution: configuration.distribution,
      setupIssues: configuration.setupIssues?.map(issue => ({ ...issue, ...(issue.role ? { role: uiRole(issue.role) } : {}) })),
      presetCandidates: configuration.presetCandidates?.map(item => ({ ...item, roles: item.roles.map(uiRole) })),
    } : {}),
    interactionRules: game?.interactionRules,
    viewer, phase, dayStage: game?.dayStage ?? (voting ? 'vote' : game?.executionResolved ? 'complete' : 'chat'), round, scriptId: setup?.script?.id ?? '', script: setup?.script ? { ...setup.script, roles: setup.script.roles.map(uiRole) } : null, roles: latest?.roles ?? [],
    seats, selfSeatId, times: setup?.times ?? { night: 45, chat: 300, nomination: 30, debate: 60, vote: 5 },
    deadline: game?.manualProgression ? undefined : voting?.deadline ?? game?.phaseDeadline, paused: !!game?.pendingDeclaration, startedAt: latest?.room.createdAt ?? now(),
    checklist: Object.entries(setup?.readiness ?? {}).map(([key, done]) => ({ text: ({ scriptSelected: '已选择剧本', seatCountInRange: '座位数符合剧本范围', allSeatsOccupied: '玩家已全部入座', allSeatsPreset: '角色已全部预设', assignmentValid: '角色配置与设置选项有效', canStart: '准备完成，可以分发' } as Record<string,string>)[key] ?? key, done })),
    setupChoices: configuration?.rolePresets.flatMap(preset => preset.requirements.map(requirement => ({ ...requirement, seat: preset.seat, candidates: requirement.candidates.map(uiRole), value: requirement.value ? uiRole(requirement.value) : undefined }))) ?? [],
    outsiderAdjustments: !game && isStoryteller ? configuration?.rolePresets.flatMap(preset => preset.outsiderAdjustmentOptions ? [{
      seat: preset.seat, options: preset.outsiderAdjustmentOptions, value: preset.outsiderAdjustment,
    }] : []) : undefined,
    ...(viewer === 'player' && game?.self?.role ? (() => {
      const ownRoleId = game.self.role;
      const hermitRoles = ownRoleId === 'hermit' && setup?.script?.roles
        ? setup.script.roles
          .filter(id => id !== 'hermit' && id !== 'drunk' && latest?.roles.find(role => role.id === id)?.team === 'outsider')
          .map(uiRole)
        : [];
      return { myRole: knownSeatRole(game.self, journal.entries, uiRole, hermitRoles) };
    })() : {}),
    myAction: viewer === 'player' ? pendingActions.find(action => action.actorId === selfSeatId) ?? history.findLast(action => action.actorId === selfSeatId && action.round === round) : undefined,
    actionHistory: viewer === 'player' ? history : undefined,
    nightInformation: information, journal: journal.entries, journalStatus: { loading: journal.loading ?? false, error: journal.error, hasEarlier: journal.hasEarlier, loadingEarlier: journal.loadingEarlier }, nomination,
    ...(viewer === 'player' && game?.butlerVote ? { butlerVote: { master: game.butlerVote.master === null ? null : seatId(game.butlerVote.master), unlocked: game.butlerVote.unlocked } } : {}),
    voteResults: game?.nominations.flatMap<VoteResult>(item =>
      typeof item.votes === 'number'
        ? [{ actorId: seatId(item.nominator), targetId: seatId(item.nominee), votes: item.votes, result: item.result, ...(item.tallyConcealed ? { tallyConcealed: true as const } : {}) }]
        : [],
    ) ?? [],
    nominated: game?.nominations.map(item => seatId(item.nominee)) ?? [], nominators: game?.nominations.map(item => seatId(item.nominator)) ?? [],
    candidateId: game?.pendingExecution === null || game?.pendingExecution === undefined ? null : seatId(game.pendingExecution),
    winner: game?.verdict?.winner,
    winnerReasonKey: game?.verdict?.reason,
    playerVerdicts: game?.verdict?.playerVerdicts,
    winnerReason: game?.verdict ? verdictReasonText(game.verdict.reason, game.verdict.winner) : undefined,
    roomMembers, memberLimit: latest?.room.memberLimit, hasKey: latest?.room.hasKey,
    personas: latest?.personas ?? [],
    storytellerKind: latest?.room.storyteller.kind,
    roomTitle: latest?.room.title ?? room.title,
    isRoomHost: latest?.room.hostId === room.profile.id,
    canStartGame: latest?.setup.readiness.canStart,
    eventNotice: game?.phase === 'day' ? (() => { const dawn = journal.entries.findLast(entry => entry.event.type === 'phase.changed' && entry.event.stage === 'dawn'); return dawn ? renderJournalEntry(dawn, name) : undefined; })() : undefined,
    storytellerControl: game?.storytellerControl,
    network: { connection: connectionState, busy, commandFailure, ...(networkError ? { error: networkError } : {}), enabledRoleIds: latest?.roles.filter(role => role.enabled).map(role => uiRole(role.id)) ?? [] },
  };
  const storytellerPhraseTools = isStoryteller && game ? deriveStorytellerPhraseTools(nativeActions, journal.entries, secretSeats, round, table.number) : undefined;
  return isStoryteller ? { ...snapshot, viewer: 'storyteller', secretSeats, queue,
    ...(game?.madnessTasks ? { madnessTasks: game.madnessTasks } : {}),
    ...(game?.immediateMadness ? { immediateMadness: { ...game.immediateMadness, role: uiRole(game.immediateMadness.role) } } : {}),
    ...(storytellerPhraseTools?.length ? { storytellerPhraseTools } : {}) } : snapshot;
}
