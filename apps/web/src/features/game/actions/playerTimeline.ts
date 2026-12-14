import type { NightAction } from '../model';
import type { NightInformation } from '../night/types';
import { organGrinderChoice } from './roleCopy';

export type PlayerTimelineItem = {
  id: string;
  phaseKey: `N${number}` | `D${number}`;
  action?: NightAction;
  information?: NightInformation;
  idle?: true;
  sourceIds?: readonly string[];
};

/** These messages answer the actor's own preceding player choice. Notifications do not. */
const choiceResults: Readonly<Record<string, NightInformation['messageType']>> = {
  Fortuneteller: 'demonAmongTwo',
  Chambermaid: 'wokeCount',
  Ravenkeeper: 'playerRole',
  Dreamer: 'dreamerRoles',
  Seamstress: 'sameAlignment',
};
const targetThenRole = new Set(['Gambler', 'Cerenovus', 'Pithag', 'Summoner']);

/** Compose authorized records for display; retain raw card IDs for commands and audit. */
export function composePlayerTimeline(input: readonly PlayerTimelineItem[]): PlayerTimelineItem[] {
  const items = input.filter(item => !(item.action?.information ?? item.information)?.initialIdentity);
  const merged = new Map<string, PlayerTimelineItem>();
  const consumed = new Set<string>();
  for (const item of items) {
    const action = item.action;
    // The self target encodes an answer. Keep the original card and its targets, but show the intended choice.
    if (action?.roleId === 'Organgrinder' && action.stage === 'complete' && !action.grantedByOther && !action.information
      && action.content?.type === 'selection' && (action.cardStage === 'accepted' || action.cardStage === 'completed')) {
      const text = action.targets.length ? organGrinderChoice.on : organGrinderChoice.off;
      merged.set(item.id, { ...item, action: { ...action, content: { type: 'statement', text } } });
      continue;
    }
    if (!action?.actionId || !targetThenRole.has(action.roleId) || action.information || action.grantedByOther || action.status === 'skipped'
      || (action.roleId === 'Summoner' && (item.phaseKey !== 'N3' || (action.choiceTotal ?? action.decision?.choiceTotal) === 1))
      || !(action.decision?.type === 'chooseRole' || action.stage === 'complete' && action.roleTargets.length > 0)) continue;
    const selections = items.filter(previous => previous.phaseKey === item.phaseKey && previous.action
      && previous.action.actionId === action.actionId && previous.action.actorId === action.actorId
      && previous.action.roleId === action.roleId && previous.action.stage === 'complete'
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
        && previous.action.roleId === info.sourceRoleId && choiceResults[previous.action.roleId] === info.messageType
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
