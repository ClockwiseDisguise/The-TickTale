import type { GameState } from '../domain/game-state.js';
import { enabledRules } from '../plugin/table-abilities.js';
import { findPlayer } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import { gameInformationSchema, recordGameEvent, type GameInformation } from '../journal/index.js';
import { abilityPresent, activeGrantedAbilities } from '../plugin/ability-presence.js';
import type { GrantedAbility } from '../plugin/granted-ability.js';
import type { PluginContext } from '../plugin/plugin-context.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import type { Storyteller } from '../ports/storyteller.js';
import type { StorytellerQuestion } from '../storyteller/decision-point.js';
import type { InformationDelivery, SystemNightPlan, SystemPlanView } from './system-ability.js';

interface SystemRuntimeDeps {
  readonly markRecipientWake?: (seat: number) => void;
  readonly allowsInformation?: (seat: number, message: GameInformation) => boolean;
  readonly random: import('../ports/random-source.js').RandomSource;
  readonly state: GameState;
  readonly registry: CharacterRegistry;
  readonly buildContext: (player: Player) => PluginContext;
  readonly buildGrantedContext?: (grant: GrantedAbility) => PluginContext;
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
      recognizeSmallGames: enabledRules(state, registry).some(rule => rule.recognizeSmallGames),
        allowsBluffs: seat => {
          const player = findPlayer(state, seat);
          return !!player && registry.get(player.role)?.recognition?.bluffs !== false;
        },
      requests: structuredClone(state.systemRequests ?? []),
      nightNumber: state.dayNumber + 1,
      players: context.players,
      scriptRoles: context.scriptRoles.map(role => ({ ...role, name: role.id })),
      contexts: [
        ...state.players.filter(player => abilityPresent(state, registry, player)).map(player => {
          const own = buildContext(player);
          return { self: own.self, players: own.players, state: own.state, ability: own.ability };
        }),
        ...(deps.buildGrantedContext ? activeGrantedAbilities(state, registry).map(grant => {
          const own = deps.buildGrantedContext!(grant);
          return { self: own.self, players: own.players, state: own.state, ability: own.ability };
        }) : []),
      ],
    };
  }

  async function run(systemId: string, plan: SystemNightPlan, groupId: string): Promise<void> {
    const deliveryKey = plan.deliveryKey && `${state.dayNumber + 1}:${systemId}:${plan.deliveryKey}`;
    if (deliveryKey && state.systemDeliveries?.includes(deliveryKey)) return;
    let delivered = false;
    // Both audiences run their own projection. Only the shared suppression
    // notice is acknowledged once, never the actual deliveries.
    let noticeKey: string | undefined;
    function suppressed(role: string, notify?: (sourceRole: string) => void) {
      if (!notify) return;
      const key = `${state.dayNumber + 1}:${systemId}:suppressed:${plan.key}:${role}`;
      if (state.systemDeliveries?.includes(key)) return;
      notify(role);
      noticeKey = key;
    }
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
      allowsBluffs: seat => {
        const player = findPlayer(state, seat);
        return !!player && registry.get(player.role)?.recognition?.bluffs !== false;
      },
      nightNumber: snapshot.nightNumber,
      players: snapshot.players,
      scriptRoles: snapshot.scriptRoles,
      recognition: (plan, onSuppressed) => {
        let projected = structuredClone(plan);
        for (const player of state.players) {
          if (!abilityPresent(state, registry, player)) continue;
          const project = registry.get(player.role)?.recognition?.project;
          if (!project) continue;
          const result = project(buildContext(player), projected);
          if (!result) { suppressed(player.role, onSuppressed); return undefined; }
          projected = { ...structuredClone(result), recipientSeats: plan.recipientSeats };
        }
        if (deps.buildGrantedContext) {
          for (const grant of activeGrantedAbilities(state, registry)) {
            const project = registry.get(grant.role)?.recognition?.project;
            if (!project) continue;
            const result = project(deps.buildGrantedContext(grant), projected);
            if (!result) { suppressed(grant.role, onSuppressed); return undefined; }
            projected = { ...structuredClone(result), recipientSeats: plan.recipientSeats };
          }
        }
        return projected;
      },
      random: deps.random,
      storyteller: { decide: decide as Storyteller['decide'] },
      inform: async (recipientSeats, message) => {
        const requested = [...new Set(recipientSeats)];
        if (!requested.length || requested.some(seat => !findPlayer(state, seat))) {
          throw new Error('invalid system information recipients');
        }
        const actualMessage = gameInformationSchema.parse(message);
        const recipients = requested.filter(seat => deps.allowsInformation?.(seat, actualMessage) !== false);
        if (!recipients.length) return;
        const delivery = { batchId: `${actionId}:delivery:${++batch}`, recipientSeats: recipients };
        await deps.beforeInformation?.(recipients[0]!, actualMessage, actionId, delivery);
        delivered = true;
        for (const recipientSeat of recipients) {
          deps.markRecipientWake?.(recipientSeat);
          recordGameEvent(state, {
            audience: { kind: 'seat', seat: recipientSeat }, actionId, presentation: presentation(),
            event: { type: 'information.received', recipientSeat, channel: 'setup', actualMessage },
          });
        }
      },
    });

    if (noticeKey) (state.systemDeliveries ??= []).push(noticeKey);
    if (deliveryKey && delivered) (state.systemDeliveries ??= []).push(deliveryKey);
    recordGameEvent(state, {
      audience: { kind: 'truth' }, actionId, actorSeat: plan.actorSeat, presentation: presentation(),
      event: { type: 'action.resolved', abilityKey: plan.key, role: systemId, outcome: 'effective' },
    });
  }

  return { view, run };
}
