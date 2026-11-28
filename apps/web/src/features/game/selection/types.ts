import type { RoomSnapshot } from '../model';

export interface Selection {
  trigger?: HTMLElement;
  decisionId?: string;
  roleField?: 'role' | 'perceivedRole';
  presetSeat?: number;
  finishOnPick?: boolean;
  kind: 'players' | 'roles';
  eligible: string[];
  count: number;
  min?: number;
  initialSelected?: string[];
  allowedGroups?: string[][];
  currentCandidates?(snapshot: RoomSnapshot): string[];
  currentSelection?(): { selected: string[]; disabled: boolean; eligible?: string[] };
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

export function selectionReady(selection: Pick<Selection, 'selected' | 'eligible' | 'count' | 'min' | 'allowedGroups'>) {
  const { selected, eligible, count, min = count, allowedGroups } = selection;
  return selected.length >= min && selected.length <= count && new Set(selected).size === selected.length && selected.every(id => eligible.includes(id))
    && (!allowedGroups || allowedGroups.some(group => selected.every(id => group.includes(id))));
}
