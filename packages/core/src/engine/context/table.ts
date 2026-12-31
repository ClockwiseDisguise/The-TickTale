import { findPlayer, type GameState } from '../../domain/game-state.js';
import { isAliveForRules, UNLIMITED_VOTES } from '../../domain/player.js';
import type { PluginAbility, PluginContext } from '../../plugin/plugin-context.js';

/** Seat numbers are stable identities. Only the circular position may change. */
export function tableOperations(state: GameState, ability: PluginAbility): NonNullable<PluginContext['table']> {
  const enabled = () => ability.active && ability.mode === 'actual' && !ability.impaired;
  return {
    get fabled() { return [...state.fabled ?? []]; },
    get rules() { return state.setup.interactionRules?.rules.map(rule => rule.publicText) ?? []; },
    entry: seat => state.seatEntrySeq?.[seat] ?? 0,
    votes: target => findPlayer(state, target.seat)?.votes ?? 0,
    donateVote(from, to) {
      const donor = findPlayer(state, from.seat);
      const receiver = findPlayer(state, to.seat);
      if (!enabled() || !donor || !receiver || isAliveForRules(donor) || !isAliveForRules(receiver)
        || donor.votes !== 1 || receiver.votes === UNLIMITED_VOTES) return false;
      donor.votes--;
      receiver.votes++;
      return true;
    },
    restoreVotes() {
      if (!enabled()) return;
      for (const player of state.players) if (!isAliveForRules(player) && !player.votes) player.votes = 1;
    },
    swap(first, second) {
      const a = state.players.findIndex(player => player.seat === first.seat);
      const b = state.players.findIndex(player => player.seat === second.seat);
      if (!enabled() || a < 0 || b < 0 || a === b) return;
      [state.players[a], state.players[b]] = [state.players[b]!, state.players[a]!];
      state.tableOrder = true;
    },
  };
}
