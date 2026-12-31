import type { RoomSnapshot } from '../model';
import type { Placement } from '../table-extras/table';
import { allowsPlayerCount } from '@ticktale/core';

export interface Selection {
  placement?: Placement;
  trigger?: HTMLElement;
  decisionId?: string;
  roleField?: 'role' | 'perceivedRole';
  presetSeat?: number;
  clearPreset?(): boolean;
  finishOnPick?: boolean;
  showAvatars?: boolean;
  kind: 'players' | 'roles';
  eligible: string[];
  truthfulId?: string;
  count: number;
  min?: number;
  allowedCounts?: readonly number[];
  requiredIds?: readonly string[];
  initialSelected?: string[];
  allowedGroups?: string[][];
  currentCandidates?(snapshot: RoomSnapshot): string[];
  currentSelection?(): { selected: string[]; disabled: boolean; eligible?: string[]; allowedGroups?: string[][] };
  selected: string[];
  title: string;
  cancel?(): void;
  complete(ids: string[]): void;
}

export type BeginSelection = (request: Omit<Selection, 'selected'>) => void;

export function canPick(selection: Selection, id: string) {
  if (!selection.eligible.includes(id)) return false;
  if (selection.selected.includes(id) || !selection.allowedGroups) return true;
  return selection.allowedGroups.some(group => group.includes(id) && selection.selected.every(pick => group.includes(pick)));
}

export function selectionReady(selection: Pick<Selection, 'selected' | 'eligible' | 'count' | 'min' | 'allowedCounts' | 'allowedGroups' | 'requiredIds'>) {
  const { selected, eligible, count, min = count, allowedCounts, allowedGroups } = selection;
  return allowsPlayerCount({ min, max: count, allowedCounts }, selected.length) && new Set(selected).size === selected.length && selected.every(id => eligible.includes(id))
    && (!selection.requiredIds || selection.requiredIds.every(id => selected.includes(id)))
    && (!allowedGroups || allowedGroups.some(group => selected.every(id => group.includes(id))));
}
