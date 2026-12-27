import type { NightAction } from '../model';
import type { NightInformation } from '../night/types';
import type { DeckGroup } from './useActionDeck';
import { choiceResults, sameInvocation, sameTargets, targetThenRole } from './interactionSteps';

export type PlayerTimelineItem = {
  id: string;
  phaseKey: `N${number}` | `D${number}`;
  action?: NightAction;
  information?: NightInformation;
  idle?: true;
  sourceIds?: readonly string[];
};

/** 玩家端与线下回看共用昼夜顺序、空阶段和未来阶段的规则。 */
export function playerPhaseGroups<T extends PlayerTimelineItem>(cards: T[], current: PlayerTimelineItem['phaseKey'],
  idle: (key: PlayerTimelineItem['phaseKey']) => T): DeckGroup<T>[] {
  const round = Number(current.slice(1));
  const currentIndex = (round - 1) * 2 + (current.startsWith('D') ? 1 : 0);
  return Array.from({ length: Math.max(3, round) * 2 }, (_, index) => {
    const number = Math.floor(index / 2) + 1;
    const id: PlayerTimelineItem['phaseKey'] = `${index % 2 ? 'D' : 'N'}${number}`;
    const label = `第${number}${index % 2 ? '天' : '夜'}`;
    const phaseCards = cards.filter(item => item.phaseKey === id);
    if (!phaseCards.length && index <= currentIndex) phaseCards.push(idle(id));
    return { id, label, title: label, disabled: index > currentIndex, cards: phaseCards };
  });
}

/** Compose authorized records for display; retain raw card IDs for commands and audit. */
export function composePlayerTimeline(input: readonly PlayerTimelineItem[]): PlayerTimelineItem[] {
  const items = input.filter(item => !(item.action?.information ?? item.information)?.initialIdentity);
  const merged = new Map<string, PlayerTimelineItem>();
  const consumed = new Set<string>();
  for (const item of items) {
    const action = item.action;
    if (action?.choiceOperation === 'assign' && action.actionId && !action.grantedByOther && action.targets.length) {
      const roles = items.filter(next => next.phaseKey === item.phaseKey && next.action && sameInvocation(next.action, action)
        && next.action.choiceOperation === 'assign' && next.action.choiceIndex
        && !next.action.grantedByOther && next.action.status !== 'skipped')
        .sort((a, b) => a.action!.choiceIndex! - b.action!.choiceIndex!);
      if (roles.length && roles.every((step, i) => step.action!.choiceIndex === i + 1 && step.action!.choiceTotal === action.targets.length)) {
        const latest = roles.at(-1)!.action!;
        merged.set(item.id, { ...item, sourceIds: [item.id, ...roles.map(r => r.id)], action: {
          ...latest, targets: action.targets, assignmentRoles: roles.flatMap(r => r.action!.roleTargets),
        } });
        roles.forEach(r => consumed.add(r.id));
      }
      continue;
    }
    // The self target encodes an answer. Keep the original card and its targets, but show the intended choice.
    if (action?.roleId === 'Organgrinder' && action.stage === 'complete' && !action.grantedByOther && !action.information
      && action.content?.type === 'selection' && (action.cardStage === 'accepted' || action.cardStage === 'completed')) {
      const text = action.targets.length ? '是' : '否';
      merged.set(item.id, { ...item, action: { ...action, content: { type: 'statement', text } } });
      continue;
    }
    if (!action?.actionId || !targetThenRole.has(action.roleId) || action.information || action.grantedByOther || action.status === 'skipped'
      || (action.roleId === 'Summoner' && (item.phaseKey !== 'N3' || (action.choiceTotal ?? action.decision?.choiceTotal) === 1))
      || !(action.decision?.type === 'chooseRole' || action.stage === 'complete' && action.roleTargets.length > 0)) continue;
    const selections = items.filter(previous => previous.phaseKey === item.phaseKey && previous.action
      && sameInvocation(previous.action, action) && previous.action.stage === 'complete'
      && !previous.action.grantedByOther && previous.action.status !== 'skipped'
      && previous.action.targets.length > 0 && !previous.action.roleTargets.length && !previous.action.information);
    if (selections.length !== 1 || merged.has(selections[0]!.id)) continue;
    const previous = selections[0]!;
    merged.set(previous.id, { ...previous, sourceIds: [previous.id, item.id],
      action: { ...action, targets: [...previous.action!.targets] } });
    consumed.add(item.id);
  }
  for (const item of items) {
    const info = item.action?.information ?? item.information;
    const actionId = item.action?.actionId ?? info?.actionId;
    const selections = info?.channel === 'ability' && actionId
      ? items.filter(previous => previous.phaseKey === item.phaseKey && previous.action?.actionId === actionId
        && (!item.action || previous.action.groupId === item.action.groupId)
        && previous.action.roleId === info.sourceRoleId && choiceResults[previous.action.roleId] === info.messageType
        && (info.playerIds.length ? sameTargets(previous.action.targets, info.playerIds) : info.messageType === 'wokeCount')
        && previous.action.stage === 'complete' && previous.action.targets.length > 0
        && previous.action.status !== 'skipped' && !previous.action.information)
      : [];
    // Snapshot and paginated journal arrays may arrive in either order. Require one
    // unambiguous selection and attach only one receipt; extra messages stay separate.
    if (!info || selections.length !== 1 || merged.has(selections[0]!.id)) continue;
    const previous = selections[0]!;
    const selection = previous.action!;
    // Chambermaid's canonical receipt only contains the count; retain the visible chosen players.
    const information = info.messageType === 'wokeCount' ? { ...info, playerIds: [...selection.targets] } : info;
    merged.set(previous.id, {
      ...previous,
      sourceIds: [...(previous.sourceIds ?? [previous.id]), item.id],
      action: { ...selection, ...item.action, targets: selection.targets, roleTargets: selection.roleTargets,
        information, stage: 'complete', status: 'done', cardStage: 'delivered', canAnswer: false },
    });
    consumed.add(item.id);
  }
  return items.flatMap(item => consumed.has(item.id) ? [] : [merged.get(item.id) ?? item]);
}
