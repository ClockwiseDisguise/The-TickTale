import type { DeclarationRegistrationReview } from '../../day/ability-types.js';
import { prepareDeclarationRegistration, type DeclarationRegistration } from '../../day/declaration-review.js';
import type { GameState } from '../../domain/game-state.js';
import type { Player } from '../../domain/player.js';
import type { PluginContext } from '../../plugin/plugin-context.js';
import type { CharacterRegistry } from '../../plugin/plugin-registry.js';
import type { PluginState } from '../../plugin/plugin-state.js';
import { createIdentityRegistrationResolver } from '../../registration/identity-registration.js';
import type { RegistrationContext, RegistrationQuery } from '../../registration/registration-context.js';
import { createRegistrationPlanner } from '../../registration/registration-options.js';
import { createStatusRegistrationResolver } from '../../registration/status-registration.js';
import type { EffectRuntime } from '../../status/effect-runtime.js';
import { findCandidates } from './parsing.js';
import type { ActiveAction, ContextBuilders, ContextRuntime, InternalContextOptions } from './runtime.js';

interface RegistrationServices {
  readonly state: GameState;
  readonly registry: CharacterRegistry;
  readonly pluginStates: ReadonlyMap<number, PluginState>;
  readonly runtime: ContextRuntime;
  readonly effects: Pick<EffectRuntime, 'revision'>;
  readonly defaults: ContextBuilders;
}

interface RegistrationSite {
  readonly seat: number;
  readonly ability: PluginContext['ability'];
  readonly options: InternalContextOptions;
  readonly reactionContexts: ContextBuilders;
  readonly registrationAction: () => ActiveAction;
}

export function createRegistrationService(services: RegistrationServices) {
  const { state, registry, pluginStates, runtime, effects, defaults } = services;
  // Status facts deduplicate across the game, except during a scoped setup reaction.
  const statusResolver = createStatusRegistrationResolver(state, {
    registry, getActionId: runtime.getActionId, ...defaults,
  });
  const authority = () => JSON.stringify([
    effects.revision, state.phase, state.dayNumber, state.players, [...pluginStates], state.ruleState,
    state.retainedAbilities, state.arbitraryDeathNight, state.grantedAbilities, state.silencedAbilities, state.demonHolderSeat,
  ]);

  // Identity answers, prepared plans and declaration reservations belong to this context only.
  function registrationFor(site: RegistrationSite): RegistrationContext {
    const { seat, ability, options, reactionContexts, registrationAction } = site;
    const reservation = options.declarationRegistration;
    const identityResolver = createIdentityRegistrationResolver(state, {
      registry, getActionId: runtime.getActionId, ...reactionContexts, cacheRevision: () => effects.revision,
    });
    const readIdentity: RegistrationContext['identity'] = async (target, reading, purpose, queryOptions) => {
      const originatingAction = registrationAction();
      const query: RegistrationQuery = Object.freeze({
        askerSeat: seat || null, abilityRole: ability.role, abilityInstanceId: ability.instanceId,
        abilityMode: ability.mode, targetSeat: target.seat, reading,
        actionId: originatingAction.id, actionKey: originatingAction.key,
        ...(queryOptions ? { queryId: queryOptions.queryId } : {}),
        ...(queryOptions?.comparedRole ? { comparedRole: queryOptions.comparedRole } : {}),
        ...(purpose ? { purpose } : {}),
      });
      const selected = await reservation?.consume(query);
      if (selected) return selected;
      const parent = runtime.activeAction;
      runtime.activeAction = originatingAction;
      try {
        return await identityResolver(target, reading, seat || null, query);
      } finally {
        runtime.activeAction = parent;
      }
    };

    const plans = createRegistrationPlanner(state, {
      registry, ...reactionContexts, nextPlanId: runtime.nextInformationQueryId, authority,
      source: () => {
        const action = registrationAction();
        return {
          actionId: action.id, actionKey: action.key, askerSeat: seat || null,
          abilityRole: ability.role, abilityInstanceId: ability.instanceId, abilityMode: ability.mode,
        };
      },
    });
    const status = options.setupDependencies?.size
      ? createStatusRegistrationResolver(state, { registry, getActionId: runtime.getActionId, ...reactionContexts })
      : statusResolver;
    return {
      ...plans,
      identity: readIdentity,
      status: target => status(target, seat || null),
      candidates: (filter = {}) => findCandidates(state, filter, readIdentity),
    };
  }

  function prepareDeclarationFor(
    player: Player,
    review: DeclarationRegistrationReview,
  ): Promise<DeclarationRegistration> {
    const { buildContext } = defaults;
    return prepareDeclarationRegistration(state, review, {
      registry, buildContext, context: buildContext(player), actionId: runtime.nextActionId(),
      queryId: runtime.nextDeclarationQueryId(),
      snapshot: () => {
        const { journal: _journal, ...game } = state;
        return { revision: effects.revision, game, memories: [...pluginStates] };
      },
    });
  }

  return { registrationFor, prepareDeclarationFor };
}
