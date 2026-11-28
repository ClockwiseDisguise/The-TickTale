// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { DecisionsPanel } from '../../src/features/game/panels/DecisionsPanel';
import type { BeginSelection } from '../../src/features/game/selection/types';
import type { NightAction } from '../../src/features/game/model';
import { hostSnapshot, pairAction, playerSnapshot, room, targetAction } from '../fixtures/snapshots';

afterEach(cleanup);

it('does not describe a submitted numeric information answer as an empty role choice', () => {
  const action = { ...targetAction('Empath'), decision: { ...targetAction().decision!, type: 'freeform' as const,
    kind: 'storyteller' as const, reference: { truth: { type: 'evilNeighborCount', count: 1 } } } };
  const send = vi.fn(() => true);
  render(<ActionCard action={action} snapshot={hostSnapshot()} host begin={() => {}} send={send} now={0} />);
  fireEvent.click(screen.getByRole('button', { name: '1' }));
  fireEvent.click(screen.getByRole('button', { name: '发送信息' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({type:'answer',actionId:action.id,answer:{type:'evilNeighborCount',count:1}});
  expect(screen.queryByText('已选择不指定角色。')).toBeNull();
});

it('lets an optional empty choice submit from the action panel when no candidates remain', () => {
  const base = targetAction();
  const action: NightAction = { ...base, eligiblePlayers: [], targets: [], decision: {
    ...base.decision!, type: 'choosePlayer', kind: 'storyteller', min: 0, max: 1, candidates: [],
  } };
  const send = vi.fn(() => true);
  render(<ActionCard action={action} snapshot={hostSnapshot()} host begin={() => {}} send={send} now={0} />);
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: '确认选择' });
  expect(send).not.toHaveBeenCalled();
  expect(submit.disabled).toBe(false);
  fireEvent.click(submit);
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'submitAction', actionId: action.id, ids: [] });
});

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
  expect(screen.getByRole('button', { name: label, description: kind === 'players' ? /2号 玩家2/ : /图书管理员.*小恶魔/ })).toBe(trigger);
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '确认选择' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'submitAction', actionId: action.id, ...(kind === 'players' ? { ids: picks } : { roleIds: picks }) });
});

it('shows both Fortune Teller slots before any player is chosen', () => {
  render(<ActionCard action={targetAction()} snapshot={playerSnapshot()} host={false} begin={() => {}} send={() => true} now={0} />);
  expect(screen.getByRole('button', { name: '选择 2 名玩家' }).querySelectorAll('.game-seat--empty')).toHaveLength(2);
});

it('replaces a revoked confirmed draft with the new sole candidate and waits for right-side submission', () => {
  const action = { ...targetAction('Poisoner'), targets: ['s1'], targetCount: 1, decision: { ...targetAction().decision!, min: 1, max: 1 } };
  const send = vi.fn(() => true);
  const props = { snapshot: playerSnapshot(), host: false, begin: vi.fn(), send, now: 0 };
  const view = render(<ActionCard {...props} action={action} />);
  view.rerender(<ActionCard {...props} action={{ ...action, eligiblePlayers: ['s2'] }} />);
  expect(screen.getByRole('button', { name: '选择一名玩家' }).textContent).toContain('2号 玩家2');
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '提交选择' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'submitAction', actionId: action.id, ids: ['s2'], roleIds: [] });
});

it('shows the required pair and drafts the only compatible role without sending information', () => {
  const send = vi.fn(() => true);
  render(<ActionCard action={pairAction()} snapshot={hostSnapshot()} host begin={() => {}} send={send} now={0} />);
  expect(screen.getByRole('button', { name: '选择 2 名玩家' }).querySelectorAll('.game-seat--empty')).toHaveLength(2);
  expect(screen.getByRole('button', { name: '选择角色' }).textContent).toContain('图书管理员');
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'selectInformation', actionId: 'pair-1', key: 'role', id: 'Librarian' });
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
  expect(confirmAction).toBeUndefined();
  fireEvent.click(screen.getByRole('button', { name: '裁定死亡' }));
  confirmAction!();
  expect(send).toHaveBeenCalledWith({ type: 'storytellerKill', id: 's3' });
});
