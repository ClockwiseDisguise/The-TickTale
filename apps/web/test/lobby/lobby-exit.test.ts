// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { playLobbyExit } from '../../src/features/lobby/lobbyExit';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetDocument();
});

function resetDocument() {
  Reflect.deleteProperty(document, 'startViewTransition');
  delete document.documentElement.dataset.lobbyExit;
  for (const name of ['--lobby-exit-x', '--lobby-exit-y', '--lobby-exit-r']) document.documentElement.style.removeProperty(name);
}

function stubTransition() {
  let callback!: () => unknown;
  Object.defineProperty(document, 'startViewTransition', {
    configurable: true,
    value: (update: () => unknown) => { callback = update; return { finished: Promise.resolve() }; },
  });
  return () => callback;
}

it('commits in the same task when the destination chunk is already loaded', () => {
  const capture = stubTransition();
  const update = vi.fn();
  playLobbyExit({ x: 10, y: 20 }, update, () => false);
  expect(document.documentElement.dataset.lobbyExit).toBe('');
  const result = capture()();
  expect(result).toBeUndefined();
  expect(update).toHaveBeenCalledOnce();
});

it('holds the old snapshot for one frame while a lazy destination is still pending', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => window.setTimeout(() => callback(0), 16));
  const capture = stubTransition();
  const update = vi.fn();
  playLobbyExit({ x: 10, y: 20 }, update, () => true);
  const commit = capture()() as Promise<void>;
  expect(update).toHaveBeenCalledOnce();
  let settled = false;
  void commit.then(() => { settled = true; });
  await vi.advanceTimersByTimeAsync(15);
  expect(settled).toBe(false);
  await vi.advanceTimersByTimeAsync(2);
  expect(settled).toBe(true);
});
