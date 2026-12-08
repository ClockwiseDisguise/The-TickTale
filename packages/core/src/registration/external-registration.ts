import type { GameState } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import type { PlayerRef } from '../domain/player-ref.js';
import { activeAbilityBindings } from '../plugin/ability-presence.js';
import type { GrantedAbility } from '../plugin/granted-ability.js';
import type { IdentityRegistrationEvent } from '../plugin/hooks.js';
import type { PluginContext } from '../plugin/plugin-context.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import type { RegisteredIdentity } from './registration-context.js';

interface ExternalRegistrationDeps {
  readonly registry: CharacterRegistry;
  readonly buildContext: (player: Player) => PluginContext | Promise<PluginContext>;
  readonly buildGrantedContext?: (grant: GrantedAbility) => PluginContext | Promise<PluginContext>;
}

/** Pure projections shared by direct registration and candidate enumeration. */
export async function applyExternalRegistration(
  state: GameState, deps: ExternalRegistrationDeps, target: PlayerRef,
  event: IdentityRegistrationEvent, identity: RegisteredIdentity,
): Promise<RegisteredIdentity> {
  let current = identity;
  for (const entry of activeAbilityBindings(state, deps.registry, deps)) {
    const project = entry.plugin.hooks.passive?.externalIdentityRegistration;
    if (project) current = await project(await entry.buildContext(), target, event, current);
  }
  return current;
}
