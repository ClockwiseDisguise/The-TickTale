// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { hostSnapshot, playerSnapshot } from '../fixtures/snapshots';
import { SeatRing } from '../../src/features/game/seats/SeatRing';

beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it.each(['player', 'storyteller'] as const)('keeps death and revival accessible without a shroud for %s', viewer => {
  const snapshot = viewer === 'storyteller' ? hostSnapshot({phase:'day'}) : playerSnapshot({phase:'day'});
  const onSeat = vi.fn();
  const props = { selection: null, onChoose() {}, onSeat, onManage() {}, now: Date.now() };
  const { rerender } = render(<SeatRing {...props} snapshot={snapshot} />);
  expect(screen.queryByRole('img', { name: '死亡幕布' })).toBeNull();
  const dead = { ...snapshot, seats: snapshot.seats.map(seat => seat.id === 's2' ? { ...seat, alive: false } : seat) };
  rerender(<SeatRing {...props} snapshot={dead} />);
  const seat = screen.getByRole('button', { name: /^2号，.*死亡/ });
  expect(within(seat).queryByRole('img', { name: '死亡幕布' })).toBeNull();
  fireEvent.click(seat);
  expect(onSeat).toHaveBeenCalledWith(expect.objectContaining({ id: 's2', alive: false }));
  rerender(<SeatRing {...props} snapshot={snapshot} />);
  expect(screen.queryByRole('img', { name: '死亡幕布' })).toBeNull();
});

it('keeps a dead player’s hand and final ballot visible without a shroud', () => {
  const snapshot = hostSnapshot({ phase:'day', dayStage:'vote', nomination:{actorId:'s2',targetId:'s7',order:['s1','s2'],cursor:0,votes:{},hands:{s1:{raised:true,useDeadVote:true}}} });
  snapshot.seats[0]!.alive=false;
  const props = { selection: null, onChoose() {}, onSeat() {}, onManage() {}, now: Date.now() };
  const { rerender } = render(<SeatRing {...props} snapshot={snapshot} />);
  const seat = screen.getByRole('button', { name: /^1号，.*死亡/ });
  expect(within(seat).queryByRole('img', { name: '死亡幕布' })).toBeNull();
  expect(within(seat).getByRole('img', { name: '已举手，尚未确认' })).toBeTruthy();
  snapshot.nomination = { ...snapshot.nomination!, cursor:1, votes:{s1:true} };
  rerender(<SeatRing {...props} snapshot={snapshot} />);
  expect(within(seat).queryByRole('img', { name: '死亡幕布' })).toBeNull();
  expect(within(seat).getByRole('img', { name: '已确认：举手' })).toBeTruthy();
});
