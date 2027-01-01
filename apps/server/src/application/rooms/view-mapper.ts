import { chatViewSchema, type ChatEntryDto, type ChatViewDto, decisionSchema, gameSchema, journalPageSchema, type DecisionDto, type GameDto, type JournalPageDto } from '@ticktale/protocol';
import type { ChatEntry, ChatPage, GameJournalPage, GameSessionSnapshot } from '@ticktale/room';
import type { PublicClaim } from '@ticktale/core';

function mapPublicClaim(claim: PublicClaim) {
  return 'guesses' in claim
    ? { ...claim, guesses: claim.guesses.map(({ target, ...guess }) => ({ ...guess, target: target.seat })) }
    : claim;
}

export function mapJournalPage(page: GameJournalPage): JournalPageDto {
  return journalPageSchema.parse(page);
}

export function mapChatEntry(entry: ChatEntry): ChatEntryDto {
  return {
    ...(entry.game ? { game: { ...entry.game } } : {}),
    ...(entry.group ? { group: entry.group } : {}),
    seq: entry.seq,
    at: entry.at,
    sender: { accountId: entry.sender.accountId, displayName: entry.sender.displayName },
    ...(entry.recipient
      ? { recipient: { accountId: entry.recipient.accountId, displayName: entry.recipient.displayName } }
      : {}),
    body: entry.body,
  };
}

export function mapChatPage(
  page: ChatPage,
  request: { readonly channel: 'public' | 'evil' } | { readonly channel: 'direct'; readonly peerAccountId: string },
): ChatViewDto {
  const common = { entries: page.entries.map(mapChatEntry), head: page.head, hasMore: page.hasMore };
  return chatViewSchema.parse(request.channel === 'direct'
    ? { channel: 'direct', peerAccountId: request.peerAccountId, ...common }
    : { channel: request.channel, ...common });
}

/**
 * Deliberately map the already projected domain view, never the engine state.
 * Snapshots include journal head and epoch; entries are fetched through `session.journal`.
 */
export function mapGameSnapshot(snapshot: GameSessionSnapshot): GameDto | null {
  const view = snapshot.view;
  if (!view) return gameSchema.parse({
    ...(snapshot.interactionRules ? {interactionRules:snapshot.interactionRules} : {}),
    manualProgression: snapshot.manualProgression,
    declarationPresentation: snapshot.declarationPresentation ? { ...snapshot.declarationPresentation,
      claim: mapPublicClaim(snapshot.declarationPresentation.claim) } : undefined,
    declarationReviewDetails: snapshot.declarationReviewDetails,
    id: snapshot.gameId, lifecycle: snapshot.lifecycle, busy: snapshot.busy, operation: snapshot.operation,
    storytellerControl: snapshot.storytellerControl, phase: 'night', dayNumber: 0,
    actionCards: snapshot.actionCards, phaseCompletions: snapshot.phaseCompletions, confirmRoutineActions: snapshot.confirmRoutineActions,
    groupChoices: snapshot.groupChoices, actions: snapshot.actions, players: [], journalHead: snapshot.journalHead, journalEpoch: snapshot.journalEpoch, decisions: snapshot.decisions.map(({ decision, canAnswer, deadline, delegated }) => mapDecision(decision, canAnswer, deadline, delegated)),
    voting: null, nominations: [], pendingExecution: null, executionResolved: false, verdict: null,
  });
  return gameSchema.parse({
    ...(snapshot.interactionRules ? {interactionRules:snapshot.interactionRules} : {}),
    ...(snapshot.evilChat ? { evilChat: snapshot.evilChat } : {}),
    ...(view.kind === 'storyteller' && snapshot.immediateMadness ? { immediateMadness: snapshot.immediateMadness } : {}),
    ...(view.kind === 'storyteller' && snapshot.madnessTasks ? { madnessTasks: snapshot.madnessTasks } : {}),
    ...(view.kind === 'storyteller' && snapshot.nightObservers?.length ? { nightObservers: snapshot.nightObservers } : {}),
    manualProgression: snapshot.manualProgression,
    ...(snapshot.grimoire ? { grimoire: snapshot.grimoire } : {}),
    ...(snapshot.grimoireCompleted ? { grimoireCompleted: true } : {}),
    ...(snapshot.storytellerControl ? { storytellerControl: snapshot.storytellerControl } : {}),
    id: view.gameId, lifecycle: snapshot.lifecycle, busy: snapshot.busy,
    ...(snapshot.operation ? { operation: snapshot.operation } : {}),
    phase: view.phase, dayNumber: view.dayNumber,
    dayStage: snapshot.dayStage,
    pendingDeclaration: snapshot.pendingDeclaration, declarationResult: snapshot.declarationResult,
    declarationPresentation: snapshot.declarationPresentation ? { ...snapshot.declarationPresentation,
      claim: mapPublicClaim(snapshot.declarationPresentation.claim) } : undefined,
    declarationReviewDetails: snapshot.declarationReviewDetails,
    ...(snapshot.pendingDeclarationReview ? { pendingDeclarationReview: { ...snapshot.pendingDeclarationReview,
      claim: mapPublicClaim(snapshot.pendingDeclarationReview.claim) } } : {}),
    ...(snapshot.declarationReviewResult ? { declarationReviewResult: snapshot.declarationReviewResult } : {}),
    executedToday: snapshot.executedToday, dayPreview: snapshot.dayPreview,
    ...(snapshot.dawn ? { dawn: { day: snapshot.dawn.day, deaths: [...snapshot.dawn.deaths] } } : {}),
    ...(snapshot.pendingNomination ? { pendingNomination: snapshot.pendingNomination } : {}),
    ...(view.kind === 'storyteller' && snapshot.nominationCandidates && { nominationCandidates: snapshot.nominationCandidates }),
    ...(snapshot.phaseDeadline ? { phaseDeadline: snapshot.phaseDeadline } : {}),
    players: view.players.map(player => {
      const revealed = snapshot.revealedIdentities?.find(identity => identity.seat === player.seat);
      if (view.kind === 'storyteller' && 'role' in player && 'status' in player && 'votes' in player) {
        return { seat: player.seat, alive: player.alive, role: player.role, alignment: player.alignment,
          drunk: player.status.drunk, poisoned: player.status.poisoned, deadVoteAvailable: player.votes === 'unlimited' || player.votes > 0 };
      }
      return { seat: player.seat, alive: player.alive,
        ...('deadVoteAvailable' in player ? {deadVoteAvailable: player.deadVoteAvailable} : {}),
        ...(revealed ? { role: revealed.role, alignment: revealed.alignment } : {}),
        ...(view.kind === 'player' && view.self.seat === player.seat && !player.alive && snapshot.deadVoteAvailable !== undefined
          ? { deadVoteAvailable: snapshot.deadVoteAvailable } : {}),
      };
    }),
    ...(view.kind === 'player' ? { self: { dayPolicy: snapshot.dayPolicy, nominationCandidates: snapshot.nominationCandidates, dayAbilities:snapshot.dayAbilities?.map(ability=>({...ability})), usedDeclarationsToday: snapshot.usedDeclarationsToday ? [...snapshot.usedDeclarationsToday] : undefined, completedDeclarationIntents: snapshot.completedDeclarationIntents ? [...snapshot.completedDeclarationIntents] : undefined, remaining: snapshot.knownAbilityRemaining, seat: view.self.seat, role: view.self.identity?.role ?? null, alignment: view.self.identity?.alignment ?? null } } : {}),
    ...(view.kind === 'player' && snapshot.voting
      && view.players.find(player => player.seat === view.self.seat)?.alive && snapshot.butlerVote
      ? { butlerVote: snapshot.butlerVote } : {}),
    groupChoices: snapshot.groupChoices, actions: snapshot.actions,
    actionCards: snapshot.actionCards, phaseCompletions: snapshot.phaseCompletions, confirmRoutineActions: snapshot.confirmRoutineActions,
    journalHead: snapshot.journalHead, journalEpoch: snapshot.journalEpoch,
    decisions: snapshot.decisions.map(({ decision, canAnswer, deadline, delegated }) => mapDecision(decision, canAnswer, deadline, delegated)),
    voting: snapshot.voting, nominations: view.dayState.nominations, tallyConcealed: view.dayState.tallyConcealed, pendingExecution: view.dayState.pendingExecution,
    executionResolved: snapshot.executionResolved, verdict: view.verdict,
    ...(snapshot.error ? { error: view.kind === 'storyteller' && snapshot.error === '本次行动未完成，请检查当前状态。'
      ? snapshot.error : '操作无法完成，请检查当前阶段或刷新后重试' } : {}),
  });
}

function record(value: unknown): Record<string, unknown> { return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
function array(value: unknown): unknown[] { return Array.isArray(value) ? value : []; }
function seats(value: unknown): number[] { return array(value).map(item => record(item).seat).filter((seat): seat is number => typeof seat === 'number'); }
function roles(value: unknown): string[] { return array(value).map(item => typeof item === 'string' ? item : record(item).id).filter((id): id is string => typeof id === 'string'); }

function mapDecision(decision: { readonly id: string; readonly kind: string; readonly ownerSeat?: number; readonly question: unknown }, canAnswer: boolean, deadline?: number, delegated?: boolean): DecisionDto {
  const source = record(decision.question);
  const storyteller = decision.kind === 'storyteller';
  const pair = storyteller && record(source.form).type === 'playerRole' ? record(source.form) : undefined;
  const question: Record<string, unknown> = pair
    ? { ...source, type: 'choosePlayer', candidates: pair.candidates, pairedRoles: pair.roles } : source;
  const registration = record(question.registrationQuery);
  const form = storyteller ? record(question.form) : {};
  const count = record(question.count);
  const type = form.type === 'abilitySet' ? 'abilitySet'
    : form.type === 'roleListInformation' ? 'roleListInformation' : form.type === 'informationPlanFilter' ? 'informationPlanFilter' : form.type === 'informationPlan' ? 'informationPlan' : form.type === 'subjectiveInformation' ? 'subjectiveInformation' : form.type === 'fishermanAdvice' ? 'fishermanAdvice' : form.type === 'booleanRuling' ? 'booleanRuling' : form.type === 'dreamerInformation' ? 'dreamerInformation' : form.type === 'savantInformation' ? 'savantInformation' : form.type === 'artistInformation' ? 'artistInformation' : form.type === 'madness' ? 'madness' : form.type === 'grimoire' ? 'grimoire' : form.type === 'information' ? 'information' : form.type === 'confirmation' ? 'confirmation' : storyteller && question.type === 'registerPlayer' ? 'registerPlayer' : form.type === 'recognition' ? 'recognition' : form.type === 'pairInformation' ? 'pairInformation' : form.type === 'bluffs' ? 'bluffs'
    : storyteller && question.type === 'freeform' && question.textInput ? 'textInput'
    : question.type === 'chooseOption' || question.type === 'choosePlayer' || question.type === 'chooseRole' || question.type === 'chooseAlignment' ? question.type : 'freeform';
  const min = type === 'bluffs' ? Number(form.count ?? 3) : type === 'choosePlayer' ? Number(count.min ?? 1) : type === 'chooseRole' && question.optional === true ? 0 : 1;
  const max = type === 'bluffs' ? Number(form.count ?? 3) : type === 'choosePlayer' ? Number(count.max ?? 1) : 1;
  const assignments = decision.kind === 'choose' && type === 'choosePlayer' && Array.isArray(question.roleAssignments)
    ? question.roleAssignments.map(row => ({ seat: record(row).seat, roles: roles(record(row).roles) })) : undefined;
  const pairs = type === 'pairInformation' ? array(form.pairs).map(value => {
    const pair = record(value); return { first: pair.first, second: pair.second, roles: roles(pair.roles) };
  }) : [];
  return decisionSchema.parse({
    id: decision.id, kind: decision.kind, type, prompt: decision.kind === 'choose' || typeof question.prompt === 'string' ? question.prompt : '请作出选择', canAnswer,
    ...(deadline !== undefined ? { deadline, delegated } : {}),
    ...(decision.ownerSeat !== undefined ? { ownerSeat: decision.ownerSeat } : {}),
    ...(question.group ? { group: question.group } : {}),
    ...(type === 'chooseOption' ? { options: question.options } : {}),
    ...(typeof question.actorSeat === 'number' && question.actorSeat !== 0 ? { actorSeat: question.actorSeat } : {}),
    ...(typeof question.roleId === 'string' ? { roleId: question.roleId } : {}),
    ...(question.presentation ? { presentation: question.presentation } : {}),
    candidates: type === 'choosePlayer' ? seats(question.candidates) : type === 'pairInformation' ? [...new Set(pairs.flatMap(pair => [pair.first, pair.second]))] : [], min, max,
    ...(question.atLeastOneOf ? { atLeastOneOf: question.atLeastOneOf } : {}),
    ...(question.fixedRoles ? { fixedRoles: question.fixedRoles } : {}),
    ...(question.roleSets ? { roleSets: question.roleSets } : {}),
    ...(type === 'bluffs' && form.recipients ? { bluffRecipients: form.recipients } : {}),
    ...(type === 'choosePlayer' && count.allowedCounts !== undefined ? { allowedCounts: count.allowedCounts } : {}),
    ...(decision.kind === 'choose' && type === 'choosePlayer' && question.requiredSeats !== undefined ? { requiredSeats: question.requiredSeats } : {}),
    ...(decision.kind === 'choose' && question.grantedByOther === true ? { grantedByOther: true } : {}),
    ...(decision.kind === 'choose' && question.reselect === true ? { reselect: true } : {}),
    ...(decision.kind === 'choose' ? {
      ...(question.choiceOperation !== undefined ? { choiceOperation: question.choiceOperation } : {}),
      ...(question.choiceContext !== undefined ? { choiceContext: question.choiceContext } : {}),
      ...(question.choiceIndex !== undefined ? { choiceIndex: question.choiceIndex } : {}),
      ...(question.choiceTotal !== undefined ? { choiceTotal: question.choiceTotal } : {}),
    } : {}),
    ...(assignments ? { roleAssignments: assignments } : {}),
    roles: assignments ? [...new Set(assignments.flatMap(row => row.roles))]
      : type === 'bluffs' ? roles(form.roles) : type === 'chooseRole' ? roles(question.candidates)
      : type === 'choosePlayer' && (decision.kind === 'choose' || pair) ? roles(question.pairedRoles)
      : type === 'pairInformation' ? [...new Set(pairs.flatMap(pair => pair.roles))] : [],
    pairs,
    ...(type === 'information' ? { information: form } : {}),
    ...(type === 'subjectiveInformation' ? { subjectiveInformation: form } : {}),
    ...(type === 'fishermanAdvice' ? { fishermanAdvice: form } : {}),
    ...(type === 'roleListInformation' ? { roleListInformation: form } : {}),
    ...(type === 'abilitySet' ? { abilitySet: form } : {}),
    ...(type === 'informationPlan' ? { informationPlan: form } : {}),
    ...(type === 'informationPlanFilter' ? { informationPlanFilter: form } : {}),
    ...(type === 'dreamerInformation' ? { dreamerInformation: form } : {}),
    ...(type === 'savantInformation' ? { savantInformation: form } : {}),
    ...(type === 'artistInformation' ? { artistInformation: form } : {}),
    ...(type === 'madness' ? { madness: form } : {}),
    ...(type === 'booleanRuling' ? { booleanRuling: form } : {}),
    ...(type === 'textInput' ? { textInput: question.textInput } : {}),
    ...(type === 'grimoire' ? { grimoire: form } : {}),
    ...(type === 'registerPlayer' ? { registration: { player: record(question.player).seat, allowed: question.allowed,
      ...(storyteller && registration.abilityRole ? { abilityRole: registration.abilityRole } : {}),
      ...(storyteller && registration.comparedRole ? { comparedRole: registration.comparedRole } : {}) } } : {}),
    allowNone: type === 'chooseRole' ? question.optional === true : form.allowNone === true, ...(typeof form.noneType === 'string' ? { noneType: form.noneType } : {}),
    ...(storyteller && question.reference !== undefined ? { reference: question.reference } : {}),
    ...(type === 'recognition' ? { reference: { audience: form.audience, ...((question.reference as {groupRole?: string} | undefined)?.groupRole === 'legion' ? {groupRole:'legion'} : {}), ...(form.demon ? { demon: form.demon } : {}), ...(form.demons ? {demons:form.demons} : {}), ...(form.recipientSeats ? {recipientSeats:form.recipientSeats} : {}), ...(form.audience === 'demon' && form.marionetteSeats ? { marionetteSeats: form.marionetteSeats } : {}), minions: form.minions } } : {}),
  });
}
