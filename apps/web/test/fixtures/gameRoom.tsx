import { cleanup, render } from '@testing-library/react';
import { vi } from 'vitest';
import { GameRoom } from '../../src/features/game/GameRoom';
import { hostSnapshot, room, snapshotStore } from './snapshots';

export function mountHostGameRoom(patch: Parameters<typeof hostSnapshot>[0]) {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const store = snapshotStore(hostSnapshot(patch));
  render(<GameRoom room={room} adapterFactory={() => store.adapter} onLeave={() => {}} onProfile={() => {}} />);
  return store;
}

export function cleanupGameRoom() {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
}
