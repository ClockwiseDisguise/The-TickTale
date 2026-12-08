import { findPlayer } from '../../domain/game-state.js';
import type { GameState } from '../../domain/game-state.js';
import type { DeathIntent } from '../death-intent.js';
import type { DeathResolverDeps } from '../death-resolver.js';
import type { PreventedDeath } from '../death-outcome.js';
import { abilityPresent, activeGrantedAbilities } from '../../plugin/ability-presence.js';
import { STORYTELLER_SEAT } from '../../plugin/granted-ability.js';

export async function conditionalPrevention(state: GameState, deps: DeathResolverDeps, intent: DeathIntent): Promise<PreventedDeath | null> {
  for (const player of state.players.filter(player => abilityPresent(state, deps.registry, player))) {
    const hook = deps.registry.get(player.role)?.hooks.onPreventDeath;
    if (hook && await hook(await deps.buildContext(player), intent, state.phase)) {
      return { player: { seat: player.seat, alive: player.alive }, plugin: player.role };
    }
  }
  if (deps.buildGrantedContext) {
    for (const grant of activeGrantedAbilities(state, deps.registry)) {
      const hook = deps.registry.get(grant.role)?.hooks.onPreventDeath;
      if (hook && await hook(await deps.buildGrantedContext(grant), intent, state.phase)) {
        const alive = grant.seat === STORYTELLER_SEAT ? true : (findPlayer(state, grant.seat)?.alive ?? false);
        return { player: { seat: grant.seat, alive }, plugin: grant.role };
      }
    }
  }
  return null;
}
