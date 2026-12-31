import { createSetupWaitGraph } from '../setup-waits.js';
import { tableAlignments } from '../../plugin/table-abilities.js';
import { STORYTELLER_SEAT, type GrantedAbility } from '../../plugin/granted-ability.js';
import { findPlayer, type GameState } from '../../domain/game-state.js';
import type { Alignment } from '../../domain/alignment.js';
import type { Player } from '../../domain/player.js';
import type { PlayerRef } from '../../domain/player-ref.js';
import {
  abilityPresent,
  activeAbilityBindings,
  abilitySilencingSources,
} from '../../plugin/ability-presence.js';
import { recordGameEvent } from '../../journal/index.js';
import type { GameInformation } from '../../journal/index.js';
import { roleChangePolicyContext } from '../../interactions/context.js';
import type { CharacterRegistry } from '../../plugin/plugin-registry.js';
import type { PluginState } from '../../plugin/plugin-state.js';
import type { PluginContext } from '../../plugin/plugin-context.js';
import type { AbilityLostReason, StatusChangedEvent } from '../../plugin/hooks.js';
import type { NightControl } from '../../night/night-control.js';
import type { PlayerKnownIdentity } from '../../view/player-view.js';
import {
  applyRoleChanges,
  planRoleChanges,
  projectRoleState,
  validateRoleChanges,
  RoleChangeError,
  type PlannedMutation,
  type RoleBatchOptions,
  type RoleMutation,
} from '../../rules/role-change.js';
import { abilityIdentityFor, type EffectRuntime } from '../../status/effect-runtime.js';
import type { AbilityIdentity, AbilityInstanceId } from '../../status/status-effects.js';
import type { ContextFactoryDeps } from '../context.js';
import {
  EngineContextError, type ContextBuilders, type ContextRuntime, type InternalContextOptions,
} from './runtime.js';

export interface PreviewRuntime {
  projectRelease(source: AbilityIdentity): void;
  finishRoleCleanup(change: PlannedMutation): void;
  buildContext(player: Player, options?: InternalContextOptions): PluginContext;
  buildGrantedContext?(grant: GrantedAbility, options?: InternalContextOptions): PluginContext;
}

export interface RoleLifecycleDeps {
  readonly state: GameState;
  readonly registry: CharacterRegistry;
  readonly pluginStates: ReadonlyMap<number, PluginState>;
  readonly deps: Pick<ContextFactoryDeps, 'inDeal' | 'inPreSetup' | 'onIdentityKnown' | 'beforeInformation' | 'activeNightControl'>;
  readonly onRoleChanged?: (seat: number, known: PlayerKnownIdentity) => void;
  readonly runtime: ContextRuntime;
  readonly effects: Pick<EffectRuntime, 'release'>;
  readonly scopedStatus: (options?: InternalContextOptions) => ((event: StatusChangedEvent) => Promise<void>) | undefined;
  readonly buildContext: (player: Player, options?: InternalContextOptions) => PluginContext;
  readonly contextBuilders: (options?: InternalContextOptions) => ContextBuilders;
  readonly revokeGrantedAbility: (id: AbilityInstanceId, reason?: AbilityLostReason, options?: InternalContextOptions) => Promise<void>;
  readonly createPreviewRuntime: (overrides: { state: GameState; pluginStates: ReadonlyMap<number, PluginState> }) => PreviewRuntime;
}

export interface RoleLifecycle {
  lastKnownIdentity(seat: number, afterSeq?: number): PlayerKnownIdentity | undefined;
  currentIdentity(player: Player): PlayerKnownIdentity;
  cleanupPreviousRole(change: PlannedMutation, options?: InternalContextOptions): Promise<void>;
  finishRoleCleanup(change: PlannedMutation): void;
  notifyAlignmentChange(target: PlayerRef, before: Alignment, after: Alignment, options?: InternalContextOptions): Promise<void>;
  expireRetentions(): Promise<void>;
  flushIdentities(): Promise<void>;
  changeRoles(
    context: PluginContext, mutations: readonly RoleMutation[], options: RoleBatchOptions, night: NightControl,
    deliverOverride: boolean, sourceGrant?: GrantedAbility, setupDependencies?: ReadonlySet<AbilityInstanceId>,
  ): Promise<ReadonlyMap<number, PlayerKnownIdentity>>;
  hasPendingIdentities(): boolean;
  isIdentityPending(seat: number): boolean;
}

export function createRoleLifecycle(deps: RoleLifecycleDeps): RoleLifecycle {
  const {
    state, registry, pluginStates, runtime, effects, scopedStatus,
    buildContext, contextBuilders, revokeGrantedAbility, onRoleChanged,
    deps: factoryDeps, createPreviewRuntime,
  } = deps;

  function lastKnownIdentity(seat: number, afterSeq = 0): PlayerKnownIdentity | undefined {
    for (let i = state.journal.entries.length - 1; i >= 0; i--) {
      const entry = state.journal.entries[i]!;
      if (entry.seq <= afterSeq || entry.seq < (state.seatEntrySeq?.[seat] ?? 0)) break;
      const event = entry.event;
      if (event.type === 'information.received' && event.recipientSeat === seat && event.actualMessage.type === 'identity') {
        return { role: event.actualMessage.role, alignment: event.actualMessage.alignment };
      }
    }
    return undefined;
  }

  async function cleanupPreviousRole(change: PlannedMutation, options?: InternalContextOptions): Promise<void> {
    const previous = change.previousAbility.instanceId;
    for (const grant of [...state.grantedAbilities ?? []]) {
      if (grant.granter?.instanceId === previous) await revokeGrantedAbility(grant.id, 'roleChange', options);
    }
    await effects.release(change.previousAbility, scopedStatus(options));
    finishRoleCleanup(change);
  }

  function finishRoleCleanup({ previousAbility, seat, nextRole }: PlannedMutation): void {
    const previous = previousAbility.instanceId;
    const belongs = (id: string) => id === previous || id.startsWith(previous + ':');
    const memory = pluginStates.get(seat);
    if (memory && (factoryDeps.inDeal?.() || factoryDeps.inPreSetup?.())) {
      // Ordinary abilities have yet to start. Only this seat's discarded deal data exists.
      for (const key of Object.keys(memory)) delete memory[key];
    } else if (memory) delete memory.usesRemaining;
    if (state.silencedAbilities) state.silencedAbilities = state.silencedAbilities.filter(record => record.permanent || !belongs(record.sourceRootInstance ?? record.sourceInstance));
    if (state.retainedAbilities) state.retainedAbilities = state.retainedAbilities.filter(record => !belongs(record.sourceInstance)
      && (record.target !== seat || record.teams.includes(registry.get(nextRole)!.team)));
  }

  async function notifyAlignmentChange(target: PlayerRef, before: Alignment, after: Alignment, options: InternalContextOptions = {}): Promise<void> {
    const event = { player: target, before, after };
    const player = findPlayer(state, target.seat)!;
    const instance = abilityIdentityFor(player).instanceId;
    const current = () => player.alignment === after && abilityIdentityFor(player).instanceId === instance;
    for (const entry of activeAbilityBindings(state, registry, contextBuilders(options), { includePlayer: () => true })) {
      if (!current()) return;
      const hook = entry.plugin.hooks.onAlignmentChanged;
      if (hook) await hook(entry.buildContext(), event);
    }
  }

  // Records follow incarnations so a nested replacement can supply its own perception to the outer caller.
  interface AssignedIdentity {
    readonly instance: AbilityInstanceId;
    readonly afterSeq: number;
    known?: PlayerKnownIdentity;
    failure?: { cause: unknown };
    setup?: { started: boolean; ready: Promise<void>; finish(): void };
  }
  const nextSetupWait = createSetupWaitGraph();
  const assignedIdentities = new Map<number, AssignedIdentity>();
  function awaitSetup(record: AssignedIdentity): void {
    let finish!: () => void;
    const ready = new Promise<void>(resolve => { finish = resolve; });
    record.setup = { started: false, ready, finish };
  }
  function settleSetup(record: AssignedIdentity): void {
    record.setup?.finish();
    delete record.setup;
  }
  function currentIdentity(player: Player): PlayerKnownIdentity {
    const record = assignedIdentities.get(player.seat);
    const assignment = record?.instance === abilityIdentityFor(player).instanceId ? record : undefined;
    if (assignment?.failure) throw assignment.failure.cause;
    return lastKnownIdentity(player.seat, assignment?.afterSeq) ?? assignment?.known ?? { role: player.role, alignment: player.alignment };
  }

  let committingRoles = false;
  const pendingIdentities = new Set<number>();
  async function expireRetentions() {
    const expiring = state.retainedAbilities?.filter(r => r.untilDusk);
    if (!expiring?.length) return;
    state.retainedAbilities = state.retainedAbilities?.filter(r => !r.untilDusk);
    for (const seat of new Set(expiring.map(r => r.target))) {
      const player = findPlayer(state, seat);
      if (player && !player.alive && !abilityPresent(state, registry, player))
        await registry.get(player.role)?.hooks.onAbilityLost?.(buildContext(player), { reason: 'death' });
    }
  }
  async function flushIdentities() {
    if (state.phase !== 'night') return;
    for (const seat of pendingIdentities) {
      const player = findPlayer(state, seat);
      pendingIdentities.delete(seat);
      if (!player) continue;
      const known = currentIdentity(player);
      factoryDeps.onIdentityKnown?.(seat, known);
      await buildContext(player).informPlayer(player, { type: 'identity', ...known });
    }
  }
  async function changeRoles(
    context: PluginContext, mutations: readonly RoleMutation[], options: RoleBatchOptions, night: NightControl,
    deliverOverride: boolean, sourceGrant?: GrantedAbility, setupDependencies?: ReadonlySet<AbilityInstanceId>,
  ): Promise<ReadonlyMap<number, PlayerKnownIdentity>> {
    if (committingRoles) throw new EngineContextError('another role change is being committed');
    mutations = tableAlignments(context, mutations);
    const requested = planRoleChanges(state, mutations);
    const mapped: RoleMutation[] = [];
    const afterCommit: (() => void | Promise<void>)[] = [];
    for (const [index, mutation] of mutations.entries()) {
      const declaration = registry.get(mutation.nextRole);
      if (!declaration) throw new RoleChangeError(`role ${mutation.nextRole} is not registered`);
      // A redirected exchange may hit a public Traveler after target selection.
      // Preserve both ends of the batch, including their previous abilities.
      if (mutation.nextRole !== requested[index]!.before && (declaration.team === 'traveler' || declaration.team === 'fabled'
        || registry.get(requested[index]!.before)?.team === 'traveler')) return new Map();
      if (!declaration.setup?.virtual) {
        mapped.push(mutation);
        continue;
      }
      const planner = declaration.hooks.planRoleMutation;
      if (!planner) throw new RoleChangeError('virtual roles require a role mutation plan');
      const target = context.players.find(player => player.seat === requested[index]!.seat)!;
      const virtual = await planner(context, Object.freeze({ ...mutation }), target);
      if (!virtual || !registry.has(virtual.replacementRole) || registry.get(virtual.replacementRole)?.setup?.virtual
        || virtual.afterCommit !== undefined && typeof virtual.afterCommit !== 'function') throw new RoleChangeError('invalid virtual role mutation plan');
      mapped.push({ ...mutation, nextRole: virtual.replacementRole });
      if (virtual.afterCommit) afterCommit.push(virtual.afterCommit);
    }
    const plan = planRoleChanges(state, mapped);
    const projected = { ...state, players: structuredClone(state.players), grantedAbilities: structuredClone(state.grantedAbilities),
      journal: { ...state.journal, entries: [...state.journal.entries] } };
    // Reuse production provider, impairment and incarnation queries against isolated player records.
    // Only read capabilities escape this factory, including the view offered to providedAbilities.
    const previewStates = structuredClone(new Map(pluginStates));
    if (runtime.storytellerPluginState) previewStates.set(STORYTELLER_SEAT, structuredClone(runtime.storytellerPluginState));
    const preview = createPreviewRuntime({ state: projected, pluginStates: previewStates });
    projectRoleState(projected, registry, plan, preview.projectRelease, preview.finishRoleCleanup);
    const owner = findPlayer(projected, context.self.seat);
    const projectedContext = sourceGrant ? preview.buildGrantedContext!(sourceGrant) : preview.buildContext(owner!);
    const source = context.ability;
    const root = source.rootInstanceId ?? source.instanceId;
    const ability = Object.freeze({
      ...projectedContext.ability, instanceId: source.instanceId, rootInstanceId: root, role: source.role, mode: source.mode,
      active: projectedContext.ability.instanceId === root && projectedContext.ability.active,
      impaired: source.mode === 'simulated' || projectedContext.ability.impaired === true,
      disabledBy: Object.freeze(abilitySilencingSources(projected, registry, context.self.seat, source.role)),
    });
    validateRoleChanges(roleChangePolicyContext(projectedContext, ability), registry, plan, options);
    if (options.deferIdentity) for (const change of plan) pendingIdentities.add(change.seat);
    try {
      const result = await applyRoleLifecycle(context, plan, night, deliverOverride, setupDependencies);
      for (const commit of afterCommit) await commit();
      return result;
    } catch (cause) {
      // A nested role change can fail after old abilities have closed or the table has committed.
      // Only the validation of the caller's own complete plan may trigger selection again.
      if (cause instanceof RoleChangeError) throw new Error('role change lifecycle failed', { cause });
      throw cause;
    }
  }

  async function applyRoleLifecycle(
    context: PluginContext, plan: readonly PlannedMutation[], night: NightControl, deliverOverride: boolean,
    setupDependencies?: ReadonlySet<AbilityInstanceId>,
  ): Promise<ReadonlyMap<number, PlayerKnownIdentity>> {
    const dealing = factoryDeps.inDeal?.();
    const preSetup = context.inPreSetup;
    const oldSilences = new Map(plan.map(p => [p.seat, (state.silencedAbilities ?? []).filter(r =>
      r.untilDeparture && r.sourceInstance === p.previousAbility.instanceId)]));
    const carriedUses = plan.flatMap(change => {
      if (change.carryUsesFrom === undefined) return [];
      const source = plan.find(p => p.seat === change.carryUsesFrom && p.before === change.nextRole);
      const uses = source && pluginStates.get(source.seat)?.usesRemaining;
      return uses ? [{ seat: change.seat, uses: { ...uses } }] : [];
    });
    const versions = new Map<number, AbilityInstanceId>();
    const isCurrent = (change: PlannedMutation) => versions.get(change.seat) === abilityIdentityFor(change.player).instanceId;
    committingRoles = true;
    try {
      await applyRoleChanges(state, { registry, buildContext }, plan, { getActionId: runtime.getActionId }, change => cleanupPreviousRole(change, { setupDependencies }),
        change => !dealing && !preSetup && assignedIdentities.get(change.seat)?.setup?.started !== false);
      for (const entry of carriedUses) runtime.pluginStateFor(entry.seat).usesRemaining = entry.uses;
      for (const previous of plan) {
        const records = oldSilences.get(previous.seat);
        const moved = plan.find(p => p.nextRole === previous.before && p.seat !== previous.seat);
        if (!records?.length || !moved || !context.interactions.informationPrerequisite('carrySilence.' + previous.before + '.' + context.ability.role)) continue;
        const source = abilityIdentityFor(moved.player);
        for (const r of records) (state.silencedAbilities ??= []).push({ ...r, sourceSeat: source.seat, sourceInstance: source.instanceId, sourceRootInstance: source.instanceId });
      }
      const afterSeq = state.journal.entries.at(-1)?.seq ?? 0;
      for (const change of plan) {
        const instance = abilityIdentityFor(change.player).instanceId;
        versions.set(change.seat, instance);
        if (change.before !== change.nextRole) {
          // 原角色的认知预设不能作为新角色的认知答案。
          if (dealing && state.setup.setupChoices instanceof Map) state.setup.setupChoices.delete(change.seat);
          const prior = assignedIdentities.get(change.seat);
          if (prior) settleSetup(prior);
          const record: AssignedIdentity = { instance, afterSeq };
          if (!preSetup) awaitSetup(record);
          assignedIdentities.set(change.seat, record);
        }
      }
    } finally {
      committingRoles = false;
    }

    const result = (omitted?: ReadonlySet<AbilityInstanceId>) => {
      const knownSeats = new Map<number, PlayerKnownIdentity>();
      for (const change of plan) {
        const record = assignedIdentities.get(change.seat);
        if (record?.setup && omitted?.has(record.instance)) continue;
        const known = currentIdentity(change.player);
        const alignmentOnly = change.before === change.nextRole && change.alignment !== undefined && isCurrent(change);
        knownSeats.set(change.seat, alignmentOnly ? { ...known, alignment: change.player.alignment } : known);
      }
      return knownSeats;
    };
    if (preSetup) return result();
    const initializing = plan.filter(change => change.before !== change.nextRole).map(change => versions.get(change.seat)!);
    const setupOptions = { setupDependencies: new Set([...setupDependencies ?? [], ...initializing]) };
    const callerOptions = { setupDependencies };
    try {
      for (const change of plan) {
        if (change.before === change.nextRole || !isCurrent(change)) continue;
        const record = assignedIdentities.get(change.seat)!;
        record.setup!.started = true;
        const hooks = registry.get(change.nextRole)?.hooks;
        const setup = dealing ? hooks?.onDealIdentity : hooks?.onSetup;
        const known = await setup?.(buildContext(change.player, setupOptions));
        if (known && isCurrent(change)) record.known = known;
        settleSetup(record);
      }
    } catch (cause) {
      for (const change of plan) {
        const record = assignedIdentities.get(change.seat);
        if (!record?.setup || change.before === change.nextRole || !isCurrent(change)) continue;
        record.failure = { cause };
        settleSetup(record);
      }
      throw cause;
    }
    // 发牌时的身份由 onDealt 统一送达，换角和转阵营监听器尚未启用。
    if (dealing) return result();
    for (const change of plan) {
      if (!isCurrent(change)) continue;
      const { player, seat, nextRole, before, beforeAlignment, alignment } = change;
      const target = { seat, alive: player.alive };
      if (nextRole !== before) {
        const known = assignedIdentities.get(seat)?.known;
        if (deliverOverride && known && !pendingIdentities.has(seat)) {
          const message: GameInformation = { type: 'identity', ...known };
          const actionId = runtime.getActionId();
          await factoryDeps.beforeInformation?.(seat, message, actionId);
          if (!isCurrent(change)) continue;
          recordGameEvent(state, { audience: { kind: 'seat', seat }, ...(actionId ? { actionId } : {}), event: {
            type: 'information.received', recipientSeat: seat, channel: 'setup', actualMessage: message,
          } });
        }
        onRoleChanged?.(seat, currentIdentity(player));
        if (!pendingIdentities.has(seat)) factoryDeps.onIdentityKnown?.(seat, currentIdentity(player));
        if (state.phase === 'night') {
          const fresh = buildContext(player);
          const plans = registry.get(nextRole)?.hooks.onNightSchedule?.({ character: fresh.character, scriptRoles: fresh.scriptRoles, self: fresh.self,
            players: fresh.players, state: fresh.state, ability: fresh.ability, nightNumber: state.dayNumber + 1, revived: true });
          const control = factoryDeps.activeNightControl?.(seat, nextRole) ?? night;
          control.awaken(target, { revived: true, ...(plans ? { plans } : {}) });
        }
        const event = { player: target, before, after: nextRole };
        for (const entry of activeAbilityBindings(state, registry, contextBuilders(callerOptions), { includePlayer: () => true })) {
          if (!isCurrent(change)) break;
          const hook = entry.plugin.hooks.onRoleChanged;
          if (hook) await hook(entry.buildContext(), event);
        }
        if (isCurrent(change)) await context.interactions.afterRoleChange({ target, before, after: nextRole, beforeAlignment, silencedSeats: oldSilences.get(seat)?.map(r => r.targetSeat), previousInstanceId: change.previousAbility.instanceId });
      }
      if (isCurrent(change) && alignment !== undefined && player.alignment === alignment && alignment !== beforeAlignment) await notifyAlignmentChange(target, beforeAlignment, alignment, callerOptions);
    }
    // An independently pending nested replacement owns its perception. Wait for its actual
    // setup result, following a further replacement if the seat changes incarnation again.
    for (;;) {
      const pending = new Map<AbilityInstanceId, Promise<void>>();
      for (const change of plan) {
        const record = assignedIdentities.get(change.seat);
        if (record?.setup) pending.set(record.instance, record.setup.ready);
      }
      const wait = nextSetupWait(pending, setupDependencies);
      if (!wait.ready) return result(wait.omitted);
      await wait.ready;
    }
  }

  return {
    lastKnownIdentity,
    currentIdentity,
    cleanupPreviousRole,
    finishRoleCleanup,
    notifyAlignmentChange,
    expireRetentions,
    flushIdentities,
    changeRoles,
    hasPendingIdentities: () => pendingIdentities.size > 0,
    isIdentityPending: seat => pendingIdentities.has(seat),
  };
}
