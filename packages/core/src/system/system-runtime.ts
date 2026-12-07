import type { GameState } from '../domain/game-state.js';
import { findPlayer } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import { gameInformationSchema, recordGameEvent, type GameInformation } from '../journal/index.js';
import { abilityPresent } from '../plugin/ability-presence.js';
import type { PluginContext } from '../plugin/plugin-context.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import type { Storyteller } from '../ports/storyteller.js';
import type { StorytellerQuestion } from '../storyteller/decision-point.js';
import type { InformationDelivery, SystemNightPlan, SystemPlanView } from './system-ability.js';

interface SystemRuntimeDeps {
  readonly random: import('../ports/random-source.js').RandomSource;
  readonly state: GameState;
  readonly registry: CharacterRegistry;
  readonly buildContext: (player: Player) => PluginContext;
  readonly nextActionId: () => string;
  readonly decide: (question: StorytellerQuestion) => Promise<unknown>;
  readonly beforeInformation?: (seat: number, message: GameInformation, actionId: string, delivery: InformationDelivery) => Promise<void>;
}

/** Shares decisions and delivery with role actions while retaining system ownership. */
export function createSystemRuntime(deps: SystemRuntimeDeps) {
  const { state, registry, buildContext } = deps;

  function view(): SystemPlanView {
    const context = buildContext(state.players[0]!);
    return {
      requests: structuredClone(state.systemRequests ?? []),
      nightNumber: state.dayNumber + 1,
      players: context.players,
      scriptRoles: context.scriptRoles.map(role => ({ ...role, name: role.id })),
      contexts: state.players.filter(player => abilityPresent(state, registry, player)).map(player => {
        const own = buildContext(player);
        return { self: own.self, players: own.players, state: own.state, ability: own.ability };
      }),
    };
  }

  async function run(systemId: string, plan: SystemNightPlan, groupId: string): Promise<void> {
    const deliveryKey = plan.deliveryKey && `${state.dayNumber + 1}:${systemId}:${plan.deliveryKey}`;
    if (deliveryKey && state.systemDeliveries?.includes(deliveryKey)) return;
    let delivered = false;
    const actionId = deps.nextActionId();
    let stepIndex = 0;
    let batch = 0;
    const presentation = () => ({ actionId, groupId, stepIndex: stepIndex++ });
    recordGameEvent(state, {
      audience: { kind: 'truth' }, actionId, actorSeat: plan.actorSeat, presentation: presentation(),
      event: { type: 'action.started', abilityKey: plan.key, role: systemId, mode: 'actual', system: true },
    });

    const decide = async (question: StorytellerQuestion) => deps.decide({
      ...question, actorSeat: plan.actorSeat, roleId: systemId, systemId, presentation: presentation(),
    });
    const snapshot = view();
    await plan.run({
      nightNumber: snapshot.nightNumber,
      players: snapshot.players,
      scriptRoles: snapshot.scriptRoles,
      recognition: plan => {
        let projected = structuredClone(plan);
        for (const player of state.players) {
          if (!abilityPresent(state, registry, player)) continue;
          const project = registry.get(player.role)?.recognition?.project;
          if (!project) continue;
          const result = project(buildContext(player), projected);
          if (!result) return undefined;
          projected = { ...structuredClone(result), recipientSeats: plan.recipientSeats };
        }
        return projected;
      },
      random: deps.random,
      storyteller: { decide: decide as Storyteller['decide'] },
      inform: async (recipientSeats, message) => {
        const recipients = [...new Set(recipientSeats)];
        if (!recipients.length || recipients.some(seat => !findPlayer(state, seat))) {
          throw new Error('invalid system information recipients');
        }
        const actualMessage = gameInformationSchema.parse(message);
        const delivery = { batchId: `${actionId}:delivery:${++batch}`, recipientSeats: recipients };
        await deps.beforeInformation?.(recipients[0]!, actualMessage, actionId, delivery);
        delivered = true;
        for (const recipientSeat of recipients) {
          recordGameEvent(state, {
            audience: { kind: 'seat', seat: recipientSeat }, actionId, presentation: presentation(),
            event: { type: 'information.received', recipientSeat, channel: 'setup', actualMessage },
          });
        }
      },
    });

    if (deliveryKey && delivered) (state.systemDeliveries ??= []).push(deliveryKey);
    recordGameEvent(state, {
      audience: { kind: 'truth' }, actionId, actorSeat: plan.actorSeat, presentation: presentation(),
      event: { type: 'action.resolved', abilityKey: plan.key, role: systemId, outcome: 'effective' },
    });
  }

  return { view, run };
}
