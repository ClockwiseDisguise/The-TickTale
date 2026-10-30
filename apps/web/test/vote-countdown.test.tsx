// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createDemoAdapter } from '../src/features/game/demoAdapter';
import { GameRoom } from '../src/features/game/GameRoom';
import type { RoomEntry } from '../src/shared/types';

const room: RoomEntry = { id: 'vote-countdown', title: '投票倒计时', viewer: 'player', demo: true, mode: 'preview', scenario: 'day', profile: { id: 'voter', username: 'voter', displayName: '玩家一', email: '', createdAt: 1 } };
beforeEach(() => {
  sessionStorage.clear();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-30T10:00:00Z'));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value() {} });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });
function voting(target = 's7', viewer: RoomEntry['viewer'] = 'player') {
  const adapter = createDemoAdapter({ ...room, viewer });
  adapter.dispatch({ type: 'demoNominations' });
  adapter.dispatch({ type: 'demoNominate', actorId: 's2', id: target });
  adapter.dispatch({ type: 'demoStartVote' });
  return adapter;
}
function settle(adapter: ReturnType<typeof voting>) {
  vi.setSystemTime(adapter.getSnapshot().deadline!);
  adapter.dispatch({ type: 'tick' });
}

it('starts each seat with a three-second default and settles only at its deadline', () => {
  const adapter = voting();
  expect(adapter.getSnapshot().times.vote).toBe(3);
  expect(adapter.getSnapshot().deadline).toBe(Date.now() + 3000);
  adapter.dispatch({ type: 'vote', yes: true });
  expect(adapter.getSnapshot().nomination?.votes).toEqual({});
  vi.advanceTimersByTime(2999);
  adapter.dispatch({ type: 'tick' });
  expect(adapter.getSnapshot().nomination?.cursor).toBe(0);
  vi.advanceTimersByTime(1);
  adapter.dispatch({ type: 'tick' });
  expect(adapter.getSnapshot().nomination?.votes).toEqual({ s1: true });
  expect(adapter.getSnapshot().nomination?.cursor).toBe(1);
  expect(adapter.getSnapshot().deadline).toBe(Date.now() + 3000);
  adapter.dispatch({ type: 'tick' });
  expect(adapter.getSnapshot().nomination?.cursor).toBe(1);
  expect(() => adapter.dispatch({ type: 'vote', yes: false })).toThrow('确认');
});

it('lets future voters change their own hand repeatedly without advancing the pointer', () => {
  const adapter = voting('s2');
  const deadline = adapter.getSnapshot().deadline;
  adapter.dispatch({ type: 'vote', yes: true, voterId: 's1' });
  adapter.dispatch({ type: 'vote', yes: false, voterId: 's1' });
  adapter.dispatch({ type: 'vote', yes: true, voterId: 's1' });
  expect(adapter.getSnapshot().nomination?.hands?.s1?.raised).toBe(true);
  expect(adapter.getSnapshot().nomination?.votes).toEqual({});
  expect(adapter.getSnapshot().deadline).toBe(deadline);
  expect(adapter.getSnapshot().nomination?.cursor).toBe(0);
  expect(() => adapter.dispatch({ type: 'vote', yes: true, voterId: 's3' })).toThrow();
  settle(adapter);
  expect(adapter.getSnapshot().nomination?.votes).toEqual({ s3: false });
  expect(adapter.getSnapshot().nomination?.hands?.s1?.raised).toBe(true);
});

it('locks the last hand state and rejects a current-seat change at the deadline', () => {
  const adapter = voting();
  adapter.dispatch({ type: 'vote', yes: true });
  adapter.dispatch({ type: 'vote', yes: false });
  vi.setSystemTime(adapter.getSnapshot().deadline!);
  expect(() => adapter.dispatch({ type: 'vote', yes: true })).toThrow('窗口');
  adapter.dispatch({ type: 'tick' });
  expect(adapter.getSnapshot().nomination?.votes).toEqual({ s1: false });
});

it('consumes a death vote only when a raised hand is confirmed', () => {
  const adapter = voting('s2', 'storyteller');
  adapter.dispatch({ type: 'changeState', id: 's3', key: 'alive' });
  expect(() => adapter.dispatch({ type: 'demoVote', yes: true })).toThrow('死亡票');
  adapter.dispatch({ type: 'demoVote', yes: true, useDeadVote: true });
  expect(adapter.getSnapshot().seats[2]!.deadVoteUsed).toBe(false);
  adapter.dispatch({ type: 'demoVote', yes: false });
  expect(adapter.getSnapshot().seats[2]!.deadVoteUsed).toBe(false);
  adapter.dispatch({ type: 'demoVote', yes: true, useDeadVote: true });
  settle(adapter);
  expect(adapter.getSnapshot().seats[2]!.deadVoteUsed).toBe(true);
  expect(adapter.getSnapshot().nomination?.votes.s3).toBe(true);
});

it('keeps the death vote when its hand is lowered before confirmation', () => {
  const adapter = voting('s2', 'storyteller');
  adapter.dispatch({ type: 'changeState', id: 's3', key: 'alive' });
  adapter.dispatch({ type: 'demoVote', yes: true, useDeadVote: true });
  adapter.dispatch({ type: 'demoVote', yes: false });
  settle(adapter);
  expect(adapter.getSnapshot().seats[2]!.deadVoteUsed).toBe(false);
  expect(adapter.getSnapshot().nomination?.votes.s3).toBe(false);
});

it('preserves hands and remaining countdown through pause and restoration', () => {
  const adapter = voting();
  adapter.dispatch({ type: 'vote', yes: true });
  vi.advanceTimersByTime(1000);
  adapter.dispatch({ type: 'toggleConnection' });
  vi.advanceTimersByTime(5000);
  adapter.dispatch({ type: 'tick' });
  expect(adapter.getSnapshot().nomination?.cursor).toBe(0);
  expect(() => adapter.dispatch({ type: 'vote', yes: false })).toThrow('暂停');
  const restored = createDemoAdapter(room);
  expect(restored.getSnapshot().nomination?.hands?.s1?.raised).toBe(true);
  restored.dispatch({ type: 'toggleConnection' });
  expect(restored.getSnapshot().deadline).toBe(Date.now() + 2000);
  settle(restored);
  expect(restored.getSnapshot().nomination?.votes.s1).toBe(true);
});

it('retains every confirmed ballot at round end and clears hands for the next nomination', () => {
  const adapter = voting();
  adapter.dispatch({ type: 'vote', yes: true });
  for (let index = 0; index < 7; index++) settle(adapter);
  expect(adapter.getSnapshot().voteResults[0]).toMatchObject({ votes: 1, ballots: { s1: true, s2: false, s3: false, s4: false, s5: false, s6: false, s7: false } });
  adapter.dispatch({ type: 'demoNominate', actorId: 's3', id: 's4' });
  adapter.dispatch({ type: 'demoStartVote' });
  expect(adapter.getSnapshot().nomination?.hands).toEqual({});
  expect(adapter.getSnapshot().nomination?.votes).toEqual({});
});

it('allows configuring three-second settlement from the storyteller settings', () => {
  render(<GameRoom room={{ ...room, viewer: 'storyteller' }} onLeave={() => {}} onProfile={() => {}} />);
  const duration = screen.getByRole('spinbutton', { name: /每人投票结算/ }) as HTMLInputElement;
  expect(duration.value).toBe('3');
  expect(duration.step).toBe('1');
  fireEvent.change(duration, { target: { value: '6' } });
  fireEvent.blur(duration);
  fireEvent.change(duration, { target: { value: '3' } });
  fireEvent.blur(duration);
  expect(createDemoAdapter({ ...room, viewer: 'storyteller' }).getSnapshot().times.vote).toBe(3);
});

it('withdraws a pending death hand when its consent is unchecked', () => {
  const adapter = voting('s7', 'storyteller');
  adapter.dispatch({ type: 'changeState', id: 's1', key: 'alive' });
  // Restore the same public game as its seated player, as a connected client would.
  const playerRoom = { ...room, profile: { ...room.profile, id: 'demo-1' } };
  sessionStorage.setItem(`ticktale.game.v3:${room.id}:player:demo-1`, sessionStorage.getItem(`ticktale.game.v3:${room.id}:storyteller:voter`)!);
  render(<GameRoom room={playerRoom} onLeave={() => {}} onProfile={() => {}} />);
  fireEvent.click(screen.getByRole('tab', { name: '提名投票' }));
  const consent = screen.getByRole('checkbox', { name: '使用死亡票（确认举手时消耗）' });
  fireEvent.click(consent);
  fireEvent.click(screen.getByRole('button', { name: '举手' }));
  expect(screen.getByRole('img', { name: '已举手，尚未确认' })).toBeTruthy();
  fireEvent.click(consent);
  expect(screen.queryByRole('img', { name: '已举手，尚未确认' })).toBeNull();
  act(() => { vi.advanceTimersByTime(3000); });
  expect(screen.getByRole('img', { name: '已确认：未举手' })).toBeTruthy();
  expect(createDemoAdapter(playerRoom).getSnapshot().seats[0]!.deadVoteUsed).toBe(false);
});

it('lets the real player screen raise and lower before its turn, then shows crosses only after confirmation', () => {
  voting('s2');
  render(<GameRoom room={room} onLeave={() => {}} onProfile={() => {}} />);
  fireEvent.click(screen.getByRole('tab', { name: '提名投票' }));
  const ownSeat = screen.getByRole('button', { name: /^1号，/ });
  const currentSeat = screen.getByRole('button', { name: /^3号，/ });
  expect(within(ownSeat).queryByRole('img')).toBeNull();
  expect(within(currentSeat).queryByRole('img')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '举手' }));
  expect(within(ownSeat).getByRole('img', { name: '已举手，尚未确认' })).toBeTruthy();
  expect(screen.getByLabelText('本轮票数').textContent).toBe('0 票');
  fireEvent.click(screen.getByRole('button', { name: '放下' }));
  expect(within(ownSeat).queryByRole('img')).toBeNull();
  act(() => { vi.advanceTimersByTime(3000); });
  expect(within(currentSeat).getByRole('img', { name: '已确认：未举手' })).toBeTruthy();
  expect(within(ownSeat).queryByRole('img')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '举手' }));
  act(() => { vi.advanceTimersByTime(15000); });
  expect(within(ownSeat).getByRole('img', { name: '已确认：举手' })).toBeTruthy();
  expect((screen.getByRole('button', { name: '放下' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByLabelText('本轮票数').textContent).toBe('1 票');
});
