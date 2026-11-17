// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { GameRoom } from '../../src/features/game/GameRoom';
import { hostSnapshot, room, snapshotStore } from '../fixtures/snapshots';

beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('does not render a floating pending notice and still shows real request failures', () => {
  const state = hostSnapshot();
  const store = snapshotStore({ ...state, network: { ...state.network, busy: true } });
  render(<GameRoom room={room} adapterFactory={() => store.adapter} onLeave={() => {}} onProfile={() => {}} />);
  expect(document.querySelector('.remote-game-notice')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  act(() => store.replace({ ...state, network: { ...state.network, error: '操作失败，请重试' } }));
  expect(screen.getByRole('alert').textContent).toContain('操作失败，请重试');
});
