import type { GameState } from '../src/domain/game-state.js';
import type { Player } from '../src/domain/player.js';
import { statusOf } from '../src/domain/status.js';
import type { PluginContext } from '../src/plugin/plugin-context.js';
import { readonlySnapshot, type PluginState } from '../src/plugin/plugin-state.js';
import type { CharacterRegistry } from '../src/plugin/plugin-registry.js';
import { abilityIdentityFor, createEffectRuntime, type EffectRuntime } from '../src/status/effect-runtime.js';

const runtimes = new WeakMap<GameState, EffectRuntime>();

/** Real truth/effect fields for isolated dispatcher fixtures. Reaction tests use createContextFactory. */
export function trustedContextFields(
  game: GameState, player: Player, state: PluginState = {}, registry?: CharacterRegistry,
): Pick<PluginContext, 'self' | 'players' | 'state' | 'ability' | 'effects' | 'update' | 'registration' | 'simulate' | 'scriptRoles' | 'preview'> {
  let effects = runtimes.get(game);
  if (!effects) { effects = createEffectRuntime(game, async () => {}); runtimes.set(game, effects); }
  const runtime = effects;
  const identity = abilityIdentityFor(player);
  const truth = (p: Player) => ({ seat: p.seat, alive: p.alive, role: p.role,
    team: registry?.get(p.role)?.team ?? 'townsfolk' as const, alignment: p.alignment, status: statusOf(p) });
  return {
    get self() { return truth(player); },
    get players() { return game.players.map(truth); },
    get state() { return readonlySnapshot(state); },
    scriptRoles: [],
    ability: { instanceId: identity.instanceId, role: player.role, mode: 'actual' },
    preview: { effect: () => ({ protected: false }), death: async () => ({ protected: false }) },
    effects: { get: runtime.get },
    update: edit => runtime.update(identity, state, edit),
    simulate: () => { throw new Error('simulation not wired in isolated dispatcher fixture'); },
    registration: {
      identity: async () => { throw new Error('registration not wired in isolated dispatcher fixture'); },
      status: async () => { throw new Error('registration not wired in isolated dispatcher fixture'); },
      candidates: async () => { throw new Error('registration not wired in isolated dispatcher fixture'); },
    },
  };
}
