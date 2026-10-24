import type { GameId } from './ids.js';
import type { Phase } from './phase.js';
import type { Player } from './player.js';

/**
 * The authoritative game state, held only by the server. Everything here is
 * truth; anything that leaves the server or reaches a plugin must go through
 * a view projection or the perception layer (Architecture.md §8). The engine
 * mutates it in place behind the room's serial command queue — one writer per
 * game (ProjectStructure.md §15).
 */
export interface GameState {
  readonly gameId: GameId;
  /** Every seated player in seat order, dead players included. */
  readonly players: Player[];

  /** Whether the game is currently in its night half or day half. */
  phase: Phase;

  /**
   * Day number of the current cycle. Day 0 has no daytime — the game opens
   * with its night (the first night). The clock then runs day 1 → night 1 →
   * day 2 → night 2 → ..., so during a day this is the day being played and
   * during a night it is the day whose night follows.
   */
  dayNumber: number;
}

/** Players that can still act — Architecture.md §4's `state.alivePlayers`. */
export function alivePlayers(state: GameState): Player[] {
  return state.players.filter((player) => player.alive);
}

/**
 * Whether the night in progress (or about to start) is the first one; decides
 * which action-value column the night scheduler reads (`firstNightOrder` vs
 * `order`).
 */
export function isFirstNight(state: GameState): boolean {
  return state.phase === 'night' && state.dayNumber === 0;
}

/** Resolves a truth-free reference (e.g. from `ctx.choose`) back to its record. */
export function findPlayer(state: GameState, seat: number): Player | undefined {
  return state.players.find((player) => player.seat === seat);
}
