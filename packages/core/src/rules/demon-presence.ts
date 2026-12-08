import type { GameState } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';

/** Actual Demon seats and the token carrier, including dead players, without duplicates. */
export function demonPlayers(state: GameState, registry: CharacterRegistry): readonly Player[] {
  return state.players.filter(player => registry.get(player.role)?.team === 'demon' || player.seat === state.demonHolderSeat);
}

export function setDemonHolder(state: GameState, seat: number | null): void {
  if (seat === null) { delete state.demonHolderSeat; return; }
  if (!Number.isSafeInteger(seat) || !state.players.some(player => player.seat === seat)) throw new Error('demon holder must occupy a player seat');
  state.demonHolderSeat = seat;
}
