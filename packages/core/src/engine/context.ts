import { redirectChoice } from './choice-redirect.js';
import { createSetupWaitGraph } from './setup-waits.js';
import { collectGroupChoices } from '../action/group-choice.js';
import { demonPlayers, setDemonHolder } from '../rules/demon-presence.js';
import {baseWinVerdict, evaluateWinCondition} from '../rules/win-condition.js';
import { createSystemRuntime } from '../system/system-runtime.js';
import { grimoirePerceptions, parseGrimoireAnswer } from '../plugin/grimoire.js';
import { previewDeath } from '../death/death-preview.js';
import { createRegistrationPlanner } from '../registration/registration-options.js';
import { prepareDeclarationRegistration, type DeclarationRegistration } from '../day/declaration-review.js';
import type { DeclarationRegistrationReview } from '../day/ability-types.js';
import { choicePresentationFor, type ActionPresentationRef, type ChoicePresentation } from '../action/presentation.js';
import { pluginHistory } from './plugin-history.js';
import type { EffectIntent } from '../status/status-effects.js';
import type { AbilityRef, DeathTag } from '../death/death-intent.js';
import type { DeathOutcome } from '../death/death-outcome.js';
import type { DeathResolver } from '../death/death-resolver.js';
import type { Alignment, Team } from '../domain/alignment.js';
import { findPlayer } from '../domain/game-state.js';
import type { GameState } from '../domain/game-state.js';
import type { DecisionId } from '../domain/ids.js';
import type { Player } from '../domain/player.js';
import { isAliveForRules } from '../domain/player.js';
import type { Role, RoleId } from '../domain/role.js';
import { statusOf } from '../domain/status.js';
import { recordGameEvent } from '../journal/index.js';
import {announcementFactSchema, gameInformationSchema, journalEventSchema} from '../journal/index.js';
import { createInteractionContext, roleChangePolicyContext } from '../interactions/context.js';
import { emptyInteractionRegistry } from '../interactions/registry.js';
import {
  abilityPresent,
  activeAbilityBindings,
  activeGrantedAbilities,
  grantedAbilityPresent,
  isGrantedAbilityImpaired,
  isAbilitySilenced,
  abilitySilencingSources,
} from '../plugin/ability-presence.js';
import {
  STORYTELLER_SEAT,
  type GrantAbilityInput,
  type GrantedAbility,
} from '../plugin/granted-ability.js';
import type { AbilityLostReason } from '../plugin/hooks.js';
import type { GameInformation, JournalEvent } from '../journal/index.js';
import type { NightContext } from '../night/night-context.js';
import type { NightControl } from '../night/night-control.js';
import type { NightContextRequest } from '../night/night-pipeline.js';
import {
  createIdentityRegistrationResolver,
} from '../registration/identity-registration.js';
import type { PlayerRef } from '../domain/player-ref.js';
import type {
  CandidateFilter,
  IdentityReading,
  RegistrationContext,
  RegistrationOption,
  RegistrationPurpose,
  RegistrationQuery,
} from '../registration/registration-context.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import type {
  ChooseContext,
  ChoosePlayerOptions,
  ChoosePlayersOptions,
  ChooseRoleOptions,
  KillOptions,
  ActionContext,
  PluginContext,
  SelfPlayerRef,
} from '../plugin/plugin-context.js';
import { readonlySnapshot, type PluginState } from '../plugin/plugin-state.js';
import { assertPluginState } from '../plugin/contract.js';
import type { AbilityIdentity, AbilityInstanceId } from '../status/status-effects.js';
import type { DecisionGateway } from '../ports/decision-gateway.js';
import type { RandomSource } from '../ports/random-source.js';
import type { Storyteller } from '../ports/storyteller.js';
import { allowsPlayerCount } from '../storyteller/decision-point.js';
import { createRevivalActions } from '../revival/revival-actions.js';
import type { PlayerKnownIdentity } from '../view/player-view.js';
import { applyRoleChanges, planRoleChanges, projectRoleState, validateRoleChanges, RoleChangeError, type RoleBatchOptions, type RoleMutation, type PlannedMutation } from '../rules/role-change.js';
import { abilityIdentityFor, createEffectRuntime, frozenEffect } from '../status/effect-runtime.js';
import {
  createStatusRegistrationResolver,
} from '../registration/status-registration.js';
import type {
  ChoosePlayerQuestion,
  ChooseRoleQuestion,
  FreeformQuestion,
  PlayerCountRange,
  PlayerChoiceOrigin,
  StorytellerAnswer,
  StorytellerQuestion,
} from '../storyteller/decision-point.js';

/** 引擎接线的上下文工厂自身的错误：座位/角色/插件状态对不上，或选择答案形状不对。 */
export class EngineContextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EngineContextError';
  }
}

export interface ContextOptions {
  /** A publicly living actor still receives their own daytime questions. */
  readonly simulateSecret?: boolean;
  /** Trusted host capability, attached only to the originating public-claim callback. */
  readonly declarationRegistration?: DeclarationRegistration;
  readonly groupId?: string;
  /**
   * 宿主给这次能力结算追加的死亡标签，与插件自己的 `KillOptions.tags`
   * 取并集（Architecture.md §9「引擎接线」）。比如恶魔的夜晚动作由引擎
   * 标 `demon-ability`，插件不必自己重复声明。
   */
  readonly tags?: readonly DeathTag[];

}

interface InternalContextOptions extends ContextOptions {
  /** Incarnations whose initialization is waiting for this callback to return. */
  readonly setupDependencies?: ReadonlySet<AbilityInstanceId>;
}

export interface ContextFactoryDeps {
  readonly groupImplicitActions?: boolean;
  readonly onWinCheck?: () => Promise<boolean>;
  /** Deliberate plugin announcements are immediately deliverable, including while a command is suspended. */
  readonly onPublicAnnouncement?: (entry: import('../journal/index.js').JournalEntry) => void;
  /** Called with the validated message, before any player-visible receipt exists. */
  readonly beforeInformation?: (seat: number, message: GameInformation, actionId?: string, delivery?: import('../system/system-ability.js').InformationDelivery) => Promise<void>;
  readonly state: GameState;
  readonly registry: CharacterRegistry;
  /** 一局一个的决策等待管道：`choose` / `decide` / 假信息都从这里开点。 */
  readonly gateway: DecisionGateway;
  readonly random: RandomSource;
  /** 一局一个的死亡结算入口，`ctx.kill` 直接映射到 `submit`。 */
  readonly deathResolver: DeathResolver;
  /**
   * 按座位一份的插件私有状态（Architecture.md §11-2）。容器由引擎在开局时
   * 建好，换角色沿用同一个对象；工厂只负责取，不负责开新容器。
   */
  readonly pluginStates: ReadonlyMap<number, PluginState>;
  /** 假信息候选限制在当前剧本；独立上下文测试可省略。 */
  readonly scriptRoles?: readonly RoleId[];
  /**
   * `ctx.changeRole` 真正改写角色之后回调宿主；夜晚里宿主把它接到
   * `NightScheduler.rescheduleAfterRoleChange`，按新角色补排今晚还没到的
   * 行动（Architecture.md §4）。白天 / 没有当晚调度表时不必提供。
   */
  readonly onRoleChanged?: (seat: number, known: PlayerKnownIdentity) => void;
  readonly onIdentityKnown?: (seat: number, known: PlayerKnownIdentity) => void;
  readonly inPreSetup?: () => boolean;
  readonly activeNightControl?: (seat: number, role: RoleId, grant?: GrantedAbility) => NightControl | undefined;
  /** Called when an ability instance is granted mid-game so the night scheduler can enqueue upcoming slots. */
  readonly onAbilityGranted?: (grant: GrantedAbility) => void;
  /** Called when an ability instance is revoked mid-game so the night scheduler can drop pending slots. */
  readonly onAbilityRevoked?: (id: AbilityInstanceId) => void;
}

export interface ContextFactory {
  systemView(): import('../system/system-ability.js').SystemPlanView;
  runSystemAction(systemId: string, plan: import('../system/system-ability.js').SystemNightPlan, groupId: string): Promise<void>;
  prepareDeclarationRegistration(player: Player, review: DeclarationRegistrationReview): Promise<DeclarationRegistration>;
  /**
   * 白天总线 / 死亡结算 / 换角色以及状态与登记 resolver 共用的构建器。
   * 始终提供真实机械操作与只读真相；插件自己决定能力是否生效。
   */
  buildContext(player: Player, options?: ContextOptions): PluginContext;
  /** Builds a PluginContext for a decoupled GrantedAbility (including STORYTELLER_SEAT = 0). */
  buildGrantedContext?(grant: GrantedAbility, options?: ContextOptions): PluginContext;
  /**
   * 夜晚专用构建器：在基础上下文上补 `nightNumber` 与当晚的
   * `NightControl`。self 始终读取当前真实角色；ability.role 记录条目的角色。
   */
  buildNightContext(request: NightContextRequest, options?: ContextOptions): NightContext;
  flushIdentities?(): Promise<void>;
  expireRetentions?(): Promise<void>;
}

const NO_NIGHT: NightControl = {
  insert: () => {},
  suppress: () => {},
  suppressWake: () => {},
  awaken: () => {},
};

const TEAMS: readonly Team[] = [
  'townsfolk',
  'outsider',
  'minion',
  'demon',
  'traveler',
  'fabled',
];

/**
 * 一局一份的生产版 `PluginContext` 工厂（Architecture.md §9「引擎接线」）。
 *
 * 夜晚、白天、死亡触发、换角色以及状态/登记 resolver 全部共用同一个
 * `buildContext(player)`；工厂提供真实操作与真相快照。决策 id
 * 由工厂按局内开立顺序生成，不依赖网关的自增计数——进程重启后重放再次
 * 走到同一决策点，持久化的待决策才能靠稳定 id 重新对上（§15 约束 8）。
 */
export function createContextFactory(deps: ContextFactoryDeps): ContextFactory {
  return createRuntimeContexts(deps);
}

function createRuntimeContexts(deps: ContextFactoryDeps): ContextFactory & {
  projectRelease(source: AbilityIdentity): void;
  finishRoleCleanup(change: PlannedMutation): void;
} {
  const { state, registry, gateway, random, deathResolver, pluginStates, onRoleChanged } = deps;
  // Materialize existing ability identities at the host boundary. Later preview/candidate
  // context construction must remain a read and cannot lazily change the authority token.
  for (const player of state.players) abilityIdentityFor(player);

  const initialOutsiderCount = state.setup.initialOutsiderCount ?? state.players.filter(player => registry.get(player.role)?.team === 'outsider').length;
  const interactionRegistry = registry.interactions ?? emptyInteractionRegistry;
  if (state.setup.interactionRules && state.setup.interactionRules.version !== interactionRegistry.version) throw new EngineContextError('Interaction rules version differs from the saved game');
  for (const frozen of state.setup.interactionRules?.rules ?? []) {
    const current = interactionRegistry.get(frozen.id);
    if (!current || current.revision !== frozen.revision
      || current.support !== frozen.support || current.publicText !== frozen.publicText
      || current.source.url !== frozen.source.url || current.source.checkedAt !== frozen.source.checkedAt
      || current.participants.join('\0') !== frozen.participants.join('\0')) {
      throw new EngineContextError('Interaction rule revision or description differs from the saved game: ' + frozen.id);
    }
  }
  let decisionSeq = 0;
  let registrationPlanSeq = 0;
  let grantSeq = state.grantedAbilities?.length ?? 0;
  let storytellerPluginState: PluginState | undefined;
  const pluginStateFor = (seat: number): PluginState => {
    const existing = pluginStates.get(seat);
    if (existing) return existing;
    if (seat === STORYTELLER_SEAT) return storytellerPluginState ??= {};
    throw new EngineContextError(`no plugin state for seat ${seat}`);
  };
  let actionSeq = state.journal.entries.length;
  type ActiveAction = { id: string; key: string; groupId: string; parentActionId?: string; nextStep: number };
  let activeAction: ActiveAction | undefined;
  const actions = new Map<string, ActiveAction>();
  const allocatePresentation = (action: ActiveAction): ActionPresentationRef => Object.freeze({
    actionId: action.id, groupId: action.groupId, stepIndex: action.nextStep++,
    ...(action.parentActionId ? { parentActionId: action.parentActionId } : {}),
  });
  const nextDecisionId = (): DecisionId => `${state.gameId}:d${++decisionSeq}` as DecisionId;
  const playerChoiceSeq = new Map<number, number>();
  const nextPlayerChoiceId = (seat: number): DecisionId => {
    const sequence = (playerChoiceSeq.get(seat) ?? 0) + 1;
    playerChoiceSeq.set(seat, sequence);
    return `${state.gameId}:choice:${seat}:${sequence}` as DecisionId;
  };

  const contextBuilders = (options?: InternalContextOptions) => ({
    buildContext: (player: Player) => buildContext(player, options),
    buildGrantedContext: (grant: GrantedAbility) => buildGrantedContext(grant, options),
  });

  function effectImmune(intent: EffectIntent): boolean {
    for (const entry of activeAbilityBindings(state, registry, contextBuilders())) {
      const predicate = entry.plugin.hooks.passive?.effectImmunity;
      if (!predicate) continue;
      const result = predicate(entry.buildContext(), intent);
      if (typeof result !== 'boolean') throw new EngineContextError('effect immunity must return a synchronous boolean');
      if (result) return true;
    }
    return false;
  }

  const getActionId = () => activeAction?.id;
  const notifyStatus = async (event: import('../plugin/hooks.js').StatusChangedEvent, options?: InternalContextOptions) => {
    for (const entry of activeAbilityBindings(state, registry, contextBuilders(options), { includePlayer: () => true })) {
      const hook = entry.plugin.hooks.onStatusChanged;
      if (!hook) continue;
      const target = findPlayer(state, event.player.seat)!;
      await hook(entry.buildContext(), Object.freeze({
        ...event,
        player: Object.freeze({ seat: target.seat, alive: target.alive }),
        after: Object.freeze(statusOf(target)),
      }));
    }
  };
  const scopedStatus = (options?: InternalContextOptions) => options?.setupDependencies?.size
    ? (event: import('../plugin/hooks.js').StatusChangedEvent) => notifyStatus(event, options) : undefined;
  const effects = createEffectRuntime(state, notifyStatus, getActionId, {
    tagsFor: source => registry.get(source.role)?.team === 'demon' ? ['demon-ability'] : [],
    scopeFor: (source, target) => state.grantedAbilities?.find(grant => grant.id === source.instanceId
      && grant.seat === target && grant.impairmentMode === 'granter')?.id,
    silenced: source => isAbilitySilenced(state, registry, source.seat, source.role),
    immune: effectImmune,
    beforeStatus: async intent => {
      for (const binding of activeAbilityBindings(state, registry, contextBuilders(), { seat: intent.target.seat })) {
        const hook = binding.plugin.hooks.onBeforeStatus;
        if (hook && await hook(binding.buildContext(), intent)) return true;
      }
      return false;
    },
  });
  const statusResolver = createStatusRegistrationResolver(state, {
    registry,
    getActionId,
    buildContext: (player) => buildContext(player),
    buildGrantedContext: (grant) => buildGrantedContext(grant),
  });

  function decide<TResult>(question: FreeformQuestion<TResult>): Promise<TResult>;
  function decide<TQuestion extends StorytellerQuestion>(
    question: TQuestion,
  ): Promise<StorytellerAnswer<TQuestion>>;
  async function decide(question: StorytellerQuestion): Promise<unknown> {
    return gateway.open<StorytellerQuestion, unknown>({
      kind: 'storyteller',
      question,
      id: nextDecisionId(),
      parse: (answer) => parseStorytellerAnswer(question, answer, registry),
    });
  }

  function allowsInformation(seat: number, message: GameInformation): boolean {
    const player = findPlayer(state, seat);
    if (!player) return false;
    if (registry.get(player.role)?.informationReception?.(buildContext(player), message) === false) return false;
    return activeGrantedAbilities(state, registry, { seat }).every(grant => grant.mode !== 'actual'
      || registry.get(grant.role)?.informationReception?.(buildGrantedContext(grant), message) !== false);
  }

  function buildContext(player: Player, options: InternalContextOptions = {}): PluginContext {
    return buildContextFor(player.seat, player.role, NO_NIGHT, options);
  }

  function buildGrantedContext(grant: GrantedAbility, options: InternalContextOptions = {}): PluginContext {
    return buildContextFor(grant.seat, grant.role, NO_NIGHT, options, undefined, grant);
  }

  function lastKnownIdentity(seat: number, afterSeq = 0): PlayerKnownIdentity | undefined {
    for (let i = state.journal.entries.length - 1; i >= 0; i--) {
      const entry = state.journal.entries[i]!;
      if (entry.seq <= afterSeq) break;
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
    if (memory && deps.inPreSetup?.()) {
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

  function provides(role: RoleId, requested: RoleId, owner: () => PluginContext): boolean {
    const declaration = registry.get(role)?.providedAbilities;
    if (!declaration) return false;
    const { character, state, players, self, ability } = owner();
    return declaration(Object.freeze({ character, state, players, self, ability })).includes(requested);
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
      deps.onIdentityKnown?.(seat, known);
      await buildContext(player).informPlayer(player, { type: 'identity', ...known });
    }
  }
  async function changeRoles(
    context: PluginContext, mutations: readonly RoleMutation[], options: RoleBatchOptions, night: NightControl,
    deliverOverride: boolean, sourceGrant?: GrantedAbility, setupDependencies?: ReadonlySet<AbilityInstanceId>,
  ): Promise<ReadonlyMap<number, PlayerKnownIdentity>> {
    if (committingRoles) throw new EngineContextError('another role change is being committed');
    const requested = planRoleChanges(state, mutations);
    const mapped: RoleMutation[] = [];
    const afterCommit: (() => void | Promise<void>)[] = [];
    for (const [index, mutation] of mutations.entries()) {
      const declaration = registry.get(mutation.nextRole);
      if (!declaration) throw new RoleChangeError(`role ${mutation.nextRole} is not registered`);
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
    if (storytellerPluginState) previewStates.set(STORYTELLER_SEAT, structuredClone(storytellerPluginState));
    const preview = createRuntimeContexts({ ...deps, state: projected, pluginStates: previewStates });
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
      await applyRoleChanges(state, { registry, buildContext }, plan, { getActionId }, change => cleanupPreviousRole(change, { setupDependencies }),
        change => !preSetup && assignedIdentities.get(change.seat)?.setup?.started !== false);
      for (const entry of carriedUses) pluginStateFor(entry.seat).usesRemaining = entry.uses;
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
        const known = await registry.get(change.nextRole)?.hooks.onSetup?.(buildContext(change.player, setupOptions));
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
    for (const change of plan) {
      if (!isCurrent(change)) continue;
      const { player, seat, nextRole, before, beforeAlignment, alignment } = change;
      const target = { seat, alive: player.alive };
      if (nextRole !== before) {
        const known = assignedIdentities.get(seat)?.known;
        if (deliverOverride && known && !pendingIdentities.has(seat)) {
          const message: GameInformation = { type: 'identity', ...known };
          const actionId = getActionId();
          await deps.beforeInformation?.(seat, message, actionId);
          if (!isCurrent(change)) continue;
          recordGameEvent(state, { audience: { kind: 'seat', seat }, ...(actionId ? { actionId } : {}), event: {
            type: 'information.received', recipientSeat: seat, channel: 'setup', actualMessage: message,
          } });
        }
        onRoleChanged?.(seat, currentIdentity(player));
        if (!pendingIdentities.has(seat)) deps.onIdentityKnown?.(seat, currentIdentity(player));
        if (state.phase === 'night') {
          const fresh = buildContext(player);
          const plans = registry.get(nextRole)?.hooks.onNightSchedule?.({ character: fresh.character, scriptRoles: fresh.scriptRoles, self: fresh.self,
            players: fresh.players, state: fresh.state, ability: fresh.ability, nightNumber: state.dayNumber + 1, revived: true });
          const control = deps.activeNightControl?.(seat, nextRole) ?? night;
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

  async function revokeGrantedAbility(id: AbilityInstanceId, reason: AbilityLostReason = 'roleChange', options?: InternalContextOptions): Promise<void> {
    const list = state.grantedAbilities;
    if (!list?.length) return;
    const index = list.findIndex(grant => grant.id === id);
    if (index < 0) return;
    const grant = list[index]!;
    // Remove the parent first so no queued reaction can continue to use its subtree.
    list.splice(index, 1);
    for (const child of [...list].filter(item => item.granter?.instanceId === id)) {
      if (reason === 'death' && child.persistAfterGranterDeath) {
        const { granter: _source, ...persisted } = child;
        const childIndex = list.findIndex(item => item.id === child.id);
        if (childIndex >= 0) list[childIndex] = Object.freeze(persisted);
      } else await revokeGrantedAbility(child.id, reason, options);
    }
    const lost = registry.get(grant.role)?.hooks.onAbilityLost;
    if (lost) {
      await lost(buildGrantedContext(grant, options), { reason });
    }
    const currentIndex = list.findIndex(item => item.id === id);
    if (currentIndex >= 0) list.splice(currentIndex, 1);
    await effects.release({ instanceId: id, seat: grant.seat, role: grant.role }, scopedStatus(options));
    state.silencedAbilities = state.silencedAbilities?.filter(record => record.permanent || record.sourceInstance !== id);
    deps.onAbilityRevoked?.(id);
  }

  function buildNightContext(
    request: NightContextRequest,
    options: ContextOptions = {},
  ): NightContext {
    if (request.granted) {
      return Object.assign(
        buildContextFor(request.granted.seat, request.granted.role, request.night, {
          ...options,
          ...(request.groupId ? { groupId: request.groupId } : {}),
        }, undefined, request.granted),
        { nightNumber: request.nightNumber },
      );
    }
    if (!request.owner) throw new EngineContextError('night action requires owner or granted ability');
    if (request.role !== request.owner.role) throw new EngineContextError('night action role must match owner role');
    return Object.assign(buildContextFor(request.owner.seat, request.role, request.night, { ...options, ...(request.groupId ? { groupId: request.groupId } : {}) }), {
      nightNumber: request.nightNumber,
    });
  }

  function buildContextFor(
    seat: number,
    role: RoleId,
    night: NightControl,
    options: InternalContextOptions,
    binding?: { readonly statePath: readonly string[]; readonly parent: AbilityIdentity; readonly mode?: 'actual' | 'simulated'; readonly rootInstance?: string; readonly lineage: readonly import('../interactions/types.js').AbilityLineageEntry[] },
    granted?: GrantedAbility,
  ): PluginContext {
    const isStoryteller = seat === STORYTELLER_SEAT;
    const current = isStoryteller ? undefined : findPlayer(state, seat);
    if (!isStoryteller && !current) {
      throw new EngineContextError(`no player occupies seat ${seat}`);
    }
    const plugin = registry.get(role);
    if (!plugin) {
      throw new EngineContextError(
        `role ${role} of seat ${seat} is not registered`,
      );
    }
    const pluginState = pluginStateFor(seat);
    const reactionOptions = { setupDependencies: options.setupDependencies };
    const reactionContexts = {
      buildContext: (target: Player) => buildContext(target, reactionOptions),
      buildGrantedContext: (grant: GrantedAbility) => buildGrantedContext(grant, reactionOptions),
    };
    const submitDeath = (intent: Parameters<DeathResolver['submit']>[0]) => options.setupDependencies?.size
      ? deathResolver.submit(intent, reactionContexts) : deathResolver.submit(intent);

    const statePath = binding?.statePath ?? granted?.statePath ?? [];
    const identity: AbilityIdentity = binding ? Object.freeze({
      instanceId: `${binding.parent.instanceId}:${binding.mode ?? 'simulated'}:${role}:${JSON.stringify(statePath)}` as AbilityInstanceId,
      seat, role,
    }) : granted ? Object.freeze({
      instanceId: granted.id,
      seat: granted.seat,
      role: granted.role,
    }) : abilityIdentityFor(current!, role);
    const rootInstance = binding?.rootInstance ?? binding?.parent.instanceId ?? identity.instanceId;
    // Use the same private memory so a simulated wake still honours expended uses.
    // Passive listeners keep the actual (inactive) ability.
    const secretWake = (night !== NO_NIGHT || options.simulateSecret) && !granted
      && current?.registeredAlive && !abilityPresent(state, registry, current);
    const mode = secretWake ? 'simulated' : binding ? binding.mode ?? 'simulated' : granted ? granted.mode : 'actual' as const;
    const lineageForGrant = (target: GrantedAbility): readonly import('../interactions/types.js').AbilityLineageEntry[] => {
      const chain: import('../interactions/types.js').AbilityLineageEntry[] = [];
      const seen = new Set<string>();
      let cursor: GrantedAbility | undefined = target;
      while (cursor && !seen.has(cursor.id)) {
        seen.add(cursor.id);
        if (!cursor.granter) break;
        const parent = state.grantedAbilities?.find(item => item.id === cursor!.granter!.instanceId);
        if (parent) {
          chain.unshift(Object.freeze({ role: parent.role, mode: parent.mode }));
          cursor = parent;
        } else {
          chain.unshift(Object.freeze({ role: cursor.granter.role, mode: 'actual' as const }));
          break;
        }
      }
      return chain;
    };
    const abilityLineage = Object.freeze([...(binding?.lineage ?? (granted ? lineageForGrant(granted) : [])), Object.freeze({ role, mode })]);
    let interrupted = false;
    const ability = Object.freeze({
      rootInstanceId: rootInstance as AbilityInstanceId,
      get impairments() {
        const seats = granted?.impairmentMode === 'none' ? []
          : granted?.impairmentMode === 'granter' ? [granted.granter?.seat]
            : granted?.impairmentMode === 'both' ? [seat, granted.granter?.seat] : [seat];
        return Object.freeze(state.players.filter(player => seats.includes(player.seat)).flatMap(player => player.status.effects)
          .filter(effect => effect.state === 'active' && (!effect.abilityScope || effect.abilityScope === rootInstance))
          .map(effect => effects.get(effect.id)!));
      },
      get disabledBy() { return Object.freeze(abilitySilencingSources(state, registry, seat, role)); },
      get nightWakeSuppressed() { return state.phase === 'night' && state.nightWakeSuppressions?.[seat] === state.dayNumber + 1; },
      instanceId: identity.instanceId,
      role,
      mode,
      get active() {
        if (granted) {
          return !!state.grantedAbilities?.some(item => item.id === granted.id)
            && grantedAbilityPresent(state, registry, granted);
        }
        return !!current && abilityIdentityFor(current).instanceId === rootInstance
          && (secretWake ? !isAbilitySilenced(state, registry, seat, role) : abilityPresent(state, registry, current));
      },
      get impaired() {
        if (interrupted) return true;
        if (mode === 'simulated') return true;
        if (granted) return isGrantedAbilityImpaired(state, granted);
        if (!current) return false;
        const st = statusOf(current);
        return st.drunk || st.poisoned;
      },
    });
    function snapshot(present: Player): SelfPlayerRef {
      const actual = registry.get(present.role);
      if (!actual) throw new EngineContextError(`role ${present.role} of seat ${present.seat} is not registered`);
      return Object.freeze({
        seat: present.seat, alive: present.alive || !!(secretWake && present === current), role: present.role,
        ...(secretWake && present === current ? { actualAlive: present.alive } : {}),
        team: actual.team, alignment: present.alignment, status: Object.freeze(statusOf(present)),
      });
    }
    const storytellerSelf = (): SelfPlayerRef => Object.freeze({
      seat: STORYTELLER_SEAT,
      alive: true,
      actualAlive: true,
      role,
      team: plugin.team,
      alignment: plugin.team === 'minion' || plugin.team === 'demon' ? 'evil' : 'good',
      status: Object.freeze({ drunk: false, poisoned: false, alive: true }),
    });
    const self = current ? snapshot(current) : storytellerSelf();
    const knownIdentityRole = () => lastKnownIdentity(seat)?.role ?? current?.role ?? role;
    const presentationRole = granted?.hiddenFromOwner ? knownIdentityRole() : role;
    const extraChoice = granted?.hiddenFromOwner && plugin?.team === 'minion' && current && registry.get(current.role)?.team === 'demon'
      ? { grantedByOther: true as const } : {};
    let implicitAction: ActiveAction | undefined;
    let reservedActionUsed = false;
    const reservation = options.declarationRegistration;
    const nextPresentation = (): ActionPresentationRef => {
      if (activeAction) return allocatePresentation(activeAction);
      if (!implicitAction) {
        const id = reservation && !reservation.actionKey && !reservedActionUsed ? reservation.actionId : `${state.gameId}:a${++actionSeq}`;
        if (id === reservation?.actionId) reservedActionUsed = true;
        implicitAction = { id, key: 'passive', groupId: options.groupId ?? id, nextStep: 0 };
        actions.set(id, implicitAction);
      }
      return allocatePresentation(implicitAction);
    };
    const markWake = () => {
      if (isStoryteller || state.phase !== 'night') return;
      const awakened = state.nightAwakened ??= [];
      if (awakened.includes(self.seat)) return;
      awakened.push(self.seat);
      const informed = new Set<number>();
      for (const entry of activeAbilityBindings(state, registry, contextBuilders())) {
        const observer = entry.seat;
        if (observer <= 0 || observer === self.seat || informed.has(observer)
          || !entry.plugin.hooks.passive?.observesNightWakes?.(entry.buildContext())) continue;
        informed.add(observer);
        if (self.alignment === 'evil' && !awakened.includes(observer)) awakened.push(observer);
        recordGameEvent(state, {
          audience: { kind: 'seat', seat: observer }, actorSeat: observer,
          event: { type: 'information.received', recipientSeat: observer, displayRole: entry.plugin.id,
            channel: 'ability', actualMessage: { type: 'nightWake', seat: self.seat } },
        });
      }
    };

    let approvedChoice: { actionId: string; targets?: readonly number[]; role?: string; playerApproved?: true } | undefined;
    function decideFor<TResult>(question: FreeformQuestion<TResult>): Promise<TResult>;
    function decideFor<TQuestion extends StorytellerQuestion>(question: TQuestion): Promise<StorytellerAnswer<TQuestion>>;
    async function decideFor(question: StorytellerQuestion): Promise<unknown> {
      const presentation = nextPresentation();
      if (question.type === 'freeform' && question.form?.type === 'confirmation'
        && approvedChoice?.playerApproved && approvedChoice.actionId === presentation.actionId) {
        const approved = approvedChoice;
        const preview = question.reference && typeof question.reference === 'object' && !Array.isArray(question.reference)
          ? question.reference as Record<string, unknown> : {};
        const targets = Array.isArray(preview.targets) ? preview.targets : undefined;
        const role = typeof preview.role === 'string' ? preview.role : undefined;
        const soberPass = preview.action === 'selfDrunk' && preview.drunk === false && approved.targets?.length === 0
          && targets?.length === 1 && targets[0] === self.seat;
        if (preview.action !== 'reviewChoice' && (targets !== undefined || role !== undefined || approved.targets?.length === 0)
          && (soberPass || (targets ? targets.length === approved.targets?.length && targets.every((seat, i) => seat === approved.targets![i])
            : !approved.targets?.length))
          && role === approved.role) {
          approvedChoice = undefined;
          return question.schema.parse({ confirmed: true });
        }
      }
      const { actorSeat: _requestedActor, ...content } = question;
      const attributed = { ...content, presentation, ...(isStoryteller ? {} : { actorSeat: self.seat }), roleId: ability.role };
      if (question.type === 'freeform' && question.form?.type === 'grimoire') {
        const perceptionRoles = grimoirePerceptions(registry, question.form.roles);
        const form = { ...question.form, perceptionRoles, perceivedRoles: [...new Set(Object.values(perceptionRoles).flat())] };
        const valid = () => plugin?.grimoire?.access === true && ability.active && mode === 'actual';
        return gateway.open({ kind: 'storyteller', id: nextDecisionId(),
          question: { ...attributed, form },
          parse: answer => parseGrimoireAnswer(form, answer),
          grimoireCapability: { valid, project: rows => {
            if (!valid()) return undefined;
            let projected: readonly import('../storyteller/decision-point.js').GrimoireSeat[] = structuredClone(rows);
            for (const owner of state.players) {
              const project = registry.get(owner.role)?.grimoire?.project;
              if (!project || !abilityPresent(state, registry, owner)) continue;
              const context = buildContext(owner);
              const next = project({ self: context.self, players: context.players, state: context.state, ability: context.ability }, { observer: self.seat, players: projected });
              if (!next) return undefined;
              projected = structuredClone(next);
            }
            return context.interactions.projectGrimoire({ observer: self.seat, abilityRole: ability.role, players: projected });
          }},
        });
      }
      const answer = await decide(attributed);
      if (granted?.allowStorytellerOverrideChoice && question.type === 'choosePlayer') approvedChoice = {
        ...(approvedChoice?.actionId === presentation.actionId ? approvedChoice : {}),
        actionId: presentation.actionId, targets: (answer as readonly PlayerRef[]).map(player => player.seat),
      };
      const choiceReview = question.type === 'freeform' && question.reference && typeof question.reference === 'object'
        && 'action' in question.reference && question.reference.action === 'reviewChoice';
      const recorded = question.type === 'freeform' && question.form?.type === 'madness' ? (answer as { execute: boolean }).execute
        : question.type === 'freeform' && question.form?.type === 'confirmation' ? choiceReview ? (answer as { confirmed: boolean }).confirmed : true
          : question.type === 'choosePlayer'
            ? (answer as readonly PlayerRef[]).map(player => player.seat)
            : question.type === 'chooseRole' ? (answer as Role).id : answer;
      emitTruth(journalEventSchema.parse({
        type: 'ruling.made', abilityKey: activeAction?.key ?? 'decision',
        role: ability.role, rule: question.type, answer: recorded,
      }), presentation);
      return answer;
    }
    const storyteller: Storyteller = {
      decide: decideFor,
    };

    // 座位序即数组序；死人也留在里面，alive 是权威生死、不套登记谎。

    const identityResolver = createIdentityRegistrationResolver(state, {
      registry,
      getActionId,
      ...reactionContexts,
      cacheRevision: () => effects.revision,
    });

    const readIdentity = async (target: PlayerRef, reading: IdentityReading, purpose?: RegistrationPurpose, queryOptions?: { readonly queryId: string; readonly comparedRole?: string }) => {
      if (!activeAction && !implicitAction) nextPresentation();
      const originatingAction = activeAction ?? implicitAction!;
      const query: RegistrationQuery = Object.freeze({
        askerSeat: self.seat, abilityRole: ability.role, abilityInstanceId: ability.instanceId,
        abilityMode: ability.mode, targetSeat: target.seat, reading,
        actionId: originatingAction.id, actionKey: originatingAction.key,
        ...(queryOptions ? { queryId: queryOptions.queryId } : {}),
        ...(queryOptions?.comparedRole ? { comparedRole: queryOptions.comparedRole } : {}),
        ...(purpose ? { purpose } : {}),
      });
      const selected = await reservation?.consume(query);
      if (selected) return selected;
      const parent = activeAction;
      activeAction = originatingAction;
      try {
        return await identityResolver(target, reading, self.seat, query);
      } finally {
        activeAction = parent;
      }
    };
    const registrationPlans = createRegistrationPlanner(state, {
      registry, ...reactionContexts,
      nextPlanId: () => `${state.gameId}:information-query:${++registrationPlanSeq}`,
      authority: () => JSON.stringify([effects.revision, state.phase, state.dayNumber, state.players,
          [...pluginStates], state.ruleState, state.retainedAbilities, state.arbitraryDeathNight,
          state.grantedAbilities, state.silencedAbilities, state.demonHolderSeat]),
      source: () => {
        const presentation = activeAction ?? implicitAction;
        if (!presentation) nextPresentation();
        const action = activeAction ?? implicitAction!;
        return { actionId: action.id, actionKey: action.key, askerSeat: self.seat,
          abilityRole: ability.role, abilityInstanceId: ability.instanceId, abilityMode: ability.mode };
      },
    });
    const scopedStatusResolver = options.setupDependencies?.size
      ? createStatusRegistrationResolver(state, { registry, getActionId, ...reactionContexts }) : statusResolver;
    const registration: RegistrationContext = {
      ...registrationPlans,
      identity: readIdentity,
      status: (target) => scopedStatusResolver(target, self.seat),
      candidates: (filter: CandidateFilter = {}) =>
        findCandidates(state, filter, readIdentity),
    };

    const emitTruth = (event: JournalEvent, presentation = nextPresentation()) => recordGameEvent(state, {
      audience: { kind: 'truth' },
      ...(self.seat > 0 ? { actorSeat: self.seat } : {}),
      actionId: presentation.actionId, presentation,
      event,
    });
    const action: ActionContext = {
      get id() { return activeAction?.id; },
      async run(key, operation, runOptions) {
        const parent = activeAction;
        const parentInterrupted = interrupted;
        interrupted = false;
        const parentActionId = runOptions?.parentActionId ?? parent?.id;
        const id = reservation?.actionKey === key && !reservedActionUsed ? reservation.actionId : `${state.gameId}:a${++actionSeq}`;
        if (id === reservation?.actionId) reservedActionUsed = true;
        // Only an opted-in timeline combines a hook's initial question and its named actions.
        const implicitGroup = deps.groupImplicitActions ? implicitAction?.groupId : undefined;
        activeAction = { id, key, ...(parentActionId ? { parentActionId } : {}),
          groupId: (parentActionId ? actions.get(parentActionId)?.groupId : undefined) ?? parent?.groupId
            ?? options.groupId ?? implicitGroup ?? id, nextStep: 0 };
        actions.set(id, activeAction);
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
          if (!parent && pendingIdentities.size) await flushIdentities();
          return result;
        } finally {
          activeAction = parent;
          interrupted = parentInterrupted;
        }
      },
      resolve(result) {
        emitTruth({
          type: 'action.resolved',
          abilityKey: activeAction?.key ?? 'passive',
          role: ability.role,
          ...result,
        });
      },
      state(change) {
        if (isStoryteller) return;
        emitTruth({
          type: 'privateState.changed',
          ownerSeat: self.seat,
          role: ability.role,
          ...change,
        });
      },
      rule(rule) {
        emitTruth({...rule, abilityKey: activeAction?.key ?? 'passive', role: ability.role,
          ...(rule.type === 'information.rulingRecorded' ? { abilityInstanceId: ability.instanceId } : {})});
      },
    };
    async function deliver(recipientSeat: number, info: GameInformation, channel: 'ability' | 'setup', revealSource = false): Promise<void> {
      const actualMessage = gameInformationSchema.parse(info);
      if (recipientSeat === STORYTELLER_SEAT) {
        emitTruth({
          type: 'ruling.made',
          abilityKey: activeAction?.key ?? 'information',
          role: ability.role,
          rule: 'storytellerInformation',
          answer: actualMessage,
        });
        return;
      }
      if (!findPlayer(state, recipientSeat)) {
        throw new EngineContextError(`no player occupies seat ${recipientSeat}`);
      }
      if (actualMessage.type === 'identity' && pendingIdentities.has(recipientSeat)) return;
      if (!allowsInformation(recipientSeat, actualMessage)) return;
      const presentation = nextPresentation();
      const actionId = presentation.actionId;
      const concealedIdentity = plugin?.concealedInformationSource === true;
      const lastIdentity = concealedIdentity ? [...state.journal.entries].reverse().find(entry => entry.event.type === 'information.received'
        && entry.event.recipientSeat === recipientSeat && entry.event.actualMessage.type === 'identity')?.event : undefined;
      const displayRole = concealedIdentity ? actualMessage.type === 'identity' ? actualMessage.role
        : lastIdentity?.type === 'information.received' && lastIdentity.actualMessage.type === 'identity' ? lastIdentity.actualMessage.role : undefined : presentationRole;
      if (channel === 'setup' && actualMessage.type === 'identity' && actionId) {
        const previous = [...state.journal.entries].reverse().find(entry => entry.event.type === 'information.received'
          && entry.event.recipientSeat === recipientSeat);
        if (previous?.actionId === actionId && previous.event.type === 'information.received'
          && JSON.stringify(previous.event.actualMessage) === JSON.stringify(actualMessage)) return;
      }
      if (deps.beforeInformation) await deps.beforeInformation(recipientSeat, actualMessage, actionId);
      if (channel === 'ability' && recipientSeat === self.seat) markWake();
      recordGameEvent(state, {
        audience: { kind: 'seat', seat: recipientSeat },
        ...(recipientSeat === self.seat ? { actorSeat: self.seat } : {}),
        actionId,
        presentation,
        event: {
          type: 'information.received',
          recipientSeat,
          ...((recipientSeat === self.seat || revealSource) && displayRole ? { displayRole } : {}),
          channel,
          actualMessage,
        },
      });
    }
    const notifyChosen = async (targets: readonly PlayerRef[], chooser = { seat: self.seat, alive: current?.alive ?? true }) => {
      if (state.phase !== 'night') return;
      for (const target of targets) {
        const selected = findPlayer(state, target.seat);
        if (!selected) continue;
        for (const entry of activeAbilityBindings(state, registry, reactionContexts, {
          seat: selected.seat,
          includePlayer: player => !isAbilitySilenced(state, registry, player.seat, player.role),
        })) {
          const hook = entry.plugin.hooks.onChosen;
          if (hook) await hook(entry.buildContext(), {
            chooser, role: ability.role, mode: ability.mode,
            targets, nightNumber: state.dayNumber + 1, phase: state.phase,
          });
        }
      }
    };
    const intercept = async (targets: readonly PlayerRef[], actor: number, kind: 'effect' | 'choice', deathTrigger = false) => {
      if (!targets.length || ability.mode !== 'actual' || (!ability.active && !deathTrigger)
        || findPlayer(state, actor)?.alignment !== 'evil') return false;
      for (const binding of activeAbilityBindings(state, registry, reactionContexts)) {
        const hook = state.phase === 'night' && binding.plugin.hooks.onBeforeNightInfluence;
        if (hook && await hook(binding.buildContext(), { actor, targets, kind })) return true;
      }
      for (const seat of new Set(targets.map(p => p.seat))) {
        for (const binding of activeAbilityBindings(state, registry, reactionContexts, { seat })) {
          if (binding.plugin.hooks.onEvilInfluence) await binding.plugin.hooks.onEvilInfluence(binding.buildContext(), { actor, kind });
        }
      }
      if (!activeAction && pendingIdentities.size) await flushIdentities();
      return false;
    };
    const resolveChoice = async (targets: readonly PlayerRef[], choice: ChoosePlayerOptions,
      chooser: PlayerRef = { seat: self.seat, alive: current?.alive ?? true }) => {
      let effective = targets;
      interrupted = false;
      if (state.phase === 'night' && !choice.bypassRedirect && ability.mode === 'actual') {
        const sources = activeAbilityBindings(state, registry, reactionContexts).flatMap(entry => {
          const propose = entry.plugin.hooks.onRedirectChoice;
          return propose ? [{ source: entry.buildContext(), propose }] : [];
        });
        if (sources.length) effective = await redirectChoice(context, targets, sources, state.journal.entries.at(-1)!.seq, choice.choicePurpose, chooser);
      }
      if (!choice.bypassRedirect) interrupted = await intercept(effective, chooser.seat, 'choice');
      await notifyChosen(effective, chooser);
      return effective;
    };
    const choose: ChooseContext = isStoryteller
      ? {
          player: (async (chooseOptions: ChoosePlayerOptions & { readonly optional?: true }) => {
            const picked = await decideFor({
              type: 'choosePlayer',
              prompt: chooseOptions.prompt,
              candidates: chooseOptions.candidates,
              count: chooseOptions.optional ? { min: 0, max: 1 } : { min: 1, max: 1 },
            });
            const [first] = picked;
            if (first) await observePlayerChoice(chooseOptions, [first], targets => notifyChosen(targets));
            return first;
          }) as ChooseContext['player'],
          players: (async (chooseOptions: ChoosePlayersOptions & { readonly optional?: true }) => {
            const picked = await decideFor({
              type: 'choosePlayer',
              prompt: chooseOptions.prompt,
              candidates: chooseOptions.candidates,
              count: chooseOptions.minCount !== undefined ? { min: chooseOptions.minCount, max: chooseOptions.count } : chooseOptions.optional
                ? { min: 0, max: chooseOptions.count, allowedCounts: [0, chooseOptions.count] }
                : { min: chooseOptions.count, max: chooseOptions.count },
            });
            if (chooseOptions.optional && picked.length === 0) return undefined;
            await observePlayerChoice(chooseOptions, picked, targets => notifyChosen(targets));
            return picked;
          }) as ChooseContext['players'],
          role: (async (chooseOptions: ChooseRoleOptions & { readonly optional?: true }) => {
            return decideFor({
              type: 'chooseRole',
              prompt: chooseOptions.prompt,
              candidates: chooseOptions.candidates,
              ...(chooseOptions.optional ? { optional: true } : {}),
            });
          }) as ChooseContext['role'],
        }
      : createChooseContext(
          { ...self, role: presentationRole }, gateway, () => nextPlayerChoiceId(self.seat),
          (choiceKind, selection, presentation, choicePresentation) => {
            markWake();
            const choice = { chooserSeat: self.seat, displayRole: presentationRole, choiceKind, ...extraChoice, ...choicePresentation };
            recordGameEvent(state, {
              audience: { kind: 'seat', seat: self.seat },
              actorSeat: self.seat,
              ...(presentation ? { actionId: presentation.actionId, presentation } : {}),
              event: selection
                ? { type: 'choice.made', ...choice, selection }
                : { type: 'choice.passed', ...choice },
            });
          },
          resolveChoice,
          granted?.allowStorytellerOverrideChoice ? { playerOnly: true } : extraChoice, nextPresentation,
          granted?.allowStorytellerOverrideChoice ? async (question, selected) => {
            if (!ability.active) throw new EngineContextError('choice ability is no longer active');
            const targets = question.type === 'choosePlayer' ? (selected as readonly PlayerRef[]).map(player => player.seat) : undefined;
            const role = question.type === 'chooseRole' ? (selected as Role | undefined)?.id : undefined;
            const previous = approvedChoice?.actionId === question.presentation?.actionId ? approvedChoice : undefined;
            const displayTargets = question.type === 'choosePlayer' ? targets : previous?.targets;
            const displayRole = question.type === 'chooseRole' ? role : previous?.role;
            const answer = await decideFor({ type: 'freeform', form: { type: 'confirmation' },
              prompt: '请确认玩家的选择，或让玩家重新进行选择。',
              reference: { action: 'reviewChoice', ...(displayTargets ? { targets: displayTargets } : {}), ...(displayRole ? { role: displayRole } : {}),
                ...(question.presentation ? { choice: { actionId: question.presentation.actionId, stepIndex: question.presentation.stepIndex } } : {}) },
              schema: { parse(value: unknown) {
                if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 1
                  || typeof (value as { confirmed?: unknown }).confirmed !== 'boolean') throw new EngineContextError('choice review requires { confirmed: boolean }');
                return { confirmed: (value as { confirmed: boolean }).confirmed };
              } },
            });
            if (!ability.active) throw new EngineContextError('choice ability is no longer active');
            if (answer.confirmed && question.presentation) approvedChoice = {
              ...previous, actionId: question.presentation.actionId, playerApproved: true,
              ...(question.type === 'choosePlayer' ? { targets } : { role }),
            };
            return answer.confirmed;
         } : undefined,
          () => context.interactions,
          granted?.hiddenFromOwner === true,
          () => context.publiclyAlive,
        );
    const revival = createRevivalActions(state, {
      getActionId,
      onRevived: async (seat) => {
        const memory = pluginStates.get(seat);
        const restoreUses = (value: unknown): void => {
          if (!value || typeof value !== 'object') return;
          const object = value as Record<string, unknown>;
          delete object.usesRemaining;
          for (const nested of Object.values(object)) restoreUses(nested);
        };
        restoreUses(memory);
        const player = findPlayer(state, seat)!;
        const revived = reactionContexts.buildContext(player);
        await registry.get(player.role)?.hooks.onRevived?.(revived);
        const plans = registry.get(player.role)?.hooks.onNightSchedule?.({
          character: revived.character, self: revived.self, players: revived.players, state: revived.state, ability: revived.ability,
          nightNumber: state.dayNumber + 1, revived: true,
        });
        night.awaken({ seat, alive: true }, { revived: true, ...(plans ? { plans } : {}) });
      },
    });

    const source =
      identity.instanceId as unknown as AbilityRef;
    const hostTags = options.tags ?? [];
    const currentTarget = (target: PlayerRef): PlayerRef => {
      const found = findPlayer(state, target.seat);
      if (!found) throw new EngineContextError(`no player occupies seat ${target.seat}`);
      return Object.freeze({ seat: found.seat, alive: found.alive });
    };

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
      const origin = policy.presentation && actions.get(policy.presentation.actionId);
      for (const target of chosen) {
        await submitDeath({ target, source: policy.instanceId as AbilityRef, sourceSeat, tags: [],
          presentation: origin ? allocatePresentation(origin) : policy.presentation });
      }
    }

    const context: PluginContext = {
      knownIdentityFor: target => { const known = lastKnownIdentity(target.seat); return known ? Object.freeze({ ...known }) : undefined; },
      demons: () => Object.freeze(demonPlayers(state, registry).map(player => snapshot(player))),
      demonHolder: () => { const player = state.demonHolderSeat === undefined ? undefined : findPlayer(state, state.demonHolderSeat);
        return player ? Object.freeze({ seat: player.seat, alive: player.alive }) : undefined; },
      setDemonHolder: seat => { if (mode === 'actual') setDemonHolder(state, seat); },
      collectChoices: request => collectGroupChoices(request, { gateway, nextId: nextDecisionId, nextPresentation,
        ...(extraChoice.grantedByOther ? { concealSeat: seat } : {}),
        validSeat: seat => seat === STORYTELLER_SEAT || !!findPlayer(state, seat),
        resolved: (seat, value, groupId) => {
          const event = { type: 'group-choice.resolved' as const, groupId, seat, visibility: request.visibility,
            ...(value !== undefined ? { value } : {}) };
          // Associate private answers with their invocation, preserving each seat's audience.
          const entry = recordGameEvent(state, {
            ...(request.visibility === 'sealed' && activeAction ? { actionId: activeAction.id } : {}),
            audience: request.visibility === 'public' ? { kind: 'public' }
            : seat === 0 ? { kind: 'truth' } : { kind: 'seat', seat }, event: journalEventSchema.parse(event) });
          if (request.visibility === 'public') deps.onPublicAnnouncement?.(entry);
        } }),
      character: role => registry.get(role),
      get interactions() {
        return createInteractionContext(context, interactionRegistry, (rule, stage) => {
          emitTruth({ type: 'interaction.applied', ruleId: rule.id, revision: rule.revision, stage });
        });
      },
      abilityInstanceIdFor: target => {
        const player = findPlayer(state, target.seat);
        if (!player) throw new EngineContextError('Unknown ability owner');
        return abilityIdentityFor(player).instanceId;
      },
      abilitySpent: target => {
        const player = findPlayer(state, target.seat);
        if (!player) return false;
        const uses = Object.values(pluginStates.get(target.seat)?.usesRemaining ?? {});
        return (uses.length > 0 && uses.every(value => value <= 0))
          || registry.get(player.role)?.hooks.passive?.abilitySpent?.(buildContext(player)) === true;
      },
      attack: { record: declaration => {
        if (!activeAction || state.phase !== 'night') throw new EngineContextError('Attacks require an active night action');
        if (new Set(declaration.targets).size !== declaration.targets.length
          || declaration.targets.some(seat => !findPlayer(state, seat))) throw new EngineContextError('Invalid attack targets');
        emitTruth({ type: 'attack.declared', abilityKey: activeAction.key, role: ability.role, abilityInstanceId: ability.instanceId,
          sourceRole: current?.role ?? ability.role, mode: ability.mode,
          abilityLineage: [...abilityLineage], livingDemonSeats: state.players.filter(player => player.alive && registry.get(player.role)?.team === 'demon').map(player => player.seat),
          batchId: activeAction.id, night: state.dayNumber + 1, kind: declaration.kind, targets: [...declaration.targets],
          ...(declaration.selectedRole ? { selectedRole: declaration.selectedRole } : {}) });
      } },
      chooseFor: target => {
        const player = findPlayer(state, target.seat);
        if (!player) throw new EngineContextError('unknown choice actor');
        // The granted ability is not the chooser's identity. Preserve only their delivered identity.
        const identityReceipt = [...state.journal.entries].reverse().find(entry => entry.event.type === 'information.received'
          && entry.event.recipientSeat === player.seat && entry.event.actualMessage.type === 'identity');
        const displayRole = player.seat === self.seat ? presentationRole : identityReceipt?.event.type === 'information.received' && identityReceipt.event.actualMessage.type === 'identity'
          ? identityReceipt.event.actualMessage.role : 'unknown';
        return createChooseContext({ ...snapshot(player), role: displayRole }, gateway, () => nextPlayerChoiceId(player.seat), (choiceKind, selection, presentation, choicePresentation) => {
          recordGameEvent(state, { audience: { kind: 'seat', seat: player.seat }, actorSeat: player.seat,
            ...(presentation ? { actionId: presentation.actionId, presentation } : {}), event: selection
            ? { type: 'choice.made', chooserSeat: player.seat, displayRole, choiceKind, selection, ...choicePresentation, ...(player.seat !== self.seat ? { grantedByOther: true } : {}) }
            : { type: 'choice.passed', chooserSeat: player.seat, displayRole, choiceKind, ...choicePresentation, ...(player.seat !== self.seat ? { grantedByOther: true } : {}) } });
        }, async (targets, options) => {
          if (options.onChosenWhen) return resolveChoice(targets, options, { seat: player.seat, alive: player.alive });
          return targets;
        }, player.seat !== self.seat ? { grantedByOther: true } : {}, nextPresentation, undefined,
          () => context.interactions, granted?.hiddenFromOwner === true, () => context.publiclyAlive);
      },
      gameFlags: {
        get: key => readonlySnapshot(state.ruleState?.[key] as unknown) as import('../domain/json.js').JsonValue | undefined,
        set: async (key, value) => {
          if (!key || ['__proto__', 'constructor', 'prototype'].includes(key)) throw new EngineContextError('invalid game flag');
          state.ruleState ??= Object.create(null);
          state.ruleState![key] = structuredClone(value);
        },
      },
      retainAbility: async (target, allowedTeams, retainedOptions) => {
        if (!current) throw new EngineContextError('storyteller cannot retain abilities directly');
        const player = findPlayer(state, target.seat);
        if (!player) throw new EngineContextError('unknown retained ability owner');
        const records = state.retainedAbilities ??= [];
        if (!records.some(record => record.sourceInstance === abilityIdentityFor(current).instanceId && record.target === target.seat)) records.push({
          source: self.seat, ...(retainedOptions?.untilDusk ? { untilDusk: true } : {}), sourceRole: current.role,
          sourceInstance: abilityIdentityFor(current).instanceId, target: target.seat,
          teams: [...(allowedTeams ?? [registry.get(player.role)!.team])],
          ...(retainedOptions?.persistAfterSourceDeath ? { persistAfterSourceDeath: true } : {}) });
      },
      releaseRetainedAbility: async target => {
        if (!state.retainedAbilities?.some(record => record.target === target.seat && record.source === self.seat)) return;
        state.retainedAbilities = state.retainedAbilities?.filter(record => record.target !== target.seat || record.source !== self.seat);
        const player = findPlayer(state, target.seat);
        if (player && !player.alive && !abilityPresent(state, registry, player))
          await registry.get(player.role)?.hooks.onAbilityLost?.(reactionContexts.buildContext(player), { reason: 'death' });
      },
      get grantedAbilities() {
        return Object.freeze([...(state.grantedAbilities ?? [])]);
      },
      silenceAbility: async (target, options) => {
        if (mode !== 'actual' || !ability.active) return;
        if (!findPlayer(state, target.seat)) throw new EngineContextError('unknown silence target');
        const records = state.silencedAbilities ??= [];
        if (!records.some(record => record.sourceInstance === identity.instanceId && record.targetSeat === target.seat)) {
          records.push({ sourceSeat: self.seat, sourceInstance: identity.instanceId, sourceRootInstance: rootInstance, sourceRole: role, targetSeat: target.seat,
            ...(options?.untilDeparture ? { untilDeparture: true } : {}), ...(options?.permanent ? { permanent: true } : {}),
            ...(options?.teams ? { teams: [...options.teams] } : {}) });
        }
        await effects.update(identity, pluginState, () => {}, scopedStatus(reactionOptions));
      },
      releaseSilencedAbilities: async () => {
        state.silencedAbilities = state.silencedAbilities?.filter(record => record.sourceInstance !== identity.instanceId);
        await effects.update(identity, pluginState, () => {}, scopedStatus(reactionOptions));
      },
      grantAbility: async (input: GrantAbilityInput): Promise<GrantedAbility> => {
        const targetSeat = input.seat ?? self.seat;
        if (targetSeat !== STORYTELLER_SEAT && !findPlayer(state, targetSeat)) {
          throw new EngineContextError(`no player occupies seat ${targetSeat}`);
        }
        if (!registry.has(input.role)) {
          throw new EngineContextError(`role ${input.role} is not registered`);
        }
        if (registry.get(input.role)?.setup?.rules?.includes('replace-good-with-self') && input.mode !== 'simulated') {
          const recipient = findPlayer(state, targetSeat);
          if (!recipient || recipient.alignment !== 'good' || registry.get(recipient.role)?.team === 'traveler'
            || !context.interactions.allowsRoleChange(recipient, input.role)) throw new RoleChangeError('ineligible collective role recipient');
        }
        if (context.interactions.informationPrerequisite('grantForbidden.' + input.role)) throw new RoleChangeError('forbidden ability grant');
        const id = `${state.gameId}:grant:${++grantSeq}` as AbilityInstanceId;
        const path = input.statePath ?? ['__granted', id];
        if (path.some(segment => !segment || ['__proto__', 'constructor', 'prototype'].includes(segment))) {
          throw new EngineContextError('invalid granted ability state path');
        }
        const granter = input.granter === null
          ? undefined
          : input.granter ?? (granted ? { seat: granted.seat, role: granted.role, instanceId: granted.id }
            : current ? abilityIdentityFor(current) : { seat, role: ability.role, instanceId: identity.instanceId });
        let ancestor = granter;
        const ancestors = new Set<string>();
        while (ancestor) {
          if (ancestor.role === input.role || ancestors.has(ancestor.instanceId)) throw new EngineContextError('recursive ability grant');
          ancestors.add(ancestor.instanceId);
          ancestor = state.grantedAbilities?.find(item => item.id === ancestor!.instanceId)?.granter;
        }
        const grant: GrantedAbility = Object.freeze({
          id,
          seat: targetSeat,
          role: input.role,
          sourceRole: ability.role,
          mode: input.mode ?? ability.mode,
          statePath: Object.freeze([...path]),
          impairmentMode: input.impairmentMode ?? (targetSeat === STORYTELLER_SEAT ? 'none' : 'owner'),
          ...(granter ? { granter: Object.freeze({ ...granter }) } : {}),
          ...(input.persistAfterGranterDeath ? { persistAfterGranterDeath: true } : {}),
          ...(input.persistAfterOwnerDeath ? { persistAfterOwnerDeath: true } : {}),
          ...(input.hiddenFromOwner ? { hiddenFromOwner: true } : {}),
          ...(input.allowStorytellerOverrideChoice ? { allowStorytellerOverrideChoice: true } : {}),
        });
        (state.grantedAbilities ??= []).push(grant);
        const grantedPlugin = registry.get(grant.role);
        // The scheduler enqueues a newly granted first-night ability, even when its
        // usual order has already passed. Do not prompt inside the granter as well.
        const scheduled = state.phase === 'night' && deps.onAbilityGranted && grantedPlugin?.setup?.initialization === 'firstNight';
        const setupIdentity = scheduled ? undefined
          : await grantedPlugin?.hooks.onSetup?.(buildGrantedContext(grant, { setupDependencies: options.setupDependencies }));
        if (!state.grantedAbilities?.some(g => g.id === grant.id)) return grant;
        if (setupIdentity && !grant.hiddenFromOwner && grant.seat !== STORYTELLER_SEAT) {
          const targetOwner = findPlayer(state, grant.seat);
          if (targetOwner) await buildContext(targetOwner).informPlayer({ seat: targetOwner.seat, alive: targetOwner.alive }, { type: 'identity', ...setupIdentity });
        }
        await buildGrantedContext(grant, { setupDependencies: options.setupDependencies }).interactions.onAbilityAcquired();
        if (state.phase === 'night') {
          const planner = grantedPlugin?.hooks.onNightSchedule;
          const grantControl = deps.activeNightControl?.(grant.seat, grant.role, grant) ?? (night !== NO_NIGHT ? night : undefined);
          if (planner && grantControl) {
            const grantCtx = buildGrantedContext(grant);
            const plans = planner({
              character: grantCtx.character, self: grantCtx.self, players: grantCtx.players,
              state: grantCtx.state, ability: grantCtx.ability, nightNumber: state.dayNumber + 1,
            });
            const minOrder = (registry.get(ability.role)?.order ?? 0) + 0.1;
            for (const plan of plans ?? []) {
              grantControl.insert(plan.action, { ...plan, order: Math.max(minOrder, plan.order) });
            }
          }
        }
        deps.onAbilityGranted?.(grant);
        return grant;
      },
      revokeAbility: async (id, reason = 'roleChange') => revokeGrantedAbility(id, reason, reactionOptions),
      nightDeathPolicy: {
        activate: async () => {
          const nightNumber = state.dayNumber + 1;
          if (state.phase !== 'night' || mode !== 'actual' || state.arbitraryDeathNight === nightNumber) return;
          // The first creation owns the ruling even if its source changes role or another Demon is created.
          state.arbitraryDeathNight = nightNumber;
          state.arbitraryDeathSource = { seat: self.seat, role: ability.role, instanceId: identity.instanceId, presentation: nextPresentation() };
        },
        resolve: resolveArbitraryDeaths,
      },
      get informationPolicy() {
        let falseTownsfolk = false;
        for (const entry of activeAbilityBindings(state, registry, contextBuilders())) {
          if (entry.plugin.hooks.passive?.informationPolicy?.(entry.buildContext())?.falseTownsfolk) falseTownsfolk = true;
        }
        return Object.freeze({ falseTownsfolk });
      },
      awakenSelf: markWake,
      checkWin: async () => {
        if (mode !== 'actual') return false;
        if (state.status === 'ended') return true;
        if (deps.onWinCheck) return deps.onWinCheck();
        const result = await evaluateWinCondition(state, { registry, buildContext, buildGrantedContext }, { trigger: 'death', base: baseWinVerdict(state, registry) });
        return result.verdict !== null;
      },
      get clock() { return Object.freeze({ phase: state.phase, dayNumber: state.dayNumber, nightNumber: state.dayNumber + 1 }); },
      get history() { return pluginHistory(state, registry); },
      get nightAwakened() { return Object.freeze([...(state.nightAwakened ?? [])]); },
      get nightExpectedAwakened() { return Object.freeze([...new Set(
        activeAbilityBindings(state, registry, contextBuilders())
          .filter(entry => entry.seat > 0 && entry.plugin.hooks.passive?.expectedNightWake?.(entry.buildContext()))
          .map(entry => entry.seat),
      )]); },
      get inPreSetup() { return deps.inPreSetup?.() === true; },
      get self() {
        if (!current) return storytellerSelf();
        const value = snapshot(current);
        // A retained dead player acts normally. The table and all life counts stay truthful.
        return !current.alive && state.retainedAbilities?.some(r => r.untilDusk && r.target === current.seat)
          ? Object.freeze({ ...value, alive: true, actualAlive: false }) : value;
      },
      get players() {
        return Object.freeze(state.players.map(player => {
          const by = player.registeredAliveBy;
          const alive = isAliveForRules(player) && (!by || (!by.townsfolkOnly || registry.get(player.role)?.team === 'townsfolk') && context.abilityIsEffective({ seat: by.seat, alive: true }, by.role, by.instance));
          return Object.freeze({ ...snapshot(player), actualAlive: player.alive, alive });
        }));
      },
      get publiclyAlive() {
        const life = new Set(state.players.map(player => player.seat));
        for (const entry of state.journal.entries) if (entry.audience.kind === 'public' && entry.event.type === 'life.announced') {
          if (entry.event.alive) life.add(entry.event.seat);
          else life.delete(entry.event.seat);
        }
        return Object.freeze([...life]);
      },
      changeAlignment: async (target, alignment) => {
        const player = findPlayer(state, target.seat);
        if (!player) throw new EngineContextError(`no player occupies seat ${target.seat}`);
        if (alignment === 'evil' && registry.get(player.role)?.setup?.rules?.includes('replace-good-with-self')) return;
        if (player.alignment === alignment || !context.interactions.allowsAlignmentChange(target, alignment)) return;
        const before = player.alignment;
        player.alignment = alignment;
        emitTruth({ type: 'alignment.changed', seat: player.seat, before, after: alignment });
        await notifyAlignmentChange({ seat: player.seat, alive: player.alive }, before, alignment, { setupDependencies: options.setupDependencies });
      },
      appearDead: async () => {
        if (!current) return;
        current.registeredDead = true;
        current.votes = 1;
        emitTruth({ type: 'rule.applied', abilityKey: activeAction?.key ?? 'appearance', role: ability.role, rule: 'appearedDead', targetSeat: self.seat });
      },
      ability,
      simulate: (simulatedRole, relativePath) => {
        const fullPath = [...statePath, ...relativePath];
        if (fullPath.some(segment => !segment || ['__proto__', 'constructor', 'prototype'].includes(segment))) {
          throw new EngineContextError('invalid simulated state path');
        }
        return buildContextFor(seat, simulatedRole, night, {
          setupDependencies: options.setupDependencies,
          ...(options.groupId ? { groupId: options.groupId } : {}),
          ...(options.tags ? { tags: options.tags } : {}),
        }, { statePath: fullPath, parent: identity, rootInstance, lineage: abilityLineage }, granted);
      },
      effectsFor: target => Object.freeze((findPlayer(state, target.seat)?.status.effects ?? []).map(frozenEffect)),
      async triggerAbility(target, requested, event, rootId) {
        if (mode !== 'actual' || !ability.active) return;
        const player = findPlayer(state, target.seat);
        const grants = activeGrantedAbilities(state, registry, { seat: target.seat });
        const deliver = async (recipient: PluginContext) => {
          const provider = recipient.ability.role;
          const hook = registry.get(provider)?.hooks.onAbilityTriggered;
          if (hook && (provider === requested || provides(provider, requested, () => recipient))) {
            await hook(recipient, { ...event, role: requested });
          }
        };
        const controlFor = (provider: RoleId, grant?: GrantedAbility) => deps.activeNightControl?.(target.seat, provider, grant) ?? night;
        if (player && (!rootId || abilityIdentityFor(player).instanceId === rootId) && abilityPresent(state, registry, player)) {
          await deliver(buildContextFor(player.seat, player.role, controlFor(player.role), reactionOptions));
        }
        for (const grant of grants) {
          if (grant.mode !== 'actual' || rootId && grant.id !== rootId || !grantedAbilityPresent(state, registry, grant)) continue;
          await deliver(buildContextFor(grant.seat, grant.role, controlFor(grant.role, grant), reactionOptions, undefined, grant));
        }
      },
      effects: Object.freeze({ get: effects.get }),
      preview: Object.freeze({
        identityMayRegister: (target: PlayerRef) => {
          const player = findPlayer(state, target.seat);
          if (!player) return false;
          if (abilityPresent(state, registry, player) && !!registry.get(player.role)?.hooks.onIdentityRegistration) return true;
          return activeGrantedAbilities(state, registry, { seat: player.seat }).some(grant => !!registry.get(grant.role)?.hooks.onIdentityRegistration);
        },
        effect: (target: PlayerRef, kind: 'drunk' | 'poisoned') => ({ protected: effectImmune({
          target: currentTarget(target), kind, source: identity, tags: plugin?.team === 'demon' ? ['demon-ability'] : [],
        }) }),
        death: async (target: PlayerRef, killOptions?: KillOptions) => {
          const intent = { target: currentTarget(target), source, sourceSeat: killOptions?.sourceSeat ?? (isStoryteller ? null : self.seat),
            ...(killOptions?.demonEffect ? { demonEffect: true } : {}),
            tags: [...new Set<DeathTag>([...hostTags, ...(killOptions?.tags ?? [])])] };
          return previewDeath(state, { registry, ...reactionContexts }, intent);
        },
      }),
      abilityIsEffective: (target, role, rootId) => {
        const player = findPlayer(state, target.seat);
        if (player && (!rootId || abilityIdentityFor(player).instanceId === rootId) && abilityPresent(state, registry, player)) {
          const owner = buildContext(player);
          if (!owner.ability.impaired && (player.role === role || provides(player.role, role, () => owner))) return true;
        }
        return activeGrantedAbilities(state, registry, { seat: target.seat }).some(grant => {
          if (grant.mode !== 'actual' || rootId && grant.id !== rootId || isGrantedAbilityImpaired(state, grant)) return false;
          return grant.role === role || provides(grant.role, role, () => buildGrantedContext(grant));
        });
      },
      abilityProviders: role => Object.freeze(state.players.filter(player => {
        if (player.role === role) return true;
        if (provides(player.role, role, () => buildContext(player))) return true;
        return activeGrantedAbilities(state, registry, { seat: player.seat }).some(grant => grant.mode === 'actual'
          && (grant.role === role || provides(grant.role, role, () => buildGrantedContext(grant))));
      }).map(player => buildContext(player).self)),
      systems: {
        request(systemId, key, night) {
          if (mode !== 'actual' || !current || !granted && abilityIdentityFor(current).instanceId !== rootInstance) return;
          if (!registry.systemAbilities?.some(system => system.id === systemId) || !key.trim()
            || !Number.isSafeInteger(night) || night < state.dayNumber + 1) {
            throw new EngineContextError('invalid system information request');
          }
          const id = JSON.stringify([identity.instanceId, systemId, key, night]);
          if ((state.systemRequests ??= []).some(request => request.id === id)) return;
          state.systemRequests.push({ id, systemId, key, night, sourceRole: ability.role });
          emitTruth({ type: 'rule.applied', abilityKey: key, role: ability.role, rule: 'system-information-requested' });
        },
      },
      scriptRoles: Object.freeze(registry.all().filter(role => !deps.scriptRoles || deps.scriptRoles.includes(role.id)).map(role => Object.freeze({ id: role.id, team: role.team }))),
      update: edit => effects.update({
        ...identity,
        ...(activeAction ? { originActionId: activeAction.id } : {}),
      }, pluginState, draft => {
        const boundState = nestedState(draft.state, statePath, true);
        const result = edit({ state: boundState, effects: draft.effects });
        assertPluginState(boundState);
        return result;
      }, scopedStatus(reactionOptions)),
      registration,
      interceptInfluence: (targets, deathTrigger) => intercept(targets, self.seat, 'effect', deathTrigger),
      observeSelection: targets => notifyChosen(targets),
      storyteller,
      random,
      get state() { return readonlySnapshot(nestedState(pluginState, statePath)); },
      get setup() { return { choices: state.setup.setupChoices?.get(self.seat) ?? {}, initialOutsiderCount: state.setup.initialOutsiderCount ?? initialOutsiderCount }; },
      choose,
      // Death reactions use an ordinary context but may enqueue a newly gained wake.
      night: night === NO_NIGHT ? deps.activeNightControl?.(seat, role, granted) ?? night : night,
      action,
      inform: async (info: GameInformation) => deliver(self.seat, info, 'ability'),
      informAbilityPlayer: async (target: PlayerRef, info: GameInformation, options?: { readonly revealSource?: boolean }) => deliver(target.seat, info, 'ability', options?.revealSource),
      announce: async (text, fact) => {
        const entry = recordGameEvent(state, { audience: { kind: 'public' }, event: {
          type: 'ability.announced', text, ...(fact ? { fact: announcementFactSchema.parse(fact) } : {}),
        } });
        deps.onPublicAnnouncement?.(entry);
      },
      announceLife: async target => {
        const player = findPlayer(state, target.seat);
        if (!player) throw new EngineContextError('unknown life announcement target');
        const latest = state.journal.entries.findLast(entry => entry.audience.kind === 'public'
          && entry.event.type === 'life.announced' && entry.event.seat === player.seat)?.event;
        const alive = isAliveForRules(player);
        if (latest?.type === 'life.announced' && latest.alive === alive) return;
        const entry = recordGameEvent(state, { audience: { kind: 'public' }, event: { type: 'life.announced', seat: player.seat, alive, atDawn: false } });
        deps.onPublicAnnouncement?.(entry);
      },
      informPlayer: async (target: PlayerRef, info: GameInformation) => deliver(target.seat, info, 'setup'),
      kill: async (target: PlayerRef, killOptions?: KillOptions): Promise<DeathOutcome> => {
        if (!killOptions?.tags?.includes('pierce') && !hostTags.includes('pierce')
          && (interrupted || await intercept([target], killOptions?.sourceSeat ?? self.seat, 'effect'))) {
          return { actuallyDied: [], preventedBy: [], chainTriggered: [] };
        }
        const presentation = nextPresentation();
        const tags = [
          ...new Set<DeathTag>([...(killOptions?.delegatedAttack ? [] : hostTags), ...(killOptions?.tags ?? [])]),
        ];
        return submitDeath({
          presentation,
          ...(killOptions?.replaceLethal ? { replaceLethal: killOptions.replaceLethal } : {}),
          ...(killOptions?.secret ? { secret: true } : {}),
          ...(killOptions?.beforeLethal ? { beforeLethal: killOptions.beforeLethal } : {}),
          ...(killOptions?.concealWhileActive ? { secret: true, secretBy: { seat: self.seat, role, instance: rootInstance } } : {}),
          ...(killOptions?.demonEffect ? { demonEffect: true } : {}),
          target,
          actionId: presentation.actionId,
          ...(killOptions?.originActionId ? { originActionId: killOptions.originActionId } : {}),
          ...(killOptions?.hostSeat !== undefined ? { hostSeat: killOptions.hostSeat } : {}),
          source,
          sourceRole: ability.role,
          sourceSeat: killOptions?.sourceSeat ?? (isStoryteller ? null : self.seat),
          tags,
        });
      },
      revive: (target) => revival.revive(target),
      changeRole: async (target, nextRole) => (await changeRoles(context, [{ seat: target.seat, nextRole }], {}, night, true, granted, options.setupDependencies)).get(target.seat),
      changeRoles: (mutations, batchOptions = {}) => changeRoles(context, mutations, batchOptions, night, false, granted, options.setupDependencies),

    };
    return context;
  }

  const systems = createSystemRuntime({
    state, registry, buildContext, buildGrantedContext, decide, random, allowsInformation, beforeInformation: deps.beforeInformation,
    nextActionId: () => `${state.gameId}:system:${++actionSeq}`,
  });
  return { projectRelease: effects.projectRelease, finishRoleCleanup, flushIdentities, expireRetentions, buildContext, buildGrantedContext, buildNightContext, systemView: systems.view, runSystemAction: systems.run,
    prepareDeclarationRegistration: (player, review) => prepareDeclarationRegistration(state, review, {
      registry, buildContext, context: buildContext(player), actionId: `${state.gameId}:a${++actionSeq}`,
      queryId: `${state.gameId}:declaration-query:${++registrationPlanSeq}`,
      snapshot: () => {
        const { journal: _journal, ...game } = state;
        return { revision: effects.revision, game, memories: [...pluginStates] };
      },
    }),
  };
}

/** Read a bound memory path without creating it; only transaction drafts use create. */
function nestedState(root: PluginState, path: readonly string[], create = false): PluginState {
  let current = root;
  for (const key of path) {
    const value = current[key];
    if (value === undefined) {
      const created: PluginState = {};
      if (create) current[key] = created;
      current = created;
    } else if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      current = value as PluginState;
    } else {
      throw new EngineContextError(`simulated state path ${path.join('.')} must contain objects`);
    }
  }
  return current;
}

async function findCandidates(
  state: GameState,
  filter: CandidateFilter,
  identity: (
    target: PlayerRef,
    reading: IdentityReading,
    purpose?: RegistrationPurpose,
  ) => Promise<{
    role: RoleId;
    team: Team;
    alignment: Alignment;
  }>,
): Promise<readonly PlayerRef[]> {
  const needsRole = filter.role !== undefined || filter.team !== undefined;
  const needsAlignment = filter.alignment !== undefined;

  const result: PlayerRef[] = [];
  for (const player of state.players) {
    if (!filter.includeDead && !isAliveForRules(player)) {
      continue;
    }
    if (filter.exclude?.includes(player.seat)) {
      continue;
    }
    const ref = { seat: player.seat, alive: isAliveForRules(player) };
    // 没有任何维度要过滤时，不必触发登记裁定（例如"只要座位列表"）。
    if (!needsRole && !needsAlignment) {
      result.push(ref);
      continue;
    }
    const roleIdentity = needsRole
      ? await identity(ref, 'role', filter.purpose)
      : undefined;
    const alignment = needsAlignment
      ? (await identity(ref, 'alignment', filter.purpose)).alignment
      : undefined;
    if (filter.role !== undefined && roleIdentity?.role !== filter.role) {
      continue;
    }
    if (filter.team !== undefined && roleIdentity?.team !== filter.team) {
      continue;
    }
    if (filter.alignment !== undefined && alignment !== filter.alignment) {
      continue;
    }
    result.push(ref);
  }
  return result;
}

async function observePlayerChoice(
  options: ChoosePlayerOptions,
  targets: readonly PlayerRef[],
  notify: (targets: readonly PlayerRef[], options: ChoosePlayerOptions) => Promise<readonly PlayerRef[] | void>,
): Promise<readonly PlayerRef[]> {
  if (!targets.length || options.onChosenWhen && !await options.onChosenWhen(targets)) return targets;
  return (await notify(targets, options)) ?? targets;
}

function createChooseContext(
  self: SelfPlayerRef,
  gateway: DecisionGateway,
  nextDecisionId: () => DecisionId,
  record: (
    kind: 'player' | 'role',
    selection: { seats: number[] } | { role: string; additionalRoles?: string[] } | undefined,
    presentation?: ActionPresentationRef,
    choicePresentation?: ChoicePresentation
  ) => void,
  selected: (targets: readonly PlayerRef[], options: ChoosePlayerOptions) => Promise<readonly PlayerRef[] | void>,
  origin: PlayerChoiceOrigin = {},
  nextPresentation?: () => ActionPresentationRef,
  review?: (question: ChoosePlayerQuestion | ChooseRoleQuestion, selected: unknown) => Promise<boolean>,
  interactions?: () => PluginContext['interactions'],
  concealSource = false,
  publiclyAlive?: () => readonly number[],
): ChooseContext {
  const originals = new WeakMap<PlayerRef, PlayerRef>();
  async function openPlayerChoice(
    options: ChoosePlayerOptions,
    requested: PlayerCountRange,
    paired?: ChooseRoleOptions,
    rolesFor?: (target: PlayerRef) => readonly Role[],
  ): Promise<{ targets: readonly PlayerRef[]; role?: Role; roles?: readonly Role[] }> {
    const policies = interactions?.();
    const legal = policies?.playerChoiceCandidates({ candidates: options.candidates, count: requested.max }) ?? options.candidates;
    const query = { chooserSeat: self.seat, candidates: legal, count: requested.max };
    const requiredSeats = policies?.requiredPlayerSeats(query) ?? [];
    // Player choices here are fixed-size, with an optional pass. A required seat rules out passing.
    const count = requiredSeats.length
      ? { min: requested.allowedCounts ? requested.max : Math.max(requested.min, requiredSeats.length), max: requested.max }
      : requested;
    if (requiredSeats.length && (requiredSeats.length > count.max || new Set(legal.map(p => p.seat)).size < count.min
      || requiredSeats.some(seat => !legal.some(p => p.seat === seat)))) {
      throw new EngineContextError('required players conflict with choice candidates or count');
    }
    const candidates = requiredSeats.length === 1 && count.max === 1 ? legal.filter(p => p.seat === requiredSeats[0]) : legal;
    const assignments = rolesFor && !review ? new Map(candidates.map(target => [target.seat, rolesFor(target)])) : undefined;
    const valid = (targets: readonly PlayerRef[]) => requiredSeats.every(seat => targets.some(p => p.seat === seat))
      && policies?.validatePlayerChoice(targets, query) !== false;
    // The original optional prompt may still offer a pass (e.g. charge). Keep other clients' instructions consistent.
    const prompt = requiredSeats.length && requested.min === 0
      ? `请${count.max > 1 ? '依次' : ''}选择 ${count.min === count.max ? count.max : count.min + '–' + count.max} 名玩家，必须选中${requiredSeats.map(seat => seat + '号').join('、')}。`
      : concealSource ? count.max === 1 ? '请选择一名玩家' : `请选择 ${count.max} 名玩家` : options.prompt;
    let reselect = false;
    for (;;) {
      const disclosed = publiclyAlive?.();
      const question: ChoosePlayerQuestion = {
        ...(nextPresentation ? { presentation: nextPresentation() } : {}),
        ...origin,
        ...choicePresentationFor(options, concealSource),
        actorSeat: self.seat, roleId: self.role,
        type: 'choosePlayer',
        prompt: reselect ? `请重新进行选择。${prompt}` : prompt,
        ...(reselect ? { reselect: true } : {}),
        candidates: candidates.map(({ seat, alive }) => ({ seat, alive: disclosed?.includes(seat) ?? alive })),
        ...(paired && !review ? { pairedRoles: paired.candidates } : {}),
        ...(assignments ? { roleAssignments: Array.from(assignments, ([seat, pool]) => ({ seat, roles: pool.map(r => r.id) })) } : {}),
        ...(requiredSeats.length ? { requiredSeats } : {}),
        count: structuredClone(count),
      };
      const answer = await gateway.open<ChoosePlayerQuestion, readonly PlayerRef[] | { targets: readonly PlayerRef[]; role?: Role; roles?: readonly Role[] }>({
        kind: 'choose',
        ownerSeat: self.seat,
        id: nextDecisionId(),
        question,
        parse: (answer) => {
          // A seat-only answer remains valid for clients that ask for the roles separately.
          if (assignments && answer && typeof answer === 'object' && !Array.isArray(answer)) {
            if (!('seats' in answer) || !Array.isArray(answer.seats) || !answer.seats.every(Number.isInteger)
              || !('roles' in answer) || !Array.isArray(answer.roles) || answer.roles.length !== answer.seats.length
              || !answer.roles.every(id => typeof id === 'string') || new Set(answer.roles).size !== answer.roles.length)
              throw new EngineContextError('invalid role assignments');
            const targets = parsePlayerChoices(answer.seats, candidates, count);
            if (!valid(targets)) throw new EngineContextError('choice violates an active constraint');
            const roles = answer.roles.map((id, i) => canonicalRole(id, assignments.get(targets[i]!.seat)!));
            return { targets, roles };
          }
          const pair = question.pairedRoles && answer && typeof answer === 'object' && 'seats' in answer && 'role' in answer ? answer : undefined;
          if (pair && (!Array.isArray(pair.seats) || !pair.seats.every(Number.isInteger) || typeof pair.role !== 'string'))
            throw new EngineContextError('invalid paired player and role choice');
          const targets = parsePlayerChoices(pair ? pair.seats : answer, candidates.map(({ seat, alive }) => ({ seat, alive })), count);
          if (!valid(targets)) throw new EngineContextError('choice violates an active constraint');
          return pair ? { targets, role: canonicalRole(pair.role, question.pairedRoles!) } : targets;
        },
      });
      const picked = 'targets' in answer ? answer.targets : answer;
      if (review && !await review(question, picked)) {
        reselect = true;
        continue;
      }
      if (!valid(picked)) throw new EngineContextError('reviewed choice violates an active constraint');
      record('player', picked.length ? { seats: picked.map(p => p.seat) } : undefined, question.presentation, choicePresentationFor(question));
      const effective = await observePlayerChoice(options, picked, selected);
      effective.forEach((target, i) => {
        if (target !== picked[i]) originals.set(target, picked[i]!);
      });
      if (!('targets' in answer)) return { targets: effective };
      if (answer.role) {
        record('role', { role: answer.role.id }, nextPresentation?.(), choicePresentationFor(paired!, concealSource));
      }
      answer.roles?.forEach((role, index) => record('role', { role: role.id }, nextPresentation?.(),
        { choiceOperation: 'assign', choiceIndex: index + 1, choiceTotal: picked.length }));
      return { ...answer, targets: effective };
    }
  }

  function choosePlayer(
    options: ChoosePlayerOptions & { readonly optional: true },
  ): Promise<PlayerRef | undefined>;
  function choosePlayer(options: ChoosePlayerOptions): Promise<PlayerRef>;
  async function choosePlayer(
    options: ChoosePlayerOptions & { readonly optional?: boolean },
  ): Promise<PlayerRef | undefined> {
    const count: PlayerCountRange = options.optional
      ? { min: 0, max: 1 }
      : { min: 1, max: 1 };
    const { targets: picked } = await openPlayerChoice(options, count);
    return picked[0];
  }

  function choosePlayers(
    options: ChoosePlayersOptions & { readonly optional: true },
  ): Promise<readonly PlayerRef[] | undefined>;
  function choosePlayers(options: ChoosePlayersOptions): Promise<readonly PlayerRef[]>;
  async function choosePlayers(
    options: ChoosePlayersOptions & { readonly optional?: boolean },
  ): Promise<readonly PlayerRef[] | undefined> {
    const count: PlayerCountRange = options.minCount !== undefined ? { min: options.minCount, max: options.count } : {
      min: options.optional ? 0 : options.count,
      max: options.count,
      ...(options.optional && options.count > 1 ? { allowedCounts: [0, options.count] } : {}),
    };
    const { targets: picked } = await openPlayerChoice(options, count);
    return picked.length === 0 && options.optional ? undefined : picked;
  }

  function chooseRole(
    options: ChooseRoleOptions & { readonly optional: true },
  ): Promise<Role | undefined>;
  function chooseRole(options: ChooseRoleOptions): Promise<Role>;
  async function chooseRole(
    options: ChooseRoleOptions & { readonly optional?: boolean },
  ): Promise<Role | undefined> {
    return (await selectRoles(options))[0];
  }
  async function selectRoles(options: ChooseRoleOptions & { readonly optional?: boolean }, roleSets?: ChooseRoleQuestion['roleSets']): Promise<Role[]> {
    let reselect = false;
    for (;;) {
      const prompt = concealSource ? '请选择一个角色' : options.prompt;
      const question: ChooseRoleQuestion = {
        ...(nextPresentation ? { presentation: nextPresentation() } : {}),
        ...origin,
        ...choicePresentationFor(options, concealSource),
        actorSeat: self.seat, roleId: self.role,
        type: 'chooseRole',
        optional: options.optional === true,
        ...(roleSets && !review ? { roleSets } : {}),
        prompt: reselect ? `请重新进行选择。${prompt}` : prompt,
        ...(reselect ? { reselect: true } : {}),
        candidates: options.candidates,
      };
      const picked = await gateway.open<ChooseRoleQuestion, Role[]>({
        kind: 'choose',
        ownerSeat: self.seat,
        id: nextDecisionId(),
        question,
        parse: (answer) => {
          if (question.roleSets && Array.isArray(answer)) {
            if (!answer.length || !answer.every(id => typeof id === 'string') || new Set(answer).size !== answer.length
              || !question.roleSets.some(set => set.count === answer.length && answer.every(id => set.roles.includes(id)))) {
              throw new EngineContextError('invalid role set');
            }
            return answer.map(id => canonicalRole(id, options.candidates));
          }
          if (answer === null || answer === undefined) {
            if (options.optional) {
              return [];
            }
            throw new EngineContextError('role choice requires an answer');
          }
          return [canonicalRole(answer, options.candidates)];
        },
      });
      const [first, ...rest] = picked;
      if (review && !await review(question, first)) {
        reselect = true;
        continue;
      }
      record('role', first ? { role: first.id, ...(rest.length ? { additionalRoles: rest.map(r => r.id) } : {}) } : undefined,
        question.presentation, choicePresentationFor(question));
      return picked;
    }
  }

  return { player: choosePlayer, players: choosePlayers, role: chooseRole,
    original: target => originals.get(target) ?? target,
    roleSet(options, sets) { return selectRoles({ ...options, optional: true }, sets); },
    assignRoles(options, rolesFor) {
      return openPlayerChoice({ ...options, choiceOperation: 'assign' }, { min: options.count, max: options.count }, undefined, rolesFor);
    },
    async playerAndRole(player, role) {
      const result = await openPlayerChoice(player, { min: 1, max: 1 }, role);
      return { target: result.targets[0]!, role: result.role ?? await chooseRole(role) };
    },
  };
}

function parsePlayerChoices(
  answer: unknown,
  candidates: readonly PlayerRef[],
  count: PlayerCountRange,
): readonly PlayerRef[] {
  if (!Array.isArray(answer)) {
    throw new EngineContextError('player choice must be an array of seats');
  }
  if (!allowsPlayerCount(count, answer.length)) {
    throw new EngineContextError(
      `player choice takes ${count.allowedCounts?.join(' or ') ?? `${count.min}..${count.max}`} players, got ${answer.length}`,
    );
  }
  const picked = answer.map((entry) => canonicalPlayer(entry, candidates));
  if (new Set(picked.map((player) => player.seat)).size !== picked.length) {
    throw new EngineContextError('player choice contains duplicate seats');
  }
  return picked;
}

function canonicalPlayer(answer: unknown, candidates: readonly PlayerRef[]): PlayerRef {
  const seat =
    typeof answer === 'number'
      ? answer
      : typeof answer === 'object' && answer !== null && 'seat' in answer
        ? (answer as { seat: unknown }).seat
        : undefined;
  if (typeof seat !== 'number') {
    throw new EngineContextError('player choice entries must be seat numbers or PlayerRefs');
  }
  const found = candidates.find((candidate) => candidate.seat === seat);
  if (!found) {
    throw new EngineContextError(`seat ${seat} is not among the candidates`);
  }
  return found;
}

function canonicalRole(answer: unknown, candidates: readonly Role[]): Role {
  const id =
    typeof answer === 'string'
      ? answer
      : typeof answer === 'object' && answer !== null && 'id' in answer
        ? (answer as { id: unknown }).id
        : undefined;
  if (typeof id !== 'string') {
    throw new EngineContextError('role choice must be a role id or Role');
  }
  const found = candidates.find((candidate) => candidate.id === id);
  if (!found) {
    throw new EngineContextError(`role ${id} is not among the candidates`);
  }
  return found;
}

function parseStorytellerAnswer(
  question: StorytellerQuestion,
  answer: unknown,
  registry: CharacterRegistry,
): unknown {
  switch (question.type) {
    case 'choosePlayer': {
      const targets = parsePlayerChoices(answer, question.candidates, question.count);
      if (question.atLeastOneOf && !targets.some(p => question.atLeastOneOf!.includes(p.seat)))
        throw new EngineContextError('required group not represented');
      return targets;
    }
    case 'chooseAlignment':
      if (answer === 'good' || answer === 'evil') {
        return answer;
      }
      throw new EngineContextError(`alignment answer must be good or evil`);
    case 'chooseRole':
      return canonicalRole(answer, question.candidates);
    case 'registerPlayer':
      return parseRegistration(answer, question.allowed, registry);
    case 'freeform':
      return question.schema.parse(answer);
  }
}

function parseRegistration(
  answer: unknown,
  allowed: readonly RegistrationOption[],
  registry: CharacterRegistry,
): RegistrationOption {
  if (typeof answer !== 'object' || answer === null || Array.isArray(answer)) {
    throw new EngineContextError('registration answer must be an object');
  }
  const raw = answer as Record<string, unknown>;
  const option: {
    role?: RoleId;
    team?: Team;
    alignment?: Alignment;
  } = {};

  for (const key of Object.keys(raw)) {
    if (key !== 'role' && key !== 'team' && key !== 'alignment') {
      throw new EngineContextError(`registration answer has an unexpected field "${key}"`);
    }
  }
  if ('role' in raw) {
    if (typeof raw.role !== 'string' || !registry.has(raw.role)) {
      throw new EngineContextError('registration answer has an unknown role');
    }
    option.role = raw.role;
  }
  if ('team' in raw) {
    if (typeof raw.team !== 'string' || !TEAMS.includes(raw.team as Team)) {
      throw new EngineContextError('registration answer has an unknown team');
    }
    option.team = raw.team as Team;
  }
  if ('alignment' in raw) {
    if (raw.alignment !== 'good' && raw.alignment !== 'evil') {
      throw new EngineContextError('registration answer has an unknown alignment');
    }
    option.alignment = raw.alignment;
  }

  if (allowed.length > 0) {
    if (Object.keys(option).length === 0) {
      throw new EngineContextError(
        'registration answer must pick at least one of role/team/alignment',
      );
    }
    if (!allowed.some((candidate) => matchesOption(option, candidate))) {
      throw new EngineContextError('registration answer is not among the allowed options');
    }
  }
  return option;
}

/**
 * 答案必须是某条允许选项的逐维子集：答案里出现的每个维度都要在那条选项里
 * 出现且相等，选项没写的维度答案不得自行补上 —— 说书人只能在插件给出的
 * 登记菜单里挑，不能替插件发明它没允许的登记结果。
 */
function matchesOption(answer: RegistrationOption, allowed: RegistrationOption): boolean {
  if (answer.role !== undefined && answer.role !== allowed.role) {
    return false;
  }
  if (answer.team !== undefined && answer.team !== allowed.team) {
    return false;
  }
  if (answer.alignment !== undefined && answer.alignment !== allowed.alignment) {
    return false;
  }
  return true;
}
