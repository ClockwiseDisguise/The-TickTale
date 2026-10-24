import type { GameId, RoomId } from '../domain/ids.js';
import type { IdGenerator } from '../ports/id-generator.js';

/**
 * Deterministic `IdGenerator` for tests: each id kind counts up from 1 behind
 * a stable prefix, so expectations can hard-code ids ("g1", "room1", ...).
 * Tests needing isolation create separate generators.
 */
export function createStubIdGenerator(): IdGenerator {
  let games = 0;
  let rooms = 0;

  return {
    gameId: () => `g${++games}` as GameId,
    roomId: () => `room${++rooms}` as RoomId,
  };
}
