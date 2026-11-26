import type { GameState } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import { statusOf } from '../domain/status.js';
import { abilityIdentityFor } from '../status/effect-runtime.js';
import type { CharacterRegistry } from './plugin-registry.js';

type Retention = NonNullable<GameState['retainedAbilities']>[number];
function matchingRetention(state: GameState, registry: CharacterRegistry, player: Player, record: Retention): boolean {
  const team = registry.get(player.role)?.team;
  if (record.target !== player.seat || !team || !record.teams.includes(team)) return false;
  const source = state.players.find(value => value.seat === record.source);
  return !!source && (source.alive || record.persistAfterSourceDeath === true)
    && source.role === record.sourceRole && abilityIdentityFor(source).instanceId === record.sourceInstance;
}

/** Keep future slots queued while a provider is temporarily impaired. */
export function hasRetainedAbilityLink(state: GameState, registry: CharacterRegistry, player: Player): boolean {
  return !!state.retainedAbilities?.some(record => matchingRetention(state, registry, player, record));
}

/** Retained capability is effective only while its provider is healthy. */
export function hasRetainedAbility(state: GameState, registry: CharacterRegistry, player: Player): boolean {
  return !!state.retainedAbilities?.some(record => {
    if (!matchingRetention(state, registry, player, record)) return false;
    const source = state.players.find(value => value.seat === record.source)!;
    if (!source.alive && record.persistAfterSourceDeath) return true;
    const status = statusOf(source);
    return !status.drunk && !status.poisoned;
  });
}
export function abilityPresent(state: GameState, registry: CharacterRegistry, player: Player): boolean {
  return player.alive || registry.get(player.role)?.actsWhileDead === true || hasRetainedAbility(state, registry, player);
}
