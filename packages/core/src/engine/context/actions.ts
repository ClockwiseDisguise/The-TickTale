import type { ActionPresentationRef } from '../../action/presentation.js';
import type { AbilityRef, DeathIntent, DeathTag } from '../../death/death-intent.js';
import { previewDeath } from '../../death/death-preview.js';
import { findPlayer, type GameState } from '../../domain/game-state.js';
import type { PlayerRef } from '../../domain/player-ref.js';
import { recordGameEvent, type JournalEvent } from '../../journal/index.js';
import type { NightControl } from '../../night/night-control.js';
import { abilityPresent, activeGrantedAbilities } from '../../plugin/ability-presence.js';
import { STORYTELLER_SEAT } from '../../plugin/granted-ability.js';
import type { ActionContext, KillOptions, PluginContext } from '../../plugin/plugin-context.js';
import type { CharacterRegistry } from '../../plugin/plugin-registry.js';
import type { Storyteller } from '../../ports/storyteller.js';
import { createRevivalActions } from '../../revival/revival-actions.js';
import type { EffectIntent } from '../../status/status-effects.js';
import type { ContextFactoryDeps } from '../context.js';
import type { BoundAbility } from './ability.js';
import type { ChoiceSection } from './choices.js';
import type { RoleLifecycle } from './role-lifecycle.js';
import {
  EngineContextError, restoreUses, type ActiveAction, type ContextBuilders, type ContextRuntime, type InternalContextOptions,
} from './runtime.js';

interface ActionSite {
  readonly state: GameState;
  readonly registry: CharacterRegistry;
  readonly runtime: ContextRuntime;
  readonly options: InternalContextOptions;
  readonly deps: Pick<ContextFactoryDeps, 'groupImplicitActions'>;
  readonly roleLifecycle: Pick<RoleLifecycle, 'hasPendingIdentities' | 'flushIdentities'>;
  readonly bound: Pick<BoundAbility, 'current' | 'identity' | 'ability' | 'abilityLineage' | 'interruption' | 'mask' | 'storytellerPolicy'>;
}

/** The current named action is shared by the game. Passive steps and reservations belong to one binding. */
export function createActionScope(site: ActionSite) {
  const { state, registry, runtime, options, deps, roleLifecycle, bound } = site;
  const { current, identity: { seat }, ability, abilityLineage, interruption } = bound;
  let implicitAction: ActiveAction | undefined;
  let reservedActionUsed = false;
  const reservation = options.declarationRegistration;
  const nextPresentation = (): ActionPresentationRef => {
    if (runtime.activeAction) return runtime.allocatePresentation(runtime.activeAction);
    if (!implicitAction) {
      const id = reservation && !reservation.actionKey && !reservedActionUsed ? reservation.actionId : runtime.nextActionId();
      if (id === reservation?.actionId) reservedActionUsed = true;
      implicitAction = { id, key: 'passive', groupId: options.groupId ?? id, nextStep: 0 };
      runtime.registerAction(implicitAction);
    }
    return runtime.allocatePresentation(implicitAction);
  };

  function registrationAction(): ActiveAction {
    // The first passive read reserves its own step even if no fact needs to be emitted.
    if (!runtime.activeAction && !implicitAction) nextPresentation();
    return runtime.activeAction ?? implicitAction!;
  }

  const emitTruth = (event: JournalEvent, presentation = nextPresentation()) => recordGameEvent(state, {
    audience: { kind: 'truth' },
    ...(bound.mask || bound.storytellerPolicy || registry.get(ability.role)?.storytellerGrants
      || registry.get(ability.role)?.maskGrants ? { privateAbility: true } : {}),
    ...(seat > 0 ? { actorSeat: seat } : {}),
    actionId: presentation.actionId, presentation,
    event,
  });

  const action: ActionContext = {
    get id() { return runtime.getActionId(); },
    async run(key, operation, runOptions) {
      const parent = runtime.activeAction;
      const parentInterrupted = interruption.value;
      interruption.value = false;
      const parentActionId = runOptions?.parentActionId ?? parent?.id;
      const id = reservation?.actionKey === key && !reservedActionUsed ? reservation.actionId : runtime.nextActionId();
      if (id === reservation?.actionId) reservedActionUsed = true;
      // Only an opted-in timeline combines a hook's initial question and its named actions.
      const implicitGroup = deps.groupImplicitActions ? implicitAction?.groupId : undefined;
      const created: ActiveAction = { id, key, ...(parentActionId ? { parentActionId } : {}),
        groupId: (parentActionId ? runtime.findAction(parentActionId)?.groupId : undefined) ?? parent?.groupId
          ?? options.groupId ?? implicitGroup ?? id, nextStep: 0 };
      runtime.activeAction = created;
      runtime.registerAction(created);
      try {
        emitTruth({
          type: 'action.started',
          abilityKey: key,
          role: ability.role,
          sourceRole: current?.role ?? ability.role,
          abilityLineage: [...abilityLineage],
          abilityInstanceId: ability.instanceId,
          mode: ability.mode,
          ...(parentActionId ? { parentActionId } : {}),
        });
        const result = await operation();
        if (!parent && roleLifecycle.hasPendingIdentities()) await roleLifecycle.flushIdentities();
        return result;
      } finally {
        runtime.activeAction = parent;
        interruption.value = parentInterrupted;
      }
    },
    resolve(result) {
      emitTruth({
        type: 'action.resolved',
        abilityKey: runtime.activeAction?.key ?? 'passive',
        role: ability.role,
        ...result,
      });
    },
    state(change) {
      if (seat === STORYTELLER_SEAT) return;
      emitTruth({
        type: 'privateState.changed',
        ownerSeat: seat,
        role: ability.role,
        ...change,
      });
    },
    rule(rule) {
      emitTruth({...rule, abilityKey: runtime.activeAction?.key ?? 'passive', role: ability.role,
        ...(rule.type === 'information.rulingRecorded' ? { abilityInstanceId: ability.instanceId } : {})});
    },
  };

  const attack: PluginContext['attack'] = {
    record(declaration) {
      const currentAction = runtime.activeAction;
      if (!currentAction || state.phase !== 'night') throw new EngineContextError('Attacks require an active night action');
      if (new Set(declaration.targets).size !== declaration.targets.length
        || declaration.targets.some(target => !findPlayer(state, target))) throw new EngineContextError('Invalid attack targets');
      emitTruth({
        type: 'attack.declared', abilityKey: currentAction.key, role: ability.role, abilityInstanceId: ability.instanceId,
        sourceRole: current?.role ?? ability.role, mode: ability.mode, abilityLineage: [...abilityLineage],
        livingDemonSeats: state.players.filter(player => player.alive && registry.get(player.role)?.team === 'demon')
          .map(player => player.seat),
        batchId: currentAction.id, night: state.dayNumber + 1, kind: declaration.kind, targets: [...declaration.targets],
        ...(declaration.selectedRole ? { selectedRole: declaration.selectedRole } : {}),
      });
    },
  };
  return { action, attack, nextPresentation, emitTruth, registrationAction };
}

export type ActionScope = ReturnType<typeof createActionScope>;

interface LifeSite extends Pick<ContextFactoryDeps, 'state' | 'registry' | 'pluginStates' | 'deathResolver'> {
  readonly runtime: Pick<ContextRuntime, 'getActionId' | 'findAction' | 'allocatePresentation'>;
  readonly night: NightControl;
  readonly bound: Pick<BoundAbility, 'identity' | 'rootInstance' | 'ability' | 'plugin' | 'interruption'>;
  readonly options: InternalContextOptions;
  readonly reactionContexts: ContextBuilders;
  readonly effectImmune: (intent: EffectIntent) => boolean;
  readonly decide: Storyteller['decide'];
  readonly nextPresentation: () => ActionPresentationRef;
  readonly intercept: ChoiceSection['intercept'];
}

function buildNightDeathPolicy(
  site: LifeSite, submitDeath: (intent: DeathIntent) => ReturnType<PluginContext['kill']>,
): PluginContext['nightDeathPolicy'] {
  const { state, runtime, decide, nextPresentation, bound: { identity, ability } } = site;

  async function resolveArbitraryDeaths(): Promise<void> {
    const policy = state.arbitraryDeathSource;
    if (state.phase !== 'night' || state.status === 'ended' || state.arbitraryDeathNight !== state.dayNumber + 1
      || !policy || policy.extraDeathsResolved) return;
    const candidates = state.players.filter(player => player.alive).map(({ seat }) => ({ seat, alive: true }));
    const sourceSeat = policy.seat === STORYTELLER_SEAT ? null : policy.seat;
    // Reserve before opening the decision. A confirmed empty selection also settles this night.
    policy.extraDeathsResolved = true;
    if (!candidates.length) return;
    const chosen = await decide({
      type: 'choosePlayer', prompt: '请按顺序选择今晚额外死亡的玩家，也可以不选。',
      presentation: policy.presentation,
      ...(sourceSeat === null ? {} : { actorSeat: sourceSeat }), roleId: policy.role,
      candidates, count: { min: 0, max: candidates.length },
    }).catch(error => {
      delete policy.extraDeathsResolved;
      throw error;
    });
    // The resolver may run in a different Demon's context. Attribute the private
    // decision to its origin, including an explicit choice of no extra deaths.
    recordGameEvent(state, {
      audience: { kind: 'truth' }, ...(sourceSeat === null ? {} : { actorSeat: sourceSeat }),
      event: { type: 'ruling.made', abilityKey: 'extraDeaths', role: policy.role,
        rule: 'choosePlayer', answer: chosen.map(target => target.seat) },
    });
    // The death has its own journal entry, but remains a step of the originating action.
    const origin = policy.presentation && runtime.findAction(policy.presentation.actionId);
    for (const target of chosen) {
      await submitDeath({ target, source: policy.instanceId as AbilityRef, sourceSeat, tags: [],
        presentation: origin ? runtime.allocatePresentation(origin) : policy.presentation });
    }
  }

  return {
    activate: async () => {
      const nightNumber = state.dayNumber + 1;
      if (state.phase !== 'night' || ability.mode !== 'actual' || state.arbitraryDeathNight === nightNumber) return;
      // The first creation owns the ruling even if its source changes role or another Demon is created.
      state.arbitraryDeathNight = nightNumber;
      state.arbitraryDeathSource = {
        seat: identity.seat, role: ability.role, instanceId: identity.instanceId, presentation: nextPresentation(),
      };
    },
    resolve: resolveArbitraryDeaths,
  };
}

function buildRevival(site: LifeSite): PluginContext['revive'] {
  const { state, registry, runtime, pluginStates, reactionContexts, night } = site;
  const revival = createRevivalActions(state, {
    getActionId: runtime.getActionId,
    onRevived: async (seat) => {
      restoreUses(pluginStates.get(seat));
      const player = findPlayer(state, seat)!;
      const initialVotes = registry.get(player.role)?.dayAbilities?.startingVotes;
      if (initialVotes !== undefined) player.votes = initialVotes;
      const revived = reactionContexts.buildContext(player);
      await registry.get(player.role)?.hooks.onRevived?.(revived);
      const plans = registry.get(player.role)?.hooks.onNightSchedule?.({
        character: revived.character, self: revived.self, players: revived.players, state: revived.state, ability: revived.ability,
        nightNumber: state.dayNumber + 1, revived: true,
      });
      night.awaken({ seat, alive: true }, { revived: true, ...(plans ? { plans } : {}) });
    },
  });
  return target => revival.revive(target);
}

export function buildLifeSection(site: LifeSite) {
  const { state, registry, options, deathResolver, reactionContexts, effectImmune, bound, nextPresentation, intercept } = site;
  const { identity, rootInstance, ability, plugin, interruption } = bound;
  const { seat, role } = identity;
  const source = identity.instanceId as unknown as AbilityRef;
  const sourceSeat = seat === STORYTELLER_SEAT ? null : seat;
  const hostTags = options.tags ?? [];
  const submitDeath = (intent: DeathIntent) => options.setupDependencies?.size
    ? deathResolver.submit(intent, reactionContexts) : deathResolver.submit(intent);

  const currentTarget = (target: PlayerRef): PlayerRef => {
    const found = findPlayer(state, target.seat);
    if (!found) throw new EngineContextError(`no player occupies seat ${target.seat}`);
    return Object.freeze({ seat: found.seat, alive: found.alive });
  };

  const preview: PluginContext['preview'] = Object.freeze({
    identityMayRegister: (target: PlayerRef) => {
      const player = findPlayer(state, target.seat);
      if (!player) return false;
      if (abilityPresent(state, registry, player) && !!registry.get(player.role)?.hooks.onIdentityRegistration) return true;
      return activeGrantedAbilities(state, registry, { seat: player.seat }).some(grant => !!registry.get(grant.role)?.hooks.onIdentityRegistration);
    },
    effect: (target: PlayerRef, kind: 'drunk' | 'poisoned') => ({ protected: effectImmune({
      target: currentTarget(target), kind, source: identity, tags: plugin.team === 'demon' ? ['demon-ability'] : [],
    }) }),
    death: async (target: PlayerRef, killOptions?: KillOptions) => {
      const intent = { target: currentTarget(target), source, sourceSeat: killOptions?.sourceSeat ?? sourceSeat,
        ...(killOptions?.demonEffect ? { demonEffect: true } : {}),
        tags: [...new Set<DeathTag>([...hostTags, ...(killOptions?.tags ?? [])])] };
      return previewDeath(state, { registry, ...reactionContexts }, intent);
    },
  });

  const kill = async (target: PlayerRef, killOptions?: KillOptions, deferReactions?: DeathIntent['deferReactions']) => {
    if (!killOptions?.tags?.includes('pierce') && !hostTags.includes('pierce')
      && (interruption.value || await intercept([target], killOptions?.sourceSeat ?? seat, 'effect'))) {
      return { actuallyDied: [], preventedBy: [], chainTriggered: [] };
    }
    const presentation = nextPresentation();
    const tags = [
      ...new Set<DeathTag>([...(killOptions?.delegatedAttack ? [] : hostTags), ...(killOptions?.tags ?? [])]),
    ];
    return submitDeath({
      presentation,
      ...(deferReactions ? { deferReactions } : {}),
      ...(killOptions?.replaceLethal ? { replaceLethal: killOptions.replaceLethal } : {}),
      ...(killOptions?.secret ? { secret: true } : {}),
      ...(killOptions?.beforeLethal ? { beforeLethal: killOptions.beforeLethal } : {}),
      ...(killOptions?.onDeathCommitted ? { onDeathCommitted: killOptions.onDeathCommitted } : {}),
      ...(killOptions?.concealWhileActive ? { secret: true, secretBy: { seat, role, instance: rootInstance } } : {}),
      ...(killOptions?.demonEffect ? { demonEffect: true } : {}),
      target,
      actionId: presentation.actionId,
      ...(killOptions?.originActionId ? { originActionId: killOptions.originActionId } : {}),
      ...(killOptions?.hostSeat !== undefined ? { hostSeat: killOptions.hostSeat } : {}),
      source,
      sourceRole: ability.role,
      sourceSeat: killOptions?.sourceSeat ?? sourceSeat,
      tags,
    });
  };
  return {
    nightDeathPolicy: buildNightDeathPolicy(site, submitDeath),
    preview, kill, revive: buildRevival(site),
    async killTogether(targets: readonly PlayerRef[]) {
      // Resolve protection for the entire group while the other targets are still alive.
      // A prevented hit skips beforeLethal, so resume the remaining hits on return.
      const pending = [...new Map(targets.map(target => [target.seat, target])).values()];
      const reactions: Array<() => Promise<void>> = [];
      let died = false;
      const resolveRemaining = async (): Promise<void> => {
        while (pending.length) {
          const result = await kill(pending.pop()!, { beforeLethal: resolveRemaining }, react => reactions.push(react));
          if (result.actuallyDied.length) died = true;
        }
      };
      await resolveRemaining();
      for (const react of reactions) await react();
      return died;
    },
  };
}
