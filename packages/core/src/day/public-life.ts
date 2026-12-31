import type { GameState } from '../domain/game-state.js';

/** A new arrival inherits the chair, never its previous occupant's death marker. */
export function lastPublicLife(state: GameState, seat: number): boolean | undefined {
  const since = state.seatEntrySeq?.[seat] ?? 0;
  const latest = state.journal.entries.findLast(entry => entry.seq >= since && entry.audience.kind === 'public'
    && entry.event.type === 'life.announced' && entry.event.seat === seat);
  return latest?.event.type === 'life.announced' ? latest.event.alive : undefined;
}

export function publiclyAliveSeats(state: GameState) {
  const seated = new Set(state.players.map(player => player.seat));
  const life = new Set(seated);
  for (const { audience, event, seq } of state.journal.entries) {
    if (audience.kind !== 'public' || event.type !== 'life.announced' || !seated.has(event.seat)
      || seq < (state.seatEntrySeq?.[event.seat] ?? 0)) continue;
    if (event.alive) life.add(event.seat);
    else life.delete(event.seat);
  }
  return life;
}
