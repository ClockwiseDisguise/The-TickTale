import { describe, expect, it } from 'vitest';
import { playerSnapshot, targetAction, pairAction } from '../fixtures/snapshots';
import { resolveActionSelection, resolveSelectionEligible, sameList, sameSelectionBounds } from '../../src/features/game/selection/resolve';
import type { Selection } from '../../src/features/game/selection/types';

function selection(patch: Partial<Selection> = {}): Selection {
  return { kind: 'players', eligible: [], selected: [], count: 1, title: '选择', complete() {}, ...patch };
}

describe('resolveActionSelection', () => {
  it('filters a plain player selection down to the eligible players', () => {
    const action = { ...targetAction(), decision: undefined, eligiblePlayers: ['s1', 's2'] };
    const current = selection({ eligible: ['s1', 's2', 's3'], selected: ['s1', 's3'], count: 1, min: 0, allowedCounts: [1] });
    const resolved = resolveActionSelection(playerSnapshot(), action, current);
    expect(resolved).toEqual({ min: 0, count: 1, allowedCounts: [1], eligible: ['s1', 's2'], selected: ['s1'], allowedGroups: undefined });
    expect(sameSelectionBounds(current, resolved)).toBe(false);
    expect(sameSelectionBounds({ ...current, ...resolved }, resolved)).toBe(true);
  });

  it('adopts decision bounds for pure choices and clamps the selected ids', () => {
    const action = targetAction();
    const current = selection({ eligible: ['s1', 's2', 's3'], selected: ['s1', 's2', 's3'], count: 3, min: 0 });
    const resolved = resolveActionSelection(playerSnapshot(), action, current);
    expect(resolved).toMatchObject({ min: 2, count: 2, eligible: ['s1', 's2', 's3'], selected: ['s1', 's2'] });
  });

  it('keeps information-choice pairs as allowed groups', () => {
    const current = selection({ eligible: ['s2', 's4'], selected: ['s2'], count: 2, allowedGroups: [['s2', 's4']] });
    const resolved = resolveActionSelection(playerSnapshot(), pairAction(), current);
    expect(resolved.allowedGroups).toEqual([['s2', 's4']]);
    expect(resolved.eligible).toEqual(['s2', 's4']);
    expect(resolved.selected).toEqual(['s2']);
  });

  it('maps grimoire roles to role icons for the chosen role field', () => {
    const base = targetAction();
    const action = {
      ...base,
      decision: {
        ...base.decision!, type: 'grimoire' as const,
        grimoire: { type: 'grimoire' as const, editable: false, players: [], roles: ['washerwoman'], perceivedRoles: ['drunk'] },
      },
    };
    const current = selection({ kind: 'roles', roleField: 'perceivedRole', eligible: ['Drunk'], selected: ['Drunk'] });
    const resolved = resolveActionSelection(playerSnapshot(), action, current);
    expect(resolved.eligible).toEqual(['Drunk']);
    expect(resolved.selected).toEqual(['Drunk']);
  });
});

describe('resolveSelectionEligible', () => {
  it('prefers the current preset candidates for a preset seat', () => {
    const snapshot = playerSnapshot({ presetCandidates: [{ seat: 1, roles: ['Washerwoman', 'Librarian'] }] });
    expect(resolveSelectionEligible(snapshot, selection({ kind: 'roles', presetSeat: 1 }))).toEqual(['Washerwoman', 'Librarian']);
    expect(resolveSelectionEligible(snapshot, selection({ kind: 'roles', presetSeat: 2 }))).toEqual([]);
  });

  it('falls back from the live selection to the snapshot candidates', () => {
    const snapshot = playerSnapshot();
    expect(resolveSelectionEligible(snapshot, selection({ currentSelection: () => ({ selected: [], disabled: false, eligible: ['live'] }), currentCandidates: () => ['snapshot'] })))
      .toEqual(['live']);
    expect(resolveSelectionEligible(snapshot, selection({ currentCandidates: state => [state.gameId ?? 'none'] }))).toEqual(['none']);
    expect(resolveSelectionEligible(snapshot, selection())).toBeUndefined();
  });

  it('compares lists by value', () => {
    expect(sameList(['a', 'b'], ['a', 'b'])).toBe(true);
    expect(sameList(['a', 'b'], ['a', 'c'])).toBe(false);
    expect(sameList(undefined, undefined)).toBe(true);
    expect(sameList(undefined, [])).toBe(false);
    expect(sameList([1], [1, 2])).toBe(false);
  });
});
