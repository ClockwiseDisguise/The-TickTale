import { activeAbilityBindings } from '../../plugin/ability-presence.js';
import type { GameState } from '../../domain/game-state.js';
import type { DeathIntent } from '../death-intent.js';
import type { PreventedDeath } from '../death-outcome.js';
import type { DeathResolverDeps } from '../death-resolver.js';

/** Ability restrictions precede protection and are shared by preview and settlement. */
export async function collectDeathRestrictions(state: GameState, deps: DeathResolverDeps, intent: DeathIntent): Promise<readonly PreventedDeath[]> {
  const result: PreventedDeath[] = [];
  for (const entry of activeAbilityBindings(state, deps.registry, deps)) {
    const restriction = entry.plugin.hooks.passive?.suppressDeath;
    if (restriction && await restriction(await entry.buildContext(), intent, state.phase)) {
      result.push({ player: { seat: entry.seat, alive: entry.alive }, plugin: entry.role });
    }
  }
  return result;
}
