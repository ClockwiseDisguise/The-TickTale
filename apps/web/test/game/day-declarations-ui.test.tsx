// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { BeginSelection } from '../../src/features/game/selection/types';
import { DeclarationPanel } from '../../src/features/game/day/DeclarationPanel';
import { DecisionsPanel } from '../../src/features/game/panels/DecisionsPanel';
import { VotingPanel } from '../../src/features/game/day/VotingPanel';
import { voteSnapshot, playerSnapshot, hostSnapshot, targetAction, room } from '../fixtures/snapshots';
import { journalEntry } from '../fixtures/journal';
afterEach(() => { cleanup(); sessionStorage.clear(); });
it('offers the identical Slayer ceremony to a dead bluffing player and retains its retry identity', () => {
  const snapshot = playerSnapshot({ phase: 'day', dayStage: 'vote' }); snapshot.seats[0]!.alive = false;
  const send = vi.fn((_command: import('../../src/features/game/model').Command) => true);
  let request: Parameters<BeginSelection>[0] | undefined;
  const props = { snapshot, room, send, begin(value: Parameters<BeginSelection>[0]) { request = value; }, now: 0 };
  const view = render(<DeclarationPanel {...props} />);
  expect(screen.queryByRole('button', { name: '猎手声明目标' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '公开声明角色' }));
  expect(request).toMatchObject({ kind: 'roles', eligible: ['Slayer'], initialSelected: [] });
  act(() => request!.complete(['Slayer']));
  const target = screen.getByRole('button', { name: '猎手声明目标' });
  expect(target.querySelector('.game-seat--empty')).toBeTruthy();
  fireEvent.click(target);
  expect(request).toMatchObject({ kind: 'players', count: 1, eligible: snapshot.seats.map(seat => seat.id) });
  act(() => request!.complete([snapshot.seats[1]!.id]));
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '确认公开声明' }));
  const first = send.mock.calls[0]![0];
  expect(first).toMatchObject({ type: 'slayerClaim', id: snapshot.seats[1]!.id, intentId: expect.any(String) });
  view.unmount(); render(<DeclarationPanel {...props} />);
  fireEvent.click(screen.getByRole('button', { name: '重试同一声明' }));
  expect(send.mock.calls.at(-1)![0]).toEqual(first);
});
it('offers any dead player a Moonchild public choice of a living player on the first day after death', () => {
  const snapshot = playerSnapshot({ phase: 'day', dayStage: 'complete', journal: [journalEntry(1, { type: 'life.announced', seat: 1, alive: false }, { day: 1, phase: 'day' })] });
  snapshot.seats[0]!.alive = false;
  const send = vi.fn((_command: import('../../src/features/game/model').Command) => true);
  let request: Parameters<BeginSelection>[0] | undefined;
  const props = { snapshot, room, send, begin(value: Parameters<BeginSelection>[0]) { request = value; }, now: 0 };
  render(<DeclarationPanel {...props} />);
  fireEvent.click(screen.getByRole('button', { name: '公开声明角色' }));
  expect(request).toMatchObject({ kind: 'roles', eligible: ['Slayer', 'Moonchild'] });
  act(() => request!.complete(['Moonchild']));
  fireEvent.click(screen.getByRole('button', { name: '月之子选择目标' }));
  expect(request).toMatchObject({ kind: 'players', count: 1, eligible: snapshot.seats.slice(1).map(seat => seat.id) });
  act(() => request!.complete(['s2']));
  fireEvent.click(screen.getByRole('button', { name: '确认公开选择' }));
  expect(send).toHaveBeenCalledWith({ type: 'moonchildClaim', id: 's2', intentId: expect.any(String) });
});
it('hides the Moonchild choice while alive or after the first day following death', () => {
  let request: Parameters<BeginSelection>[0] | undefined;
  const begin = (value: Parameters<BeginSelection>[0]) => { request = value; };
  const living = playerSnapshot({ phase: 'day', dayStage: 'complete' });
  const view = render(<DeclarationPanel snapshot={living} room={room} send={vi.fn(() => true)} begin={begin} now={0} />);
  fireEvent.click(screen.getByRole('button', { name: '公开声明角色' }));
  expect(request).toMatchObject({ kind: 'roles', eligible: ['Slayer'] });

  const later = playerSnapshot({ phase: 'day', dayStage: 'complete', round: 2, journal: [journalEntry(1, { type: 'life.announced', seat: 1, alive: false }, { day: 1, phase: 'day' })] });
  later.seats[0]!.alive = false;
  view.rerender(<DeclarationPanel snapshot={later} room={room} send={vi.fn(() => true)} begin={begin} now={0} />);
  fireEvent.click(screen.getByRole('button', { name: '公开声明角色' }));
  expect(request).toMatchObject({ kind: 'roles', eligible: ['Slayer'] });
});
it('keeps the role picker usable after selecting a stage-blocked Slayer claim', () => {
  const snapshot = playerSnapshot({ phase: 'day', dayStage: 'complete' });
  let request!: Parameters<BeginSelection>[0];
  const send = vi.fn(() => true);
  render(<DeclarationPanel snapshot={snapshot} room={room} send={send} begin={value => { request = value; }} now={0} />);
  fireEvent.click(screen.getByRole('button', { name: '公开声明角色' }));
  act(() => request.complete(['Slayer']));
  expect((screen.getByRole('button', { name: '确认公开声明' }) as HTMLButtonElement).disabled).toBe(true);
  const picker = screen.getByRole('button', { name: '公开声明角色' }) as HTMLButtonElement;
  expect(picker.disabled).toBe(false);
  fireEvent.click(picker);
  act(() => request.complete([]));
  expect(screen.queryByRole('button', { name: '猎手声明目标' })).toBeNull();
  expect(send).not.toHaveBeenCalled();
});
it('keeps each declaration role on its own daily allowance', () => {
  const snapshot = playerSnapshot({ phase: 'day', dayStage: 'complete', usedDeclarationsToday: ['slayer'], journal: [journalEntry(1, { type: 'life.announced', seat: 1, alive: false }, { day: 1, phase: 'day' })] });
  snapshot.seats[0]!.alive = false;
  let request: Parameters<BeginSelection>[0] | undefined;
  render(<DeclarationPanel snapshot={snapshot} room={room} send={vi.fn(() => true)} begin={value => { request = value; }} now={0} />);
  fireEvent.click(screen.getByRole('button', { name: '公开声明角色' }));
  expect(request).toMatchObject({ kind: 'roles', eligible: ['Moonchild'] });
});
it('requires the selected Slayer target to still occupy a seat at submission', () => {
  const snapshot = playerSnapshot({ phase: 'day', dayStage: 'nominations' });
  let request!: Parameters<BeginSelection>[0]; const send = vi.fn(() => true);
  const props = { room, send, now: 0, begin: (value: typeof request) => { request = value; } };
  const view = render(<DeclarationPanel {...props} snapshot={snapshot} />);
  fireEvent.click(screen.getByRole('button', { name: '公开声明角色' }));
  act(() => request.complete(['Slayer']));
  fireEvent.click(screen.getByRole('button', { name: '猎手声明目标' }));
  act(() => request.complete(['s2']));
  view.rerender(<DeclarationPanel {...props} snapshot={{ ...snapshot, seats: snapshot.seats.map(seat => seat.id === 's2' ? { ...seat, playerId: undefined } : seat) }} />);
  const submit = screen.getByRole('button', { name: '确认公开声明' }) as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  fireEvent.click(submit);
  expect(send).not.toHaveBeenCalled();
});
it('clears role-dependent targets and restores them when cancelling a role edit', () => {
  const snapshot = playerSnapshot({ phase: 'day', dayStage: 'nominations' });
  let request!: Parameters<BeginSelection>[0];
  const send = vi.fn(() => true);
  render(<DeclarationPanel snapshot={snapshot} room={room} send={send} begin={value => { request = value; }} now={0} />);
  fireEvent.click(screen.getByRole('button', { name: '公开声明角色' }));
  act(() => request.complete(['Slayer']));
  fireEvent.click(screen.getByRole('button', { name: '猎手声明目标' }));
  act(() => request.complete(['s2']));
  fireEvent.click(screen.getByRole('button', { name: '公开声明角色' }));
  act(() => request.complete([]));
  expect(screen.queryByRole('button', { name: '猎手声明目标' })).toBeNull();
  act(() => request.cancel!());
  expect(screen.getByRole('button', { name: '猎手声明目标' }).textContent).toContain('2号 · 玩家2');
  expect((screen.getByRole('button', { name: '确认公开声明' }) as HTMLButtonElement).disabled).toBe(false);
  expect(send).not.toHaveBeenCalled();
});
it('shows acceptance without a ballot and distinguishes an actual execution from a completed day', () => {
  const snapshot = { ...voteSnapshot(), dayStage: 'accepting' as const };
  const props = { snapshot, room, send: () => true, begin() {}, now: 0 };
  const view = render(<VotingPanel {...props} />);
  expect(screen.getByText('正在受理提名')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '举手' })).toBeNull();
  view.rerender(<VotingPanel {...props} snapshot={{ ...snapshot, dayStage: 'complete', executedToday: true }} />);
  expect(screen.getByText('今日已发生处决，等待说书人进入夜晚')).toBeTruthy();
});

it('renders a day storyteller confirmation while the public ceremony pauses voting', () => {
  const action = targetAction();
  action.decision = { ...action.decision!, kind: 'storyteller', ownerSeat: undefined, type: 'confirmation', reference: { ability: 'slayer', role: 'slayer', actor: 1, target: 2, alive: true, remaining: 1 } };
  const snapshot = hostSnapshot({ phase: 'day', dayStage: 'vote', paused: true, queue: [action] });
  const send = vi.fn(() => true);
  render(<DecisionsPanel snapshot={snapshot} room={room} send={send} begin={() => {}} now={0} confirm={(_title, _body, action) => action()} />);
  fireEvent.click(screen.getByRole('button', { name: '确认本次声明并公布结果' }));
  expect(send).toHaveBeenCalledWith({ type: 'answer', actionId: action.id, answer: { confirmed: true } });
});

it('clears a reconnect retry from its own authoritative completion even after another public result', () => {
  const snapshot = playerSnapshot({ phase: 'day', dayStage: 'nominations', gameId: 'reconnect-game' });
  const key = 'declaration:reconnect-game:' + snapshot.selfSeatId;
  sessionStorage.setItem(key, JSON.stringify({ id: '2', intentId: 'old-intent' }));
  const props = { snapshot, room, send: vi.fn(() => true), begin() {}, now: 0 };
  const view = render(<DeclarationPanel {...props} />);
  expect(screen.getByRole('button', { name: '重试同一声明' })).toBeTruthy();
  view.unmount();
  render(<DeclarationPanel {...props} snapshot={{ ...snapshot, declarationResult: { actor: 2, ability: 'slayer', target: 3, intentId: 'new-intent', text: '没有发生任何事' }, completedDeclarationIntents: ['old-intent'] }} />);
  expect(screen.queryByRole('button', { name: '重试同一声明' })).toBeNull();
  expect(screen.getByRole('button', { name: '公开声明角色' })).toBeTruthy();
  expect(sessionStorage.getItem(key)).toBeNull();
  expect(props.send).not.toHaveBeenCalled();
});

it.each(['game', 'actor'] as const)('keeps retry identity bound to its %s when the panel stays mounted', scope => {
  const snapshot = playerSnapshot({ phase: 'day', dayStage: 'nominations', gameId: 'old-game' });
  const oldKey = 'declaration:old-game:' + snapshot.selfSeatId;
  sessionStorage.setItem(oldKey, JSON.stringify({ id: '2', intentId: 'old-intent' }));
  const props = { snapshot, room, send: vi.fn(() => true), begin() {}, now: 0 };
  const view = render(<DeclarationPanel {...props} />);
  expect(screen.getByRole('button', { name: '重试同一声明' })).toBeTruthy();
  view.rerender(<DeclarationPanel {...props} snapshot={{ ...snapshot, ...(scope === 'game' ? { gameId: 'new-game' } : { selfSeatId: '2' }), completedDeclarationIntents: [] }} />);
  expect(screen.queryByRole('button', { name: '重试同一声明' })).toBeNull();
  expect(sessionStorage.getItem(oldKey)).not.toBeNull();
});
