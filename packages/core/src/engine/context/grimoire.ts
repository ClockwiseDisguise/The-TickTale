import type { DecisionGateway } from '../../ports/decision-gateway.js';
import type { PluginContext, SelfPlayerRef } from '../../plugin/plugin-context.js';
import type { CharacterPlugin } from '../../plugin/character-plugin.js';
import type { CharacterRegistry } from '../../plugin/plugin-registry.js';
import type { GameState } from '../../domain/game-state.js';
import type { Player } from '../../domain/player.js';
import { abilityPresent } from '../../plugin/ability-presence.js';
import { grimoirePerceptions, parseGrimoireAnswer } from '../../plugin/grimoire.js';
import type {
  GrimoireForm,
  GrimoireSeat,
} from '../../storyteller/decision-point.js';
import type { ContextRuntime } from './runtime.js';

export interface GrimoireDecisionSite {
  readonly form: GrimoireForm;
  readonly attributed: object;
  readonly gateway: DecisionGateway;
  readonly registry: CharacterRegistry;
  readonly state: GameState;
  readonly plugin: CharacterPlugin | undefined;
  readonly ability: PluginContext['ability'];
  readonly mode: 'actual' | 'simulated';
  readonly self: SelfPlayerRef;
  readonly runtime: ContextRuntime;
  readonly buildContext: (player: Player) => PluginContext;
  readonly getContext: () => PluginContext;
}

export function openGrimoireDecision(site: GrimoireDecisionSite): Promise<unknown> {
  const { form: requestedForm, attributed, gateway, registry, state, plugin, ability, mode, self, runtime, buildContext, getContext } = site;
  const perceptionRoles = grimoirePerceptions(registry, requestedForm.roles);
  const form = { ...requestedForm, perceptionRoles, perceivedRoles: [...new Set(Object.values(perceptionRoles).flat())] };
  const valid = () => plugin?.grimoire?.access === true && ability.active && mode === 'actual';
  return gateway.open({ kind: 'storyteller', id: runtime.nextDecisionId(),
    question: { ...attributed, form },
    parse: answer => parseGrimoireAnswer(form, answer),
    grimoireCapability: { valid, project: rows => {
      if (!valid()) return undefined;
      let projected: readonly GrimoireSeat[] = structuredClone(rows);
      for (const owner of state.players) {
        const project = registry.get(owner.role)?.grimoire?.project;
        if (!project || !abilityPresent(state, registry, owner)) continue;
        const context = buildContext(owner);
        const next = project({ self: context.self, players: context.players, state: context.state, ability: context.ability }, { observer: self.seat, players: projected });
        if (!next) return undefined;
        projected = structuredClone(next);
      }
      return getContext().interactions.projectGrimoire({ observer: self.seat, abilityRole: ability.role, players: projected });
    }},
  });
}
