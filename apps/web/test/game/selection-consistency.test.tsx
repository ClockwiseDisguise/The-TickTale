// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { DecisionsPanel } from '../../src/features/game/panels/DecisionsPanel';
import type { BeginSelection } from '../../src/features/game/selection/types';
import type { NightAction } from '../../src/features/game/model';
import { hostSnapshot, pairAction, playerSnapshot, room, targetAction } from '../fixtures/snapshots';

afterEach(cleanup);

it.each([
  { type: 'choosePlayer' as const, kind: 'players', label: '选择 1 名玩家', picks: ['s2'], emptyCount: 1 },
  { type: 'chooseRole' as const, kind: 'roles', label: '选择 2 个角色', picks: ['Librarian', 'Imp'], emptyCount: 2 },
  { type: 'bluffs' as const, kind: 'roles', label: '选择 2 个角色', picks: ['Librarian', 'Imp'], emptyCount: 2 },
])('uses circular empty seats and left-panel selection for generic $type', ({ type, kind, label, picks, emptyCount }) => {
  let request: Parameters<BeginSelection>[0] | undefined;
  const send = vi.fn(() => true);
  const action: NightAction = { ...targetAction(), eligiblePlayers: ['s2', 's3'], eligibleRoles: ['Librarian', 'Imp'], decision: {
    ...targetAction().decision!, type, kind: 'storyteller', min: emptyCount, max: emptyCount,
  } };
  render(<ActionCard action={action} snapshot={hostSnapshot()} host begin={value => { request = value; }} send={send} now={0} />);
  const trigger = screen.getByRole('button', { name: label });
  expect(trigger.querySelectorAll('.game-seat--empty')).toHaveLength(emptyCount);
  expect(screen.queryByRole('button', { name: /s2号/ })).toBeNull();
  fireEvent.click(trigger);
  expect(request).toMatchObject({ kind, count: emptyCount, eligible: kind === 'players' ? ['s2', 's3'] : ['Librarian', 'Imp'] });
  act(() => request!.complete(picks));
  expect(trigger.querySelectorAll('.game-seat--empty')).toHaveLength(0);
  expect(screen.getByRole('button', { name: label, description: kind === 'players' ? /2号 · 玩家2/ : /图书管理员.*小恶魔/ })).toBe(trigger);
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '确认选择' }));
  expect(send).toHaveBeenCalledWith({ type: 'submitAction', actionId: action.id, ...(kind === 'players' ? { ids: picks } : { roleIds: picks }) });
});

it('shows both Fortune Teller slots before any player is chosen', () => {
  render(<ActionCard action={targetAction()} snapshot={playerSnapshot()} host={false} begin={() => {}} send={() => true} now={0} />);
  expect(screen.getByRole('group', { name: '选择 2 名玩家' }).querySelectorAll('.game-seat--empty')).toHaveLength(2);
});

it('gives the pair-information player and role slots the same empty-seat appearance', () => {
  render(<ActionCard action={pairAction()} snapshot={hostSnapshot()} host begin={() => {}} send={() => true} now={0} />);
  for (const label of ['选择第一名玩家', '选择第二名玩家', '选择角色']) {
    expect(screen.getByRole('button', { name: label }).querySelector('.game-seat--empty')).toBeTruthy();
  }
});

it('routes storyteller death adjudication through living-seat selection before confirmation', () => {
  const snapshot = hostSnapshot(); snapshot.seats[1]!.alive = false;
  let request: Parameters<BeginSelection>[0] | undefined;
  let confirmAction: (() => void) | undefined;
  const send = vi.fn(() => true);
  render(<DecisionsPanel room={room} snapshot={snapshot} send={send} begin={value => { request = value; }} now={0} confirm={(_title, _body, action) => { confirmAction = action; }} />);
  fireEvent.click(screen.getByText('说书人裁定死亡'));
  const trigger = screen.getByRole('button', { name: '选择裁定死亡的玩家' });
  expect(trigger.querySelector('.game-seat--empty')).toBeTruthy();
  fireEvent.click(trigger);
  expect(request).toMatchObject({ kind: 'players', count: 1, eligible: ['s1', 's3', 's4', 's5', 's6', 's7'] });
  act(() => request!.complete(['s3']));
  expect(send).not.toHaveBeenCalled();
  confirmAction!();
  expect(send).toHaveBeenCalledWith({ type: 'storytellerKill', id: 's3' });
});
