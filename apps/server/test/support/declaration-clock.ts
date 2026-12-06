import { expect } from 'vitest';
import type { AccountId, RoomId } from '@ticktale/core';
import type { RoomManager } from '@ticktale/room';

/** Advance the existing publication gate without real-time waits in each fixture. */
export function declarationClock() {
  let value = 1000;
  return {
    now: () => value,
    async publish(manager: RoomManager, roomId: RoomId, host: AccountId) {
      await expect.poll(async () => (await manager.getGameSnapshot(roomId, host)).declarationPresentation?.stage).toBe('revealing');
      value = (await manager.getGameSnapshot(roomId, host)).declarationPresentation!.revealAt;
      manager.tick();
    },
  };
}
