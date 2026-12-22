// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GameRoom } from '../../src/features/game/GameRoom';
import { MobileSelectionDock } from '../../src/features/game/mobile/MobileSelectionDock';
import { mockDialogMethods } from '../fixtures/dialog';
import { mockResizeObserver } from '../fixtures/browser';
import { playerSnapshot, room, snapshotStore, targetAction } from '../fixtures/snapshots';

beforeEach(() => {
  mockDialogMethods();
  mockResizeObserver();
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => { cleanup(); sessionStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function open(roleId: string, count: number, candidates: number[], requiredSeats?: number[]) {
  const base = targetAction(roleId);
  const myAction = { ...base, targetCount: count, eligiblePlayers: candidates.map(n => 's' + n),
    decision: { ...base.decision!, roleId: roleId.toLowerCase(), min: count, max: count, candidates, requiredSeats,
      prompt: '请选择玩家，或放弃今晚行动。' } };
  const store = snapshotStore(playerSnapshot({ round: 2, myRole: { roleId, faction: 'evil' }, myAction }));
  render(<GameRoom room={{ ...room, viewer: 'player' }} adapterFactory={() => store.adapter}
    onLeave={() => {}} onProfile={() => {}} active={false} />);
  return store;
}

function pick(seat: number) {
  fireEvent.click(screen.getByRole('button', { name: new RegExp('^' + seat + '号，') }));
}

it('shows the mandatory seat, blocks a full wrong trio and submits Al-Hadikhia choices in click order', () => {
  const store = open('Alhadikhia', 3, [1, 2, 3, 4, 5], [4]);
  expect(document.body.textContent).toContain('必须选中4号');
  expect(document.body.textContent).not.toMatch(/放弃今晚行动|炼金术士|间谍|寡妇/);
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: '确认选择' });
  expect(submit.disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '选择 3 名玩家' }));
  pick(2); pick(3); pick(5);
  expect(document.body.textContent).toContain('请先取消一人');
  expect(submit.disabled).toBe(true);
  fireEvent.click(submit);
  expect(store.commands).toEqual([]);
  pick(3); pick(4);
  expect(submit.disabled).toBe(false);
  fireEvent.click(submit);
  expect(store.commands).toEqual([{ type: 'submitAction', actionId: 'target-1', ids: ['s2', 's5', 's4'] }]);
});

it('shows a mandatory single target without asking the player to guess why', () => {
  const store = open('Imp', 1, [4], [4]);
  expect(document.body.textContent).toContain('这次必须选择4号');
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: '确认选择' });
  expect(submit.disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '选择一名玩家' }));
  pick(4);
  fireEvent.click(submit);
  expect(store.commands).toEqual([expect.objectContaining({ ids: ['s4'] })]);
});

it('does not infer a restriction from the candidate count on a later attack', () => {
  const store = open('Shabaloth', 1, [2, 3, 5]);
  expect(document.body.textContent).not.toContain('必须选择4号');
  fireEvent.click(screen.getByRole('button', { name: '选择一名玩家' }));
  pick(3);
  fireEvent.click(screen.getByRole('button', { name: '确认选择' }));
  expect(store.commands).toEqual([expect.objectContaining({ ids: ['s3'] })]);
});

it('blocks mobile completion until every required player is in the selection', () => {
  const dock = (selected: string[]) => <MobileSelectionDock names={[]} onCancel={() => {}} onReturn={() => {}}
    selection={{ kind: 'players', selected, eligible: ['1','2','3','4'], requiredIds: ['2','4'], count: 3, title: '', complete() {} }} />;
  const view = render(dock(['1','2','3']));
  const done = screen.getByRole<HTMLButtonElement>('button', { name: '完成返回' });
  expect(done.disabled).toBe(true);
  expect(document.body.textContent).toContain('请换入必选玩家');
  view.rerender(dock(['1','4','2']));
  expect(done.disabled).toBe(false);
});
