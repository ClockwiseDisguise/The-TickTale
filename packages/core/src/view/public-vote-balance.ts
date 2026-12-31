import type { GameState } from '../domain/game-state.js';
import { UNLIMITED_VOTES, type Player } from '../domain/player.js';

export class GameProjectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GameProjectionError';
  }
}

/** Reconstruct table balances for both public ballot admission and viewer snapshots. */
export function visibleVoteBalances(state: GameState, publicAlive?: ReadonlyMap<number, boolean>, ownerSeat?: number): ReadonlyMap<number, number> {
  const balances = new Map(state.players.map(player => [player.seat, UNLIMITED_VOTES]));
  if (publicAlive && state.players.every(player => publicAlive.get(player.seat) !== false)) return balances;

  const deadSince = new Map<number, number>();
  const spentAt = new Map<number, number>();
  const released = (day: number) => day < state.dayNumber || state.phase === 'night' || state.dayState.dayEnded || state.status === 'ended';
  for (const {event, audience, seq, day} of state.journal.entries) {
    if (event.type === 'ability.announced' && audience.kind === 'public') {
      if (event.fact?.key === 'voteTokenDonated') spentAt.set(event.fact.seat, seq);
      if (event.fact?.key === 'voteTokensRestored') {
        for (const seat of deadSince.keys()) deadSince.set(seat, seq);
      }
    }
    if (event.type === 'life.announced' && audience.kind === 'public') {
      if (state.tableOrder && !balances.has(event.seat) || seq < (state.seatEntrySeq?.[event.seat] ?? 0)) continue;
      if (!balances.has(event.seat)) throw new GameProjectionError('invalid public life announcement');
      if (event.alive) deadSince.delete(event.seat);
      else if (!deadSince.has(event.seat)) deadSince.set(event.seat, seq);
    }
    if (event.type !== 'vote.cast') continue;
    const publiclyKnown = audience.kind === 'public' || event.privateDebits && !event.tallyConcealed || released(day);
    for (const cast of event.casts) {
      if (cast.deadVoteConsumed && (publiclyKnown || cast.voter === ownerSeat)) {
        const position = state.completedDeadVotePositions?.[seq]?.[cast.voter] ?? seq;
        spentAt.set(cast.voter, position);
      }
    }
  }
  for (const debit of state.interruptedDeadVotes ?? []) {
    if (!debit.concealed || released(debit.day) || debit.seat === ownerSeat) {
      spentAt.set(debit.seat, Math.max(spentAt.get(debit.seat) ?? -1, debit.afterSeq));
    }
  }
  for (const player of state.players) {
    const deadAt = deadSince.get(player.seat);
    const alive = publicAlive ? publicAlive.get(player.seat) ?? true : deadAt === undefined;
    if (alive) continue;
    // A player sees their own debit while the pointer is still moving.
    const ownDebit = player.seat === ownerSeat && player.votes === 0;
    const available = !ownDebit && (spentAt.get(player.seat) ?? -1) < (deadAt ?? 0);
    balances.set(player.seat, Number(available));
  }
  return balances;
}

export function publicVoteBalance(state: GameState, player: Player): number {
  return visibleVoteBalances(state).get(player.seat) ?? UNLIMITED_VOTES;
}
