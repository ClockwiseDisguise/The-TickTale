import type { GameId, RoomId } from '../domain/ids.js';

/**
 * Ids are injected, never drawn from ambient randomness or the clock — core
 * must stay deterministic and replayable (ProjectStructure.md §1, §15-8). The
 * composition root binds a real implementation (e.g. UUIDs); tests bind the
 * sequential stub from `@ticktale/core/testing`.
 *
 * Whatever an implementation hands out is recorded once in the entity's
 * creation event; event-sourced replay reuses those values and never
 * re-generates.
 *
 * Deliberately no `playerId()`: the in-game identity is the seat number,
 * which needs no generation (ProjectStructure.md §15 constraint 9), and
 * account ids are born in `packages/accounts` — core never derives game
 * truth from them.
 */
export interface IdGenerator {
  /** Called when a game is created; recorded on the game-started event. */
  gameId(): GameId;
  /** Called by the room layer when a room is created. */
  roomId(): RoomId;
}
