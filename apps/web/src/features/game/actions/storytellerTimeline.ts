import type { NightAction, Seat, SecretSeat } from '../model';
import type { NightInformation } from '../night/types';
import type { DeckGroup } from './useActionDeck';
import { nightActionName } from '../night/actionNames';
import { playerName } from '../text/playerName';
import { roleById } from '../../../shared/roles/catalog';
import { resolveOwnerRoleId } from './abilityOwnership';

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
const choiceResults: Readonly<Record<string, NightInformation['messageType']>> = {
  Fortuneteller: 'demonAmongTwo', Chambermaid: 'wokeCount', Ravenkeeper: 'playerRole',
  Dreamer: 'dreamerRoles', Seamstress: 'sameAlignment',
};
const targetThenRole = new Set(['Gambler', 'Cerenovus', 'Pithag']);
const informationQuestions = new Set(['information', 'informationPlan', 'pairInformation', 'dreamerInformation',
  'savantInformation', 'artistInformation', 'subjectiveInformation', 'fishermanAdvice', 'roleListInformation']);
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const questionKind = (action: NightAction) => action.decision?.kind ?? action.decisionKind;
const questionType = (action: NightAction) => action.decision?.type ?? action.decisionType;
const sameTargets = (before: readonly string[], after: readonly string[]) => before.length === after.length && before.every(id => after.includes(id));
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
function messageKey(value: unknown): string {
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
      const kind = questionKind(action);
      const type = questionType(action);
      if (kind === 'choose' && (type === 'choosePlayer' || type === 'chooseRole')) {
        if (type === 'chooseRole' && targetThenRole.has(action.roleId) && current?.choice === 'choosePlayer'
          && current.action.stage === 'complete' && !current.confirmed && !current.informationQuestion && current.action.targets.length) {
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
          && (current.informationQuestion ? matchesReceipt(current.action, action) : choiceReceipt)) {
          join(current, action); current.delivered = true; consumed.add(action.id);
        } else current = undefined;
      } else if (kind !== 'storyteller' || type !== 'informationPlanFilter') {
        // Required rulings, passive results and notifications remain independent cards.
        current = undefined;
      }
    }
  }
  return actions.flatMap(action => consumed.has(action.id) ? [] : [items.get(action.id)!]);
}

/** Both the tabs and the overview count planned actions, not their raw receipts. */
export function storytellerTimelineGroups(timeline: readonly StorytellerTimelineItem[], seats: readonly Seat[], secretSeats?: readonly SecretSeat[]): DeckGroup<StorytellerTimelineItem>[] {
  const groups: DeckGroup<StorytellerTimelineItem>[] = [];
  for (const card of timeline) {
    const item = card.action;
    const id = item.groupId ?? item.actionId ?? item.id;
    let group = groups.find(group => group.id === id);
    if (!group) {
      const actor = seats.find(seat => seat.id === item.actorId);
      const actorTitle = item.actorId === '0' ? '说书人' : actor ? playerName(actor.number, actor.name) : undefined;
      const ownerRoleId = item.queueRoleId ? undefined : resolveOwnerRoleId(item, secretSeats);
      const ownerRole = ownerRoleId ? roleById(ownerRoleId) : undefined;
      const abilityRole = ownerRole ? roleById(item.roleId) : undefined;
      const label = item.queueLabel ?? ownerRole?.name ?? nightActionName(item);
      const roleId = item.queueRoleId ?? ownerRole?.id ?? item.roleId;
      const titleSuffix = abilityRole ? `（使用${abilityRole.name}能力）` : '';
      group = { id, label, roleId,
        title: `${label}${titleSuffix}${actorTitle ? ` · ${actorTitle}` : ''}`, cards: [] };
      groups.push(group);
    }
    group.cards.push(card);
  }
  return groups;
}
