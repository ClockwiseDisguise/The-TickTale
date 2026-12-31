import type { DeclarationRegistration } from '../day/declaration-review.js';
import { tableOperations } from './context/table.js';
import { tableAlignments } from '../plugin/table-abilities.js';
import type { DeclarationRegistrationReview } from '../day/ability-types.js';
import type { DeathTag } from '../death/death-intent.js';
import type { DeathResolver } from '../death/death-resolver.js';
import { findPlayer, type GameState } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import type { RoleId } from '../domain/role.js';
import { createInteractionContext } from '../interactions/context.js';
import { emptyInteractionRegistry } from '../interactions/registry.js';
import type { GameInformation } from '../journal/index.js';
import type { NightContext } from '../night/night-context.js';
import type { NightControl } from '../night/night-control.js';
import type { NightContextRequest } from '../night/night-pipeline.js';
import type { GrantedAbility } from '../plugin/granted-ability.js';
import type { PluginContext } from '../plugin/plugin-context.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import type { PluginState } from '../plugin/plugin-state.js';
import type { DecisionGateway } from '../ports/decision-gateway.js';
import type { RandomSource } from '../ports/random-source.js';
import { baseWinVerdict, evaluateWinCondition } from '../rules/win-condition.js';
import { setDemonHolder } from '../rules/demon-presence.js';
import { abilityIdentityFor } from '../status/effect-runtime.js';
import type { AbilityInstanceId } from '../status/status-effects.js';
import type { FreeformQuestion, StorytellerAnswer, StorytellerQuestion } from '../storyteller/decision-point.js';
import { createSystemRuntime } from '../system/system-runtime.js';
import type { PlayerKnownIdentity } from '../view/player-view.js';
import { bindAbility, buildPlayerViews, createAbilityQueries, type SimulationBinding } from './context/ability.js';
import { createActionScope, buildLifeSection } from './context/actions.js';
import { buildChoiceSection } from './context/choices.js';
import { buildDeliverySection, createNotificationRuntime } from './context/delivery.js';
import { createGrantRuntime } from './context/grants.js';
import { grantSetupRoles } from './context/masked-choice.js';
import { parseStorytellerAnswer } from './context/parsing.js';
import { createRegistrationService } from './context/registration.js';
import { createRoleLifecycle, type PreviewRuntime } from './context/role-lifecycle.js';
import {
  bindPluginState, createContextEffects, createContextRuntime, EngineContextError, NO_NIGHT,
  type ContextBuilders, type InternalContextOptions,
} from './context/runtime.js';
import { pluginHistory } from './plugin-history.js';

export { EngineContextError };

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

export interface ContextFactoryDeps {
  readonly manualNightObservation?: boolean;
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
  /** 发牌期间的换角只确定认知身份，不触发局中技能。 */
  readonly inDeal?: () => boolean;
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

function createRuntimeContexts(deps: ContextFactoryDeps): ContextFactory & PreviewRuntime {
  const { state, registry, gateway, random, deathResolver, pluginStates, onRoleChanged } = deps;
  // Preview and candidate contexts must never materialize identities after taking an authority snapshot.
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
  const runtime = createContextRuntime(state, pluginStates);

  // These callbacks are lazy. No hook can request a context until all per-game services exist.
  const contextBuilders = (options?: InternalContextOptions): ContextBuilders => ({
    buildContext: player => buildContext(player, options),
    buildGrantedContext: grant => buildGrantedContext(grant, options),
  });
  const defaults = contextBuilders();
  const notifications = createNotificationRuntime({ state, registry, contextBuilders, manualNightObservation: deps.manualNightObservation });
  const { effects, effectImmune } = createContextEffects({
    state, registry, defaults, notifyStatus: notifications.notifyStatus, getActionId: runtime.getActionId,
  });
  const grantRuntime = createGrantRuntime({
    state, registry, runtime, effects, scopedStatus: notifications.scopedStatus, buildContext, buildGrantedContext,
    onAbilityRevoked: deps.onAbilityRevoked,
    onAbilityGranted: deps.onAbilityGranted,
    activeNightControl: deps.activeNightControl,
  });
  const roleLifecycle = createRoleLifecycle({
    state, registry, pluginStates, deps, onRoleChanged, runtime, effects, scopedStatus: notifications.scopedStatus,
    buildContext, contextBuilders, revokeGrantedAbility: grantRuntime.revokeGrantedAbility,
    createPreviewRuntime: overrides => createRuntimeContexts({ ...deps, ...overrides }),
  });
  const { registrationFor, prepareDeclarationFor } = createRegistrationService({
    state, registry, pluginStates, runtime, effects, defaults,
  });
  const queries = createAbilityQueries({ state, registry, pluginStates, defaults, buildContextFor, deps });

  function decide<TResult>(question: FreeformQuestion<TResult>): Promise<TResult>;
  function decide<TQuestion extends StorytellerQuestion>(
    question: TQuestion,
  ): Promise<StorytellerAnswer<TQuestion>>;
  async function decide(question: StorytellerQuestion): Promise<unknown> {
    return gateway.open<StorytellerQuestion, unknown>({
      kind: 'storyteller',
      question,
      id: runtime.nextDecisionId(),
      parse: (answer) => parseStorytellerAnswer(question, answer, registry),
    });
  }

  function buildContext(player: Player, options: InternalContextOptions = {}): PluginContext {
    return buildContextFor(player.seat, player.role, NO_NIGHT, options);
  }

  function buildGrantedContext(grant: GrantedAbility, options: InternalContextOptions = {}): PluginContext {
    return buildContextFor(grant.seat, grant.role, NO_NIGHT, options, undefined, grant);
  }

  function buildNightContext(request: NightContextRequest, options: ContextOptions = {}): NightContext {
    const { owner, granted, night, nightNumber, groupId } = request;
    if (!granted && !owner) throw new EngineContextError('night action requires owner or granted ability');
    if (!granted && request.role !== owner.role) throw new EngineContextError('night action role must match owner role');
    const context = buildContextFor(granted?.seat ?? owner.seat, granted?.role ?? request.role, night, {
      ...options,
      ...(groupId ? { groupId } : {}),
    }, undefined, granted);
    return Object.assign(context, { nightNumber });
  }

  function buildContextFor(
    seat: number,
    role: RoleId,
    night: NightControl,
    options: InternalContextOptions,
    binding?: SimulationBinding,
    granted?: GrantedAbility,
  ): PluginContext {
    const bound = bindAbility({
      state, registry, effects, pluginStateFor: runtime.pluginStateFor, seat, role, night, options, binding, granted,
    });
    const { current, pluginState, identity, rootInstance, ability } = bound;
    const { mode } = ability;
    const reactionOptions = { setupDependencies: options.setupDependencies };
    const reactionContexts = contextBuilders(reactionOptions);
    const getContext = () => context;
    const views = buildPlayerViews({
      state, registry, bound, granted, lastKnownIdentity: roleLifecycle.lastKnownIdentity, getContext,
    });
    const { self } = views;
    const actions = createActionScope({ state, registry, runtime, options, deps, roleLifecycle, bound });
    const { nextPresentation, emitTruth, registrationAction } = actions;
    const markWake = () => notifications.markWake(self);
    const registration = registrationFor({ seat, ability, options, reactionContexts, registrationAction });
    const delivery = buildDeliverySection({
      state, runtime, deps, bound, views, actions, markWake, markRecipientWake: notifications.markRecipientWake,
      allowsInformation: notifications.allowsInformation, isIdentityPending: roleLifecycle.isIdentityPending,
    });
    const grants = grantRuntime.buildGrantSection({
      self, bound, granted, night, reactionOptions, reactionContexts, getContext,
    });
    const choices = buildChoiceSection({
      state, registry, gateway, deps, runtime, roleLifecycle, bound, views, actions, granted, markWake,
      decide, reactionContexts, buildContext, getContext,
    });
    const life = buildLifeSection({
      state, registry, runtime, pluginStates, deathResolver, night, bound, options, reactionContexts,
      effectImmune, decide, nextPresentation, intercept: choices.intercept,
    });
    const memory = bindPluginState({
      state, pluginState, statePath: bound.statePath, identity, effects, getActionId: runtime.getActionId,
      reactionOptions, scopedStatus: notifications.scopedStatus,
    });

    const scriptRoles = granted?.maskedBy && role === granted.role
      ? grantSetupRoles(registry, role, deps.scriptRoles, state.players, granted.maskedBy) : deps.scriptRoles;
    const context: PluginContext = {
      table: tableOperations(state, ability),
      knownIdentityFor: views.knownIdentityFor,
      demons: views.demons,
      demonHolder: views.demonHolder,
      setDemonHolder: seat => { if (mode === 'actual') setDemonHolder(state, seat); },
      collectChoices: choices.collectChoices,
      character: role => registry.get(role),
      get abilityCandidates() {
        const pool = registry.all().map(plugin => plugin.id);
        return [...new Set([...(deps.scriptRoles ?? []).filter(id => pool.includes(id)), ...pool])];
      },
      get interactions() {
        return createInteractionContext(context, interactionRegistry, (rule, stage) => {
          emitTruth({ type: 'interaction.applied', ruleId: rule.id, revision: rule.revision, stage });
        });
      },
      abilityInstanceIdFor: queries.abilityInstanceIdFor,
      abilitySpent: queries.abilitySpent,
      attack: actions.attack,
      chooseFor: choices.chooseFor,
      gameFlags: memory.gameFlags,
      retainAbility: grants.retainAbility,
      releaseRetainedAbility: grants.releaseRetainedAbility,
      get grantedAbilities() { return grants.grantedAbilities(); },
      silenceAbility: grants.silenceAbility,
      releaseSilencedAbilities: grants.releaseSilencedAbilities,
      grantAbility: grants.grantAbility,
      revokeAbility: grants.revokeAbility,
      nightDeathPolicy: life.nightDeathPolicy,
      get informationPolicy() { return notifications.informationPolicy(); },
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
      get nightExpectedAwakened() { return notifications.expectedNightWakes(); },
      get inPreSetup() { return deps.inPreSetup?.() === true; },
      get self() { return views.readSelf(); },
      get players() { return views.players(); },
      get publiclyAlive() { return views.publiclyAlive(); },
      changeAlignment: async (target, alignment) => {
        const player = findPlayer(state, target.seat);
        if (!player) throw new EngineContextError(`no player occupies seat ${target.seat}`);
        if (alignment === 'evil' && registry.get(player.role)?.setup?.rules?.includes('replace-good-with-self')) return;
        if (player.alignment === alignment || !context.interactions.allowsAlignmentChange(target, alignment)) return;
        if (tableAlignments(context, [{ seat: player.seat, nextRole: player.role, alignment }])[0]?.alignment !== alignment) return;
        const before = player.alignment;
        player.alignment = alignment;
        emitTruth({ type: 'alignment.changed', seat: player.seat, before, after: alignment });
        await roleLifecycle.notifyAlignmentChange({ seat: player.seat, alive: player.alive }, before, alignment, { setupDependencies: options.setupDependencies });
      },
      appearDead: async () => {
        if (!current) return;
        current.registeredDead = true;
        current.votes = 1;
        emitTruth({ type: 'rule.applied', abilityKey: runtime.activeAction?.key ?? 'appearance', role: ability.role, rule: 'appearedDead', targetSeat: self.seat });
      },
      ability,
      simulate: (simulatedRole, relativePath) => {
        const fullPath = [...bound.statePath, ...relativePath];
        if (fullPath.some(segment => !segment || ['__proto__', 'constructor', 'prototype'].includes(segment))) {
          throw new EngineContextError('invalid simulated state path');
        }
        return buildContextFor(seat, simulatedRole, night, {
          setupDependencies: options.setupDependencies,
          ...(options.groupId ? { groupId: options.groupId } : {}),
          ...(options.tags ? { tags: options.tags } : {}),
        }, { statePath: fullPath, parent: identity, rootInstance, lineage: bound.abilityLineage }, granted);
      },
      effectsFor: memory.effectsFor,
      triggerAbility: queries.triggerFor(ability, night, reactionOptions),
      effects: memory.effects,
      preview: life.preview,
      abilityIsEffective: queries.abilityIsEffective,
      abilityProviders: queries.abilityProviders,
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
      scriptRoles: Object.freeze(registry.all().filter(item => (!scriptRoles || scriptRoles.includes(item.id))
        && bound.storytellerPolicy?.allowScriptRole?.(role, item.id, item.team) !== false)
        .map(item => Object.freeze({ id: item.id, team: item.team }))),
      update: memory.update,
      registration,
      interceptInfluence: choices.interceptInfluence,
      observeSelection: choices.observeSelection,
      storyteller: choices.storyteller,
      random,
      get state() { return memory.read(); },
      get setup() {
        return {
          choices: granted?.maskedBy ? {} : state.setup.setupChoices?.get(self.seat) ?? {},
          initialOutsiderCount: state.setup.initialOutsiderCount ?? initialOutsiderCount,
        };
      },
      choose: choices.choose,
      // Death reactions use an ordinary context but may enqueue a newly gained wake.
      night: night === NO_NIGHT ? deps.activeNightControl?.(seat, role, granted) ?? night : night,
      action: actions.action,
      inform: delivery.inform,
      informAbilityPlayer: delivery.informAbilityPlayer,
      announce: delivery.announce,
      announceLife: delivery.announceLife,
      informPlayer: delivery.informPlayer,
      kill: life.kill,
      killTogether: life.killTogether,
      revive: life.revive,
      changeRole: async (target, nextRole) => (await roleLifecycle.changeRoles(
        context, [{ seat: target.seat, nextRole }], {}, night, true, granted, options.setupDependencies,
      )).get(target.seat),
      changeRoles: (mutations, batchOptions = {}) => roleLifecycle.changeRoles(
        context, mutations, batchOptions, night, false, granted, options.setupDependencies,
      ),
    };
    return context;
  }

  const systems = createSystemRuntime({
    state, registry, buildContext, buildGrantedContext, decide, random,
    allowsInformation: notifications.allowsInformation, beforeInformation: deps.beforeInformation,
    markRecipientWake: notifications.markRecipientWake,
    nextActionId: runtime.nextSystemActionId,
  });
  return {
    projectRelease: effects.projectRelease,
    finishRoleCleanup: roleLifecycle.finishRoleCleanup,
    flushIdentities: roleLifecycle.flushIdentities,
    expireRetentions: roleLifecycle.expireRetentions,
    buildContext, buildGrantedContext, buildNightContext,
    systemView: systems.view, runSystemAction: systems.run,
    prepareDeclarationRegistration: prepareDeclarationFor,
  };
}
