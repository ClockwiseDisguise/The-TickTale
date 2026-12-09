// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { hostSnapshot, playerSnapshot, targetAction } from '../fixtures/snapshots';

afterEach(cleanup);

function reviewAction() {
  const base = targetAction('Poisoner');
  return { ...base, ownerRoleId: 'Alchemist', stage: 'decision' as const, targets: ['s2'],
    decision: { ...base.decision!, kind: 'storyteller' as const, ownerSeat: undefined, type: 'confirmation' as const,
      reference: { action: 'reviewChoice', targets: [2] } } };
}

it.each([['让炼金术士重新选择', false], ['确认行动', true]])('offers %s after the Alchemist selects', (label, confirmed) => {
  const begin = vi.fn();
  const send = vi.fn(() => true);
  const action = reviewAction();
  render(<ActionCard action={action} snapshot={hostSnapshot()} begin={begin} send={send} host now={0} />);
  expect(screen.getByRole('region', { name: '行动目标' }).textContent).toContain('玩家2');
  expect(screen.getByRole('button', { name: '让炼金术士重新选择' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '确认行动' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /选择一名玩家/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: label }));
  expect(begin).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'answer', actionId: action.id, answer: { confirmed } });
});

it('starts the repeated player instruction with the requested sentence', () => {
  const base = targetAction('Poisoner');
  const action = { ...base, ownerRoleId: 'Alchemist', targetCount: 1,
    decision: { ...base.decision!, min: 1, max: 1, reselect: true as const, prompt: '请重新进行选择。投毒者：请选择一名玩家' } };
  const snapshot = playerSnapshot({ myRole: { roleId: 'Alchemist', abilityRoleId: 'Poisoner', faction: 'good' } });
  const view = render(<ActionCard action={action} snapshot={snapshot} begin={() => {}} send={() => true} host={false} now={0} />);
  expect(view.container.querySelector('.action-shell__prompt')?.textContent).toMatch(/^请重新进行选择。/);
});
