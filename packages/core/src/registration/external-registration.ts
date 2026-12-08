import type { GameState } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import type { PlayerRef } from '../domain/player-ref.js';
import { abilityPresent, activeGrantedAbilities } from '../plugin/ability-presence.js';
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
  for (const player of state.players) {
    const project = deps.registry.get(player.role)?.hooks.passive?.externalIdentityRegistration;
    if (project && abilityPresent(state, deps.registry, player)) {
      current = await project(await deps.buildContext(player), target, event, current);
    }
  }
  if (deps.buildGrantedContext) for (const grant of activeGrantedAbilities(state, deps.registry)) {
    const project = deps.registry.get(grant.role)?.hooks.passive?.externalIdentityRegistration;
    if (project) current = await project(await deps.buildGrantedContext(grant), target, event, current);
  }
  return current;
}
