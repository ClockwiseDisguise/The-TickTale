import type { NightAction, Seat, SecretSeat, StorytellerSnapshot } from '../model';
import { historicalCardSnapshot } from '../table-extras/history';
import { composeJinxSteps } from './jinxTimeline';
import { choiceResults, sameInvocation, sameTargets, targetThenRole } from './interactionSteps';
import type { DeckGroup } from './useActionDeck';
import { nightActionName } from '../night/actionNames';
import { playerName } from '../text/playerName';
import { roomRoleById } from '../../../shared/roles/roomCatalog';
import { isPerceivedOwner, resolveOwnerRoleId } from './abilityOwnership';

export type StorytellerTimelineItem = {
  /** The first visible step stays mounted while the current command changes. */
  id: string;
  action: NightAction;
  sourceIds: readonly string[];
};
type Interaction = StorytellerTimelineItem & {
  choice?: 'choosePlayer' | 'chooseRole';
  informationQuestion?: true;
  confirmed?: true;
  delivered?: true;
};
const informationQuestions = new Set(['information', 'informationPlan', 'pairInformation', 'dreamerInformation',
  'savantInformation', 'artistInformation', 'subjectiveInformation', 'fishermanAdvice', 'roleListInformation']);
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const questionKind = (action: NightAction) => action.decision?.kind ?? action.decisionKind;
const questionType = (action: NightAction) => action.decision?.type ?? action.decisionType;
const roleKey = (id: string) => id.replaceAll('-', '').toLowerCase();

function messageTypes(action: NightAction): string[] {
  const decision = action.decision;
  const reference = record(action.cardReference);
  return [...new Set([
    action.information?.messageType,
    action.content?.type === 'information' ? action.content.message.type : undefined,
    record(decision?.information?.value).type,
    ...(decision?.informationPlan?.plan.options.map(option => option.message.type) ?? []),
    ...(decision?.subjectiveInformation?.messages?.map(message => message.type) ?? []),
    record(reference.truth ?? reference.reference ?? reference.message).type,
    questionType(action) === 'dreamerInformation' ? 'dreamerRoles' : undefined,
  ].filter((value): value is string => typeof value === 'string'))];
}

function matchesChoice(choice: NightAction, answer: NightAction, expected: string,
  seats: readonly Pick<Seat, 'id' | 'number'>[], uniqueChoice: boolean): boolean {
  if (!choice.targets.length || !messageTypes(answer).includes(expected)) return false;
  const seatId = (number: number) => seats.find(seat => seat.number === number)?.id ?? String(number);
  const reference = record(answer.cardReference);
  const messages: unknown[] = [answer.content?.type === 'information' ? answer.content.message : undefined,
    answer.decision?.information?.value, ...(answer.decision?.informationPlan?.plan.options.map(option => option.message) ?? []),
    reference.truth ?? reference.reference ?? reference.message];
  const subjects = messages.flatMap(message => {
    const value = record(message);
    if (value.type !== expected) return [];
    const players = Array.isArray(value.players) ? value.players : value.player ? [value.player] : [];
    const ids = players.flatMap(player => typeof record(player).seat === 'number' ? [seatId(record(player).seat as number)] : []);
    return ids.length ? [ids] : [];
  });
  if (answer.information?.playerIds.length) subjects.push(answer.information.playerIds);
  if (answer.decision?.information?.targets.length) subjects.push(answer.decision.information.targets.map(seatId));
  if (answer.decision?.dreamerInformation) subjects.push([seatId(answer.decision.dreamerInformation.targetSeat)]);
  // The count-only Chambermaid message has no subject. Multiple choices in the
  // same causal action are ambiguous, so retain their individual audit steps.
  return subjects.length ? subjects.every(targets => sameTargets(choice.targets, targets)) : expected === 'wokeCount' && uniqueChoice;
}

/** Stable comparison of actual messages; object property order is not semantic. */
export function messageKey(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(messageKey).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${messageKey(item)}`).join(',')}}`;
  return JSON.stringify(value) ?? '';
}

function matchesReceipt(previous: NightAction, receipt: NightAction): boolean {
  const type = receipt.information?.messageType;
  if (!type || !messageTypes(previous).includes(type)) return false;
  if (previous.content?.type === 'information' && receipt.content?.type === 'information') {
    return messageKey(previous.content.message) === messageKey(receipt.content.message);
  }
  // Missing actual payloads in historical data cannot establish which message was sent.
  return false;
}

function referenceTargets(action: NightAction, seats: readonly Pick<Seat, 'id' | 'number'>[]): string[] | undefined {
  const reference = record(action.decision?.reference ?? action.cardReference);
  // A self target can encode the subject of a yes/no question even for “no”.
  if (reference.action === 'selfDrunk' && reference.drunk === false) return [];
  const values = Array.isArray(reference.targets) ? reference.targets : typeof reference.target === 'number' ? [reference.target]
    : reference.action === 'host' && typeof reference.targetSeat === 'number' ? [reference.targetSeat] : undefined;
  return values?.every(value => typeof value === 'number')
    ? values.map(value => seats.find(seat => seat.number === value)?.id ?? String(value)) : undefined;
}

function join(previous: Interaction, next: NightAction): void {
  const action = previous.action;
  const information = next.information?.messageType === 'wokeCount' && action.targets.length
    ? { ...next.information, playerIds: [...action.targets] } : next.information;
  previous.sourceIds = [...previous.sourceIds, next.id];
  previous.action = { ...next,
    mergedStepIndices: [...(action.mergedStepIndices ?? []), action.stepIndex!],
    targets: action.targets.length ? action.targets : next.targets,
    roleTargets: action.roleTargets.length ? action.roleTargets : next.roleTargets,
    cardReference: next.cardReference ?? action.cardReference,
    ...(information ? { information } : {}),
    effects: next.decision || questionType(next) === 'confirmation' ? next.effects : [...new Set([...(action.effects ?? []), ...(next.effects ?? [])])],
  };
}

/** Compose authorized display records only. The raw queue and current command IDs remain intact. */
export function composeStorytellerTimeline(actions: readonly NightAction[], seats: readonly Pick<Seat, 'id' | 'number'>[] = []): StorytellerTimelineItem[] {
  const items = new Map(actions.map(action => [action.id, { id: action.displayId ?? action.id, action, sourceIds: [action.id] } as Interaction]));
  const consumed = new Set<string>();
  const lineages = new Map<string, NightAction[]>();
  for (const action of actions) {
    if (!action.actionId || !action.phaseKey || action.stepIndex === undefined || !action.roleId || !action.actorId) continue;
    const key = JSON.stringify([action.phaseKey, action.actionId, action.groupId, action.roleId, action.actorId]);
    const lineage = lineages.get(key) ?? [];
    lineage.push(action); lineages.set(key, lineage);
  }
  for (const lineage of lineages.values()) {
    lineage.sort((a, b) => a.stepIndex! - b.stepIndex!);
    const duplicatedSteps = new Set(lineage.filter((action, index) => index > 0 && action.stepIndex === lineage[index - 1]!.stepIndex).map(action => action.stepIndex));
    const uniqueChoice = lineage.filter(action => questionKind(action) === 'choose' && questionType(action) === 'choosePlayer').length === 1;
    let current: Interaction | undefined;
    for (const action of lineage) {
      if (duplicatedSteps.has(action.stepIndex)) { current = undefined; continue; }
      // A paired answer emits two selection records but opens only one
      // decision. Its role record has no question of its own.
      const pairedRole = !questionKind(action) && !questionType(action) && action.stage === 'complete'
        && action.content?.type === 'selection' && action.roleTargets.length === 1 && !action.targets.length
        && (targetThenRole.has(action.roleId) || action.choiceOperation === 'assign') && current?.choice === 'choosePlayer'
        && current.action.stepIndex! + 1 === action.stepIndex;
      const kind = pairedRole ? 'choose' : questionKind(action);
      const type = pairedRole ? 'chooseRole' : questionType(action);
      if (current?.action.choiceOperation === 'assign' && current.action.stage === 'complete') {
        const previous = current.action;
        const assigned = previous.assignmentRoles ?? [];
        const ref = record(action.decision?.reference ?? action.cardReference);
        const seatsInOrder = referenceTargets(action, seats);
        const assigning = type === 'chooseRole' && action.choiceOperation === 'assign'
          && action.choiceIndex === assigned.length + 1 && action.choiceTotal === previous.targets.length;
        const confirming = type === 'confirmation' && Array.isArray(ref.roles) && ref.roles.length === assigned.length
          && ref.roles.every((id, index) => typeof id === 'string' && roleKey(id) === roleKey(assigned[index]!))
          && seatsInOrder?.length === previous.targets.length && seatsInOrder.every((id, index) => id === previous.targets[index]);
        if (assigning || confirming) {
          join(current, action);
          current.action = { ...current.action, roleTargets: action.roleTargets,
            assignmentRoles: [...assigned, ...action.roleTargets] };
          consumed.add(action.id);
          if (confirming) current = undefined;
          continue;
        }
      }
      // Keep the player's proposal separate. Only the actual host selection
      // can be joined to the subsequent review of that same target.
      const hostTarget = kind === 'storyteller' && type === 'choosePlayer'
        && (action.roleId === 'Pithag' || action.roleId === 'Summoner');
      if ((kind === 'choose' || hostTarget || kind === 'storyteller' && action.actorId === '0') && (type === 'choosePlayer' || type === 'chooseRole')) {
        if (type === 'chooseRole' && targetThenRole.has(action.roleId) && current?.choice === 'choosePlayer'
          && questionKind(current.action) === kind && current.action.stage === 'complete'
          && !current.confirmed && !current.informationQuestion && current.action.targets.length) {
          join(current, action); current.choice = 'chooseRole'; consumed.add(action.id);
        } else {
          current = items.get(action.id)!; current.choice = type;
        }
      } else if (kind === 'storyteller' && type && informationQuestions.has(type)) {
        const expected = choiceResults[action.roleId];
        if (current?.choice === 'choosePlayer' && !current.informationQuestion && !current.confirmed && current.action.stage === 'complete'
          && expected && matchesChoice(current.action, action, expected, seats, uniqueChoice)) {
          join(current, action); consumed.add(action.id);
        } else current = items.get(action.id)!;
        current.informationQuestion = true;
      } else if (kind === 'storyteller' && type === 'confirmation') {
        const targets = referenceTargets(action, seats);
        const reference = record(action.decision?.reference ?? action.cardReference);
        const role = reference.role ?? reference.chosenRole ?? reference.guessedRole;
        const roleMatches = current?.action.roleTargets.length === 1 && typeof role === 'string'
          && roleKey(current.action.roleTargets[0]!) === roleKey(role);
        const emptyChoice = current && !current.action.targets.length && !current.action.roleTargets.length;
        const subjectMatches = reference.outcome === 'passed' ? emptyChoice
          : current?.choice === 'chooseRole' && !current.action.targets.length
          ? roleMatches : targets && current && sameTargets(current.action.targets, targets)
            && (!current.action.roleTargets.length || roleMatches);
        if (current?.choice && current.action.stage === 'complete' && !current.confirmed && !current.informationQuestion
          && subjectMatches) {
          join(current, { ...action, targets: action.targets.length ? action.targets : targets ?? [] });
          current.confirmed = true; consumed.add(action.id);
        } else current = undefined;
      } else if (action.cardStage === 'delivered' && action.information?.channel === 'ability') {
        const expected = choiceResults[action.roleId];
        const choiceReceipt = current?.choice === 'choosePlayer' && !current.informationQuestion && !!expected
          && matchesChoice(current.action, action, expected, seats, uniqueChoice);
        if (current && !current.delivered && current.action.stage === 'complete'
          && (!action.cardRecipientId || action.cardRecipientId === (current.action.cardRecipientId ?? current.action.actorId))
          && (current.informationQuestion ? matchesReceipt(current.action, action) : choiceReceipt)) {
          join(current, action); current.delivered = true; consumed.add(action.id);
        } else current = undefined;
      } else if (kind !== 'storyteller' || type !== 'informationPlanFilter') {
        // Required rulings, passive results and notifications remain independent cards.
        current = undefined;
      }
    }
  }
  const visible = actions.flatMap(action => consumed.has(action.id) ? [] : [items.get(action.id)!]);
  return composeJinxSteps(composeActionOutcomes(groupParallelChoices(groupDeliveries(visible)), seats));
}

/** Only combine completed answers from the same parallel window. Never use a
 * shared label to infer parallelism or read drafts from an open decision. */
function groupParallelChoices(items: StorytellerTimelineItem[]) {
  const windows = new Map<string, StorytellerTimelineItem[]>();
  for (const item of items) {
    const a = item.action;
    if (!a.parallelChoiceId || !a.phaseKey) continue;
    const key = JSON.stringify([a.phaseKey, a.groupId, a.parallelChoiceId]);
    const window = windows.get(key) ?? [];
    window.push(item);
    windows.set(key, window);
  }
  const grouped = new Set<StorytellerTimelineItem>();
  for (const window of windows.values()) {
    const first = window[0]!;
    if (window.length < 2 || new Set(window.map(item => item.action.actorId)).size !== window.length
      || !window.every(({ action: a }) => a.actorId && a.stage === 'complete' && !a.decision
        && a.cardStage !== 'failed' && !a.effects?.length && !a.information && a.choiceContext === first.action.choiceContext
        && (a.status === 'skipped' && a.cardStage === 'skipped' && a.content?.type === 'status' && a.content.key === 'history.skipped'
          || a.status === 'done' && (a.content?.type === 'statement' || a.content?.type === 'selection' && a.targets.length && !a.roleTargets.length)))) continue;
    first.sourceIds = window.flatMap(item => item.sourceIds);
    first.action = { ...first.action, parallelChoices: window.map(({ action: a }) => ({
      actorId: a.actorId, text: a.status === 'skipped' ? '未作答' : a.content?.type === 'statement' ? a.content.text : undefined, targets: a.targets,
    })) };
    for (const item of window.slice(1)) grouped.add(item);
  }
  return items.filter(item => !grouped.has(item));
}

/** A private notification may omit its source role. Use its actual action and
 * ordered delivery steps, never the displayed role, to identify a single send. */
function groupDeliveries(items: StorytellerTimelineItem[]) {
  const result: StorytellerTimelineItem[] = [];
  for (const item of items) {
    const a = item.action;
    const previous = result.at(-1);
    const first = previous?.action;
    if (previous && first && first.cardStage === 'delivered' && a.cardStage === 'delivered'
      && first.cardRecipientId && a.cardRecipientId && first.information && a.information
      && first.information.messageType === a.information.messageType && first.information.channel === a.information.channel
      && first.phaseKey && first.phaseKey === a.phaseKey && first.groupId === a.groupId
      && first.actionId && first.actionId === a.actionId && first.stepIndex !== undefined
      && first.stepIndex + previous.sourceIds.length === a.stepIndex && item.sourceIds.length === 1
      && (previous.sourceIds.length === 1 || first.parallelDeliveries)
      && !first.decision && !a.decision && !first.effects?.length && !a.effects?.length) {
      const rows = first.parallelDeliveries ?? [{ recipientId: first.cardRecipientId, information: first.information }];
      if (!rows.some(row => row.recipientId === a.cardRecipientId)) {
        previous.sourceIds = [...previous.sourceIds, ...item.sourceIds];
        previous.action = { ...first, parallelDeliveries: [...rows, { recipientId: a.cardRecipientId, information: a.information }] };
        continue;
      }
    }
    result.push(item);
  }
  return result;
}

/** State transitions belong to their initiating step. Keep the original command,
 * targets and recipients intact, even when the person affected is someone else. */
function composeActionOutcomes(items: StorytellerTimelineItem[], seats: readonly Pick<Seat, 'id' | 'number'>[]) {
  const anchors = new Map<string, StorytellerTimelineItem>();
  const batches = new Map<string, StorytellerTimelineItem>();
  const result: StorytellerTimelineItem[] = [];
  for (const item of items) {
    const a = item.action;
    const key = a.phaseKey && a.actionId && JSON.stringify([a.phaseKey, a.groupId, a.actionId]);
    const anchor = key ? anchors.get(key) : undefined;
    const outcome = record(a.cardActualResult);
    const status = a.content?.type === 'status' && !a.decision && a.stage === 'complete';
    const death = status && outcome.type === 'death.resolved';
    const source = death && typeof outcome.sourceSeat === 'number'
      ? seats.find(seat => seat.number === outcome.sourceSeat)?.id ?? String(outcome.sourceSeat) : undefined;
    const parent = source && key ? anchors.get(JSON.stringify([key, source])) ?? anchor : anchor;
    // A passive reaction to the selected target explains the original decision.
    // Keep the separate identity receipt when the target actually changes team.
    if (status && !a.decisionType && a.groupId && outcome.abilityKey === 'chosen' && outcome.outcome === 'effective'
      && typeof outcome.targetSeat === 'number' && a.relatedEvents?.some(value => {
        const effect = record(value);
        return effect.type === 'effect.changed' && effect.targetSeat === outcome.targetSeat && effect.kind === 'drunk' && effect.state === 'active';
      })) {
      const chooser = seats.find(seat => seat.number === outcome.targetSeat)?.id ?? String(outcome.targetSeat);
      const choice = result.findLast(({ action }) => action.groupId === a.groupId && action.phaseKey === a.phaseKey
        && action.actorId === chooser && action.targets.includes(a.actorId));
      if (choice) {
        const actor = seats.find(seat => seat.id === a.actorId);
        const target = actor ? `${actor.number}号` : `${a.actorId}号`;
        const cause = `今晚首次选中${target}（${roomRoleById(a.roleId)?.name ?? '目标'}），选择者醉酒，本次行动无效。`;
        choice.action = { ...choice.action, effects: choice.action.effects?.filter(text => text !== '该玩家醉酒，这次行动不会生效。') };
        appendOutcome(choice, item, undefined, [cause]);
        continue;
      }
    }
    if (a.stage === 'complete' && !a.decision && a.status === 'done') {
      if (record(a.cardReference).action === 'accept-nomination') continue;
      if (status && !a.decisionType && a.actionId && a.relatedEvents?.some(e => record(e).type === 'identity.changed')
        && items.some(({ action: other }) => other.actionId === a.actionId && other.phaseKey === a.phaseKey
          && other.information?.messageType === 'identity' && other.cardRecipientId && a.targets.includes(other.cardRecipientId))) continue;
      if (status && !a.decisionType && (a.relatedEvents?.some(e => record(e).rule === 'abilityConsumed')
        || !a.roleId && death && Array.isArray(outcome.tags) && outcome.tags.includes('execution'))) continue;
    }
    if (status && !a.decisionType && a.cardStage !== 'failed' && (outcome.abilityKey === 'setup'
      || a.cardStage === 'skipped' || (!a.roleId && !death && !a.effects?.length))) continue;
    // Only an empty send editor is redundant once its payload is delivered.
    if (!a.decision && a.stage === 'complete' && a.status === 'done' && a.decisionKind === 'storyteller'
      && !a.targets.length && !a.roleTargets.length && !a.information && !a.effects?.length
      && (a.decisionType === 'textInput' || a.decisionType === 'bluffs')
      && items.some(({ action: next }) => sameInvocation(a, next) && next.phaseKey === a.phaseKey
        && next.cardStage === 'delivered' && next.stepIndex === (a.stepIndex ?? -2) + 1 && (
          a.decisionType === 'textInput' && ['secretWord', 'secretPhrase'].includes(next.information?.messageType ?? '')
          || a.decisionType === 'bluffs' && next.information?.messageType === 'demonBluffs'
        ))) continue;
    if (parent && !a.parallelChoiceId && parent.action.decisionType !== 'chooseOption' && a.decisionType === 'chooseOption' && a.choiceContext && a.content?.type === 'statement'
      && !a.decision && a.status === 'done' && a.actorId && parent.action.targets.includes(a.actorId)) {
      const seat = seats.find(s => s.id === a.actorId)?.number ?? a.actorId;
      appendOutcome(parent, item, seat + '号' + a.content.text);
      continue;
    }
    if (parent && death && typeof outcome.seat === 'number') {
      const who = outcome.seat + '号';
      if (outcome.outcome === 'prevented') {
        appendOutcome(parent, item, undefined, a.effects?.length ? a.effects : [who + '受到保护。']);
      } else {
        appendOutcome(parent, item, who + (outcome.outcome === 'killed' ? '死亡' : '生死状态未改变'));
      }
      continue;
    }
    // A direct ruling can have multiple death receipts without a preceding choice card.
    if (key && death && !a.decisionType && a.status === 'done' && outcome.outcome === 'killed' && typeof outcome.seat === 'number') {
      const batch = JSON.stringify([key, a.roleId, a.actorId, source]);
      const target = seats.find(seat => seat.number === outcome.seat)?.id ?? String(outcome.seat);
      const first = batches.get(batch);
      if (first) {
        appendOutcome(first, item);
        first.action.targets = [...new Set([...first.action.targets, target])];
        continue;
      }
      item.action = { ...a, targets: [target] };
      batches.set(batch, item);
    }
    // Non-interactive bookkeeping stays in the journal. Never discard an open decision.
    if (status && !death && a.cardStage !== 'failed' && (a.relatedEvents?.length || a.cardStage === 'skipped')
      && !a.decisionType && !a.information && !a.cardActualResult) continue;
    if (key && !status && !a.information && !a.parallelChoiceId && a.stage === 'complete' && a.status !== 'skipped'
      && (a.decisionKind || a.content?.type === 'selection')) {
      anchors.set(key, item);
      if (a.actorId) anchors.set(JSON.stringify([key, a.actorId]), item);
    }
    result.push(item);
  }
  return result;
}

/** Normal results go to the settlement footer. Only deviations belong in the effects panel. */
function appendOutcome(parent: StorytellerTimelineItem, child: StorytellerTimelineItem, result?: string, effects = child.action.effects) {
  parent.sourceIds = [...parent.sourceIds, ...child.sourceIds];
  parent.action = { ...parent.action,
    ...(result ? { outcomes: [...(parent.action.outcomes ?? []), result] } : {}),
    ...(effects?.length ? { effects: [...new Set([...(parent.action.effects ?? []), ...effects])] } : {}),
  };
}

/** Both the tabs and the overview count planned actions, not their raw receipts. */
export function storytellerTimelineGroups(timeline: readonly StorytellerTimelineItem[], seats: readonly Seat[],
  secretSeats?: readonly SecretSeat[], snapshot?: StorytellerSnapshot): DeckGroup<StorytellerTimelineItem>[] {
  const groups: DeckGroup<StorytellerTimelineItem>[] = [];
  for (const card of timeline) {
    const item = card.action;
    const id = item.groupId ?? item.actionId ?? item.id;
    let group = groups.find(group => group.id === id);
    if (!group) {
      const at = snapshot && historicalCardSnapshot(snapshot, item.eventId);
      const actor = (at?.seats ?? seats).find(seat => seat.id === item.actorId);
      const actorTitle = item.actorId === '0' ? '说书人' : actor ? playerName(actor.number, actor.name) : undefined;
      const ownerRoleId = item.queueRoleId ? undefined : resolveOwnerRoleId(item, at && 'secretSeats' in at ? at.secretSeats : secretSeats);
      const ownerRole = ownerRoleId ? roomRoleById(ownerRoleId) : undefined;
      const abilityRole = ownerRole && !isPerceivedOwner(ownerRoleId) ? roomRoleById(item.roleId) : undefined;
      const label = item.queueLabel ?? (ownerRole && abilityRole ? `${ownerRole.name}·${abilityRole.name}` : ownerRole?.name)
        ?? (!roomRoleById(item.roleId) && item.choiceContext ? item.choiceContext : nightActionName(item));
      const roleId = item.queueRoleId ?? ownerRole?.id ?? item.roleId;
      group = { id, label, roleId,
        title: `${label}${actorTitle ? ` · ${actorTitle}` : ''}`, cards: [] };
      groups.push(group);
    }
    group.cards.push(card);
  }
  return groups;
}
