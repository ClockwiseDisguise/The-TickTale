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

it('falls back to the classic lobby for an unknown stored value', async () => {
  localStorage.setItem(LOBBY_VIEW_KEY, 'isometric');
  const preference = await import('../../src/features/lobby/lobbyView');
  expect(preference.getLobbyView()).toBe('2d');
});
