// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createDemoAdapter } from '../src/features/game/demoAdapter';
import { SeatRing } from '../src/features/game/StaticPanels';

beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it.each(['player', 'storyteller'] as const)('shows the death shroud from the public seat state and removes it on revival for %s', viewer => {
  const snapshot = createDemoAdapter({ id: 'death-marker', title: '死亡标识', viewer, mode: 'preview', scenario: 'day', demo: true, profile: { id: 'me', username: 'me', displayName: '旅人', email: '', createdAt: 1 } }).getSnapshot();
  const onSeat = vi.fn();
  const props = { selection: null, onChoose() {}, onSeat, onManage() {}, now: Date.now() };
  const { rerender } = render(<SeatRing {...props} snapshot={snapshot} />);
  expect(screen.queryByRole('img', { name: '死亡幕布' })).toBeNull();
  const dead = { ...snapshot, seats: snapshot.seats.map(seat => seat.id === 's2' ? { ...seat, alive: false } : seat) };
  rerender(<SeatRing {...props} snapshot={dead} />);
  const seat = screen.getByRole('button', { name: /^2号，.*死亡/ });
  expect(within(seat).getByRole('img', { name: '死亡幕布' })).toBeTruthy();
  fireEvent.click(seat);
  expect(onSeat).toHaveBeenCalledWith(expect.objectContaining({ id: 's2', alive: false }));
  rerender(<SeatRing {...props} snapshot={snapshot} />);
  expect(screen.queryByRole('img', { name: '死亡幕布' })).toBeNull();
});

it('keeps a dead player’s hand and final ballot visible together with the shroud', () => {
  const adapter = createDemoAdapter({ id: 'dead-ballot', title: '死亡票', viewer: 'storyteller', mode: 'preview', scenario: 'day', demo: true, profile: { id: 'host', username: 'host', displayName: '说书人', email: '', createdAt: 1 } });
  adapter.dispatch({ type: 'changeState', id: 's1', key: 'alive' });
  adapter.dispatch({ type: 'nominations' });
  adapter.dispatch({ type: 'demoNominate', actorId: 's2', id: 's7' });
  adapter.dispatch({ type: 'startVote' });
  adapter.dispatch({ type: 'demoVote', yes: true, useDeadVote: true });
  const props = { selection: null, onChoose() {}, onSeat() {}, onManage() {}, now: Date.now() };
  const { rerender } = render(<SeatRing {...props} snapshot={adapter.getSnapshot()} />);
  const seat = screen.getByRole('button', { name: /^1号，.*死亡/ });
  expect(within(seat).getByRole('img', { name: '死亡幕布' })).toBeTruthy();
  expect(within(seat).getByRole('img', { name: '已举手，尚未确认' })).toBeTruthy();
  adapter.dispatch({ type: 'tick', now: adapter.getSnapshot().deadline! });
  rerender(<SeatRing {...props} snapshot={adapter.getSnapshot()} />);
  expect(within(seat).getByRole('img', { name: '死亡幕布' })).toBeTruthy();
  expect(within(seat).getByRole('img', { name: '已确认：举手' })).toBeTruthy();
});
