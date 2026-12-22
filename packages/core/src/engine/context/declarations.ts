import type { GameState } from '../../domain/game-state.js';
import type { Player } from '../../domain/player.js';
import type { CharacterRegistry } from '../../plugin/plugin-registry.js';
import type { PluginContext } from '../../plugin/plugin-context.js';
import type { PluginState } from '../../plugin/plugin-state.js';
import { prepareDeclarationRegistration, type DeclarationRegistration } from '../../day/declaration-review.js';
import type { DeclarationRegistrationReview } from '../../day/ability-types.js';
import type { EffectRuntime } from '../../status/effect-runtime.js';
import type { ContextRuntime } from './runtime.js';

export interface DeclarationPreparationSite {
  readonly state: GameState;
  readonly registry: CharacterRegistry;
  readonly pluginStates: ReadonlyMap<number, PluginState>;
  readonly runtime: ContextRuntime;
  readonly effects: EffectRuntime;
  readonly buildContext: (player: Player) => PluginContext;
}

export function prepareDeclarationFor(
  player: Player,
  review: DeclarationRegistrationReview,
  site: DeclarationPreparationSite,
): Promise<DeclarationRegistration> {
  const { state, registry, pluginStates, runtime, effects, buildContext } = site;
  return prepareDeclarationRegistration(state, review, {
    registry, buildContext, context: buildContext(player), actionId: runtime.nextActionId(),
    queryId: runtime.nextDeclarationQueryId(),
    snapshot: () => {
      const { journal: _journal, ...game } = state;
      return { revision: effects.revision, game, memories: [...pluginStates] };
    },
  });
}
