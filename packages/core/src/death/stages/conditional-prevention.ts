import type { GameState } from '../../domain/game-state.js';
import type { DeathIntent } from '../death-intent.js';
import type { DeathResolverDeps } from '../death-resolver.js';
import type { PreventedDeath } from '../death-outcome.js';

export async function conditionalPrevention(state: GameState, deps: DeathResolverDeps, intent: DeathIntent): Promise<PreventedDeath | null> {
  for (const player of state.players.filter(player => player.alive)) {
    const hook = deps.registry.get(player.role)?.hooks.onPreventDeath;
    if (hook && await hook(await deps.buildContext(player), intent, state.phase)) {
      return { player: { seat: player.seat, alive: player.alive }, plugin: player.role };
    }
  }
  return null;
}
