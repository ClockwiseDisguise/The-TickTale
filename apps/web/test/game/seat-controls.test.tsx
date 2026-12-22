// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { GameRoom } from '../../src/features/game/GameRoom';
import { playerSnapshot, room, snapshotStore } from '../fixtures/snapshots';
import { mockResizeObserver } from '../fixtures/browser';
import { mockDialogMethods } from '../fixtures/dialog';

beforeEach(() => {
  mockResizeObserver();
  mockDialogMethods();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); sessionStorage.clear(); });

it('lets a seated player stand and take another empty seat before dealing', () => {
  const initial = playerSnapshot({ phase: 'setup', rolesDealt: false });
  initial.seats[1] = { ...initial.seats[1]!, playerId: undefined, name: undefined };
  const store = snapshotStore(initial);
  render(<GameRoom room={{ ...room, viewer: 'player' }} adapterFactory={() => store.adapter} onLeave={() => {}} onProfile={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: '1号，玩家1' }));
  fireEvent.click(screen.getByRole('button', { name: '离开座位' }));
  fireEvent.click(screen.getByRole('button', { name: '2号，空座位' }));
  expect(store.commands).toEqual([{ type: 'stand' }, { type: 'sit', id: 's2' }]);
});
