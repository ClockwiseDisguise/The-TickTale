import type { Player } from '../src/domain/player.js';
import type { Malady } from '../src/domain/status.js';
import { abilityIdentityFor, createEffectRuntime } from '../src/status/effect-runtime.js';
import type { EffectId } from '../src/status/status-effects.js';
import { testState } from './night-test-kit.js';
/** Seed an explicit effect through the same transaction implementation as production. */
export function impair(player: Player, kind: Malady): EffectId {
  const game = testState('night', 0, [player]);
  const runtime = createEffectRuntime(game, async () => {});
  let id!: EffectId;
  void runtime.update(abilityIdentityFor(player), {}, draft => { id = draft.effects.create({ target: player.seat, kind }); });
  return id;
}
export function effectStatus(kind: Malady) {
  const player: Player = { seat: 1, role: 'fixture', alignment: 'good', alive: true, votes: 1, status: { effects: [] } };
  impair(player, kind);
  return player.status;
}
