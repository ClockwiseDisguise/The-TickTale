// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LOBBY_VIEW_KEY } from '../../src/features/lobby/lobbyView';

beforeEach(() => {
  localStorage.clear();
  vi.resetModules();
});

afterEach(() => {
  localStorage.clear();
});

it('defaults to the classic lobby', async () => {
  const preference = await import('../../src/features/lobby/lobbyView');
  expect(preference.getLobbyView()).toBe('2d');
});

it('falls back to the classic lobby for an unknown stored value', async () => {
  localStorage.setItem(LOBBY_VIEW_KEY, 'isometric');
  const preference = await import('../../src/features/lobby/lobbyView');
  expect(preference.getLobbyView()).toBe('2d');
});

it('persists a chosen view and notifies subscribers', async () => {
  const preference = await import('../../src/features/lobby/lobbyView');
  const listener = vi.fn();
  const unsubscribe = preference.subscribeLobbyView(listener);

  preference.setLobbyView('3d');

  expect(localStorage.getItem(LOBBY_VIEW_KEY)).toBe('3d');
  expect(preference.getLobbyView()).toBe('3d');
  expect(listener).toHaveBeenCalledTimes(1);
  unsubscribe();
});
