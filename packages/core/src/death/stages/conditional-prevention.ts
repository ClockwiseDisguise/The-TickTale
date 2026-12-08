import type { GameState } from '../../domain/game-state.js';
import type { DeathIntent } from '../death-intent.js';
import type { DeathResolverDeps } from '../death-resolver.js';
import type { PreventedDeath } from '../death-outcome.js';
import { activeAbilityBindings } from '../../plugin/ability-presence.js';

export async function conditionalPrevention(state: GameState, deps: DeathResolverDeps, intent: DeathIntent): Promise<PreventedDeath | null> {
  for (const entry of activeAbilityBindings(state, deps.registry, deps)) {
    const hook = entry.plugin.hooks.onPreventDeath;
    if (hook && await hook(await entry.buildContext(), intent, state.phase)) {
      return { player: { seat: entry.seat, alive: entry.alive }, plugin: entry.role };
    }
  }
  return null;
}
