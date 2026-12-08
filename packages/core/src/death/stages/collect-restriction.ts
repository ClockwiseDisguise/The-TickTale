import { abilityPresent, activeGrantedAbilities } from '../../plugin/ability-presence.js';
import { STORYTELLER_SEAT } from '../../plugin/granted-ability.js';
import { findPlayer } from '../../domain/game-state.js';
import type { GameState } from '../../domain/game-state.js';
import type { DeathIntent } from '../death-intent.js';
import type { PreventedDeath } from '../death-outcome.js';
import type { DeathResolverDeps } from '../death-resolver.js';

/** Ability restrictions precede protection and are shared by preview and settlement. */
export async function collectDeathRestrictions(state: GameState, deps: DeathResolverDeps, intent: DeathIntent): Promise<readonly PreventedDeath[]> {
  const result: PreventedDeath[] = [];
  for (const player of state.players.filter(player => abilityPresent(state, deps.registry, player))) {
    const restriction = deps.registry.get(player.role)?.hooks.passive?.suppressDeath;
    if (restriction && await restriction(await deps.buildContext(player), intent, state.phase)) {
      result.push({ player: { seat: player.seat, alive: player.alive }, plugin: player.role });
    }
  }
  if (deps.buildGrantedContext) {
    for (const grant of activeGrantedAbilities(state, deps.registry)) {
      const restriction = deps.registry.get(grant.role)?.hooks.passive?.suppressDeath;
      if (restriction && await restriction(await deps.buildGrantedContext(grant), intent, state.phase)) {
        const alive = grant.seat === STORYTELLER_SEAT ? true : (findPlayer(state, grant.seat)?.alive ?? false);
        result.push({ player: { seat: grant.seat, alive }, plugin: grant.role });
      }
    }
  }
  return result;
}
