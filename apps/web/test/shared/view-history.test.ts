// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { backView, navigateView, pushView, replaceView, resetView, subscribeView } from '../../src/shared/viewHistory';

afterEach(() => {
  history.replaceState({}, '', '#lobby');
  vi.restoreAllMocks();
});

it('returns from a settings tab to the simulation and ignores duplicate destinations', async () => {
  history.replaceState({}, '', '#single-player/manual');
  replaceView({ surface: 'single-player' }, '#single-player/sim1');
  const start = history.length;
  navigateView({ accountPage: 'settings' }, '#settings');
  navigateView({ accountPage: 'settings' }, '#settings');
  replaceView({ accountPage: 'settings' }, '#settings/ai');
  expect(history.length).toBe(start + 1);
  const fallback = vi.fn();
  backView(fallback);
  await vi.waitFor(() => expect(location.hash).toBe('#single-player/sim1'));
  expect(fallback).not.toHaveBeenCalled();
});

it('handles a browser traversal once, even if a guard rewrites the destination', () => {
  const guard = vi.fn(() => replaceView({ accountPage: 'login' }, '#login'));
  const unsubscribe = subscribeView(guard);
  try {
    history.pushState({}, '', '#settings/ai');
    window.dispatchEvent(new PopStateEvent('popstate'));
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(guard).toHaveBeenCalledTimes(1);
    expect(location.hash).toBe('#login');
    history.pushState({}, '', '#about');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(guard).toHaveBeenCalledTimes(2);
  } finally { unsubscribe(); }
});

it('checks the expected page before going back and drops the predecessor on reset', () => {
  const back = vi.spyOn(history, 'back').mockImplementation(() => {});
  const fallback = vi.fn();
  history.replaceState({}, '', '#wiki/Investigator?section=bluff');
  pushView({ accountPage: 'login' }, '#login');
  backView(fallback, 'join');
  resetView();
  backView(fallback);
  expect(fallback).toHaveBeenCalledTimes(2);
  expect(back).not.toHaveBeenCalled();
});
