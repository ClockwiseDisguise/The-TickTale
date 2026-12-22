import { canPick, type Selection } from './types';
import type { NightAction, RoomSnapshot } from '../model';

export type ResolvedSelection = Pick<Selection, 'min' | 'count' | 'allowedCounts' | 'eligible' | 'selected' | 'allowedGroups'>;

export function sameList<T>(left: readonly T[] | undefined, right: readonly T[] | undefined): boolean {
  if (left === right) return true;
  if (!left || !right || left.length !== right.length) return false;
  return left.every((item, index) => item === right[index]);
}

function sameGroups(left: readonly string[][] | undefined, right: readonly string[][] | undefined): boolean {
  if (left === right) return true;
  if (!left || !right || left.length !== right.length) return false;
  return left.every((group, index) => sameList(group, right[index]));
}

export function resolveActionSelection(snapshot: RoomSnapshot, action: NightAction, selection: Selection): ResolvedSelection {
  const live = selection.currentSelection?.();
  const groups = live ? live.allowedGroups : selection.allowedGroups ? action.informationChoice?.eligiblePairs ?? [] : undefined;
  const iconOf = (id: string) => snapshot.roles.find(role => role.id === id)?.icon ?? id;
  const allowed = live?.eligible ?? (selection.kind === 'players' ? groups?.flat() ?? action.eligiblePlayers
    : action.informationChoice ? action.informationChoice.eligibleRoles
    : action.decision?.grimoire ? (selection.roleField === 'perceivedRole' ? action.decision.grimoire.perceivedRoles : action.decision.grimoire.roles).map(iconOf)
    : action.eligibleRoles.length ? action.eligibleRoles
    : action.decision?.information?.shape === 'role' ? action.decision.information.roles.map(iconOf)
    : action.decision?.registration?.allowed.flatMap(option => option.role ? [iconOf(option.role)] : []) ?? []);
  const bounds = action.decision;
  // An assignment has several pairs, but each picker edits just one cell.
  const pureChoice = bounds !== undefined && !bounds.roleAssignments && !bounds.fixedRoles && !bounds.roleSets && !bounds.bluffRecipients
    && ['choosePlayer', 'chooseRole', 'bluffs'].includes(bounds.type);
  const count = pureChoice ? bounds.max : selection.count;
  const min = pureChoice ? bounds.min : selection.min;
  const allowedCounts = pureChoice ? bounds.allowedCounts : selection.allowedCounts;
  const eligible = groups || pureChoice || action.informationChoice ? [...new Set(allowed)] : selection.eligible.filter(id => allowed.includes(id));
  const selected: string[] = [];
  for (const id of selection.selected) {
    if (selected.length < count && canPick({ ...selection, eligible, allowedGroups: groups, selected }, id)) selected.push(id);
  }
  return { min, count, allowedCounts, eligible, selected, allowedGroups: groups };
}

export function sameSelectionBounds(selection: Selection, resolved: ResolvedSelection): boolean {
  return selection.min === resolved.min && selection.count === resolved.count
    && sameList(selection.allowedCounts, resolved.allowedCounts)
    && sameList(selection.eligible, resolved.eligible)
    && sameList(selection.selected, resolved.selected)
    && sameGroups(selection.allowedGroups, resolved.allowedGroups);
}

export function resolveSelectionEligible(snapshot: RoomSnapshot, selection: Selection): string[] | undefined {
  if (selection.presetSeat && snapshot.presetCandidates) {
    return snapshot.presetCandidates.find(item => item.seat === selection.presetSeat)?.roles ?? [];
  }
  return selection.currentSelection?.().eligible ?? selection.currentCandidates?.(snapshot);
}
