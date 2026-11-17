// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { GameRoom } from '../../src/features/game/GameRoom';
import { playerSnapshot, room, snapshotStore } from '../fixtures/snapshots';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.open = false; } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); sessionStorage.clear(); });

function openRoom(allowSeatChanges?: boolean) {
  const initial = playerSnapshot({ phase: 'setup', rolesDealt: false });
  initial.seats[1] = { ...initial.seats[1]!, playerId: undefined, name: undefined };
  const store = snapshotStore(initial);
  render(<GameRoom room={{ ...room, viewer: 'player' }} adapterFactory={() => store.adapter} roomManagement={false} allowSeatChanges={allowSeatChanges} onLeave={() => {}} onProfile={() => {}} />);
  return store;
}

it('keeps fixed-seat preparation free of seat leaving or switching through either seat control', () => {
  const store = openRoom(false);
  fireEvent.click(screen.getByRole('button', { name: '1号，玩家1' }));
  expect(screen.queryByRole('button', { name: '离开座位' })).toBeNull();
  fireEvent.click(screen.getByTitle('1号 · 玩家1（我）'));
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '2号，空座位' }));
  expect(store.commands).toEqual([]);
});

it('retains default seat leaving and switching for existing room and simulation callers', () => {
  const store = openRoom();
  fireEvent.click(screen.getByRole('button', { name: '1号，玩家1' }));
  fireEvent.click(screen.getByRole('button', { name: '离开座位' }));
  fireEvent.click(screen.getByRole('button', { name: '2号，空座位' }));
  expect(store.commands).toEqual([{ type: 'stand' }, { type: 'sit', id: 's2' }]);
});
