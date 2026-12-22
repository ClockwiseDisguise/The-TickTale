import { cleanup, render } from '@testing-library/react';
import { vi } from 'vitest';
import { GameRoom } from '../../src/features/game/GameRoom';
import { mockResizeObserver, mockScrollIntoView } from './browser';
import { mockDialogMethods } from './dialog';
import { hostSnapshot, room, snapshotStore } from './snapshots';

export function mockGameRoomBrowser() {
  mockResizeObserver();
  mockScrollIntoView();
  mockDialogMethods();
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
}

export function mountHostGameRoom(patch: Parameters<typeof hostSnapshot>[0]) {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  mockResizeObserver();
  const store = snapshotStore(hostSnapshot(patch));
  render(<GameRoom room={room} adapterFactory={() => store.adapter} onLeave={() => {}} onProfile={() => {}} />);
  return store;
}

export function cleanupGameRoom() {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
}
