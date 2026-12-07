import { createSystemRuntime } from '../system/system-runtime.js';
import { grimoirePerceptions, parseGrimoireAnswer } from '../plugin/grimoire.js';
import { previewDeath } from '../death/death-preview.js';
import { createRegistrationPlanner } from '../registration/registration-options.js';
import { prepareDeclarationRegistration, type DeclarationRegistration } from '../day/declaration-review.js';
import type { DeclarationRegistrationReview } from '../day/ability-types.js';
import type { ActionPresentationRef, ChoicePresentation } from '../action/presentation.js';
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
import type { Role, RoleId } from '../domain/role.js';
import { statusOf } from '../domain/status.js';
import { recordGameEvent } from '../journal/index.js';
import {gameInformationSchema, journalEventSchema} from '../journal/index.js';
import { createInteractionContext } from '../interactions/context.js';
import { emptyInteractionRegistry } from '../interactions/registry.js';
import { abilityPresent } from '../plugin/ability-presence.js';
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
import { changePlayerRole, RoleChangeError } from '../rules/role-change.js';
import { abilityIdentityFor, createEffectRuntime } from '../status/effect-runtime.js';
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
  readonly onRoleChanged?: (seat: number) => void;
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
  /**
   * 夜晚专用构建器：在基础上下文上补 `nightNumber` 与当晚的
   * `NightControl`。self 始终读取当前真实角色；ability.role 记录条目的角色。
   */
  buildNightContext(request: NightContextRequest, options?: ContextOptions): NightContext;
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

  function effectImmune(intent: EffectIntent): boolean {
    for (const protector of [...state.players].sort((a, b) => a.seat - b.seat)) {
      if (!abilityPresent(state, registry, protector)) continue;
      const predicate = registry.get(protector.role)?.hooks.passive?.effectImmunity;
      if (!predicate) continue;
      const result = predicate(buildContext(protector), intent);
      if (typeof result !== 'boolean') throw new EngineContextError('effect immunity must return a synchronous boolean');
      if (result) return true;
    }
    return false;
  }

  const getActionId = () => activeAction?.id;
  const effects = createEffectRuntime(state, async event => {
    for (const observer of [...state.players].sort((a, b) => a.seat - b.seat)) {
      const hook = registry.get(observer.role)?.hooks.onStatusChanged;
      if (!hook) continue;
      const target = findPlayer(state, event.player.seat)!;
      await hook(buildContext(observer), Object.freeze({
        ...event,
        player: Object.freeze({ seat: target.seat, alive: target.alive }),
        after: Object.freeze(statusOf(target)),
      }));
    }
  }, getActionId, {
    tagsFor: source => registry.get(source.role)?.team === 'demon' ? ['demon-ability'] : [],
    immune: effectImmune,
  });
  const statusResolver = createStatusRegistrationResolver(state, {
    registry,
    getActionId,
    buildContext: (player) => buildContext(player),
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

  function buildContext(player: Player, options: ContextOptions = {}): PluginContext {
    return buildContextFor(player, player.role, NO_NIGHT, options);
  }

  /**
   * `ctx.changeRole` 的生产实现：未注册的角色在进入宿主入口之前就报错，
   * 免得换出一个后续建不了上下文的角色；其余机械失败（空座位）由
   * `changePlayerRole` 自己抛。
   */
  async function changeRole(target: PlayerRef, nextRole: RoleId, night:NightControl=NO_NIGHT): Promise<{role:RoleId;alignment:SelfPlayerRef['alignment']}> {
    if (!registry.has(nextRole)) {
      throw new RoleChangeError(`role ${nextRole} is not registered`);
    }
    const targetPlayer=findPlayer(state,target.seat);
    if(!targetPlayer)throw new RoleChangeError(`no player occupies seat ${target.seat}`);
    const previous = targetPlayer.role;
    await changePlayerRole(
      state,
      { registry, buildContext: (player) => buildContext(player) },
      target.seat,
      nextRole,
      { getActionId },
    );
    const player = findPlayer(state, target.seat)!;
    if (previous === nextRole) return {role:nextRole,alignment:player.alignment};
    const memory = pluginStates.get(player.seat);
    if (memory) delete memory.usesRemaining;
    state.retainedAbilities = state.retainedAbilities?.filter(record => record.target !== target.seat || record.teams.includes(registry.get(nextRole)!.team));
    const initialized = await registry.get(nextRole)?.hooks.onSetup?.(buildContext(player));
    if (initialized) {
      const message: GameInformation = {type:'identity',...initialized};
      if (deps.beforeInformation) await deps.beforeInformation(player.seat,message,getActionId());
      recordGameEvent(state,{audience:{kind:'seat',seat:player.seat},...(getActionId()?{actionId:getActionId()}:{}),event:{type:'information.received',recipientSeat:player.seat,channel:'setup',actualMessage:message}});
    }
    onRoleChanged?.(player.seat);
    if(state.phase==='night'){
      const fresh=buildContext(player);
      const plans=registry.get(nextRole)?.hooks.onNightSchedule?.({self:fresh.self,players:fresh.players,state:fresh.state,ability:fresh.ability,nightNumber:state.dayNumber+1,revived:true});
      night.awaken({seat:player.seat,alive:player.alive},{revived:true,...(plans?{plans}:{})});
    }
    for (const observer of state.players) {
      const hook = registry.get(observer.role)?.hooks.onRoleChanged;
      if (hook) await hook(buildContext(observer), {player:{seat:player.seat,alive:player.alive},before:previous,after:nextRole});
    }
    return initialized ?? {role:nextRole,alignment:player.alignment};
  }

  function buildNightContext(
    request: NightContextRequest,
    options: ContextOptions = {},
  ): NightContext {
    if (request.role !== request.owner.role) throw new EngineContextError('night action role must match owner role');
    return Object.assign(buildContextFor(request.owner, request.role, request.night, { ...options, ...(request.groupId ? { groupId: request.groupId } : {}) }), {
      nightNumber: request.nightNumber,
    });
  }

  function buildContextFor(
    player: Player,
    role: RoleId,
    night: NightControl,
    options: ContextOptions,
    binding?: { readonly statePath: readonly string[]; readonly parent: AbilityIdentity; readonly mode?: 'actual' | 'simulated'; readonly rootInstance?: string; readonly lineage: readonly import('../interactions/types.js').AbilityLineageEntry[] },
  ): PluginContext {
    const current = findPlayer(state, player.seat);
    if (!current) {
      throw new EngineContextError(`no player occupies seat ${player.seat}`);
    }
    const plugin = registry.get(role);
    if (!plugin) {
      throw new EngineContextError(
        `role ${role} of seat ${player.seat} is not registered`,
      );
    }
    const pluginState = pluginStates.get(player.seat);
    if (!pluginState) {
      throw new EngineContextError(`no plugin state for seat ${player.seat}`);
    }

    const statePath = binding?.statePath ?? [];
    const identity: AbilityIdentity = binding ? Object.freeze({
      instanceId: `${binding.parent.instanceId}:${binding.mode ?? 'simulated'}:${role}:${JSON.stringify(statePath)}` as AbilityInstanceId,
      seat: current.seat, role,
    }) : abilityIdentityFor(current, role);
    const rootInstance = binding?.rootInstance ?? binding?.parent.instanceId ?? identity.instanceId;
    const mode = binding ? binding.mode ?? 'simulated' : 'actual' as const;
    const abilityLineage = Object.freeze([...(binding?.lineage ?? []), Object.freeze({role, mode})]);
    const ability = Object.freeze({ instanceId: identity.instanceId, role, mode,
      get active() { return abilityIdentityFor(current).instanceId === rootInstance && abilityPresent(state, registry, current); } });
    function snapshot(present: Player): SelfPlayerRef {
      const actual = registry.get(present.role);
      if (!actual) throw new EngineContextError(`role ${present.role} of seat ${present.seat} is not registered`);
      return Object.freeze({
        seat: present.seat, alive: present.alive, role: present.role,
        team: actual.team, alignment: present.alignment, status: Object.freeze(statusOf(present)),
      });
    }
    const self = snapshot(current);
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
      if (state.phase !== 'night') return;
      const awakened = state.nightAwakened ??= [];
      if (!awakened.includes(self.seat)) awakened.push(self.seat);
    };

    function decideFor<TResult>(question: FreeformQuestion<TResult>): Promise<TResult>;
    function decideFor<TQuestion extends StorytellerQuestion>(question: TQuestion): Promise<StorytellerAnswer<TQuestion>>;
    async function decideFor(question: StorytellerQuestion): Promise<unknown> {
      const presentation = nextPresentation();
      if (question.type === 'freeform' && question.form?.type === 'grimoire') {
        const perceptionRoles = grimoirePerceptions(registry, question.form.roles);
        const form = {...question.form, perceptionRoles, perceivedRoles: [...new Set(Object.values(perceptionRoles).flat())]};
        const valid = () => plugin?.grimoire?.access === true && ability.active && mode === 'actual';
        return gateway.open({kind:'storyteller', id:nextDecisionId(),
          question:{...question,form,presentation,actorSeat:self.seat,roleId:ability.role},
          parse: answer => parseGrimoireAnswer(form, answer),
          grimoireCapability: { valid, project: rows => {
            if (!valid()) return undefined;
            let projected: readonly import('../storyteller/decision-point.js').GrimoireSeat[] = structuredClone(rows);
            for (const owner of state.players) {
              const project = registry.get(owner.role)?.grimoire?.project;
              if (!project || !abilityPresent(state, registry, owner)) continue;
              const context = buildContext(owner);
              const next = project({self:context.self, players:context.players, state:context.state, ability:context.ability}, {observer:self.seat, players:projected});
              if (!next) return undefined;
              projected = structuredClone(next);
            }
            return context.interactions.projectGrimoire({observer:self.seat,abilityRole:ability.role,players:projected});
          }},
        });
      }
      const answer = await decide({ ...question, presentation, actorSeat: self.seat, roleId: ability.role });
      const recorded = question.type === 'freeform' && question.form?.type === 'madness' ? (answer as {execute:boolean}).execute : question.type === 'freeform' && question.form?.type === 'confirmation' ? true : question.type === 'choosePlayer'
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
      buildContext: (target) => buildContext(target),
      cacheRevision: () => effects.revision,
    });

    const readIdentity = async (target: PlayerRef, reading: IdentityReading, purpose?: RegistrationPurpose, queryOptions?: { readonly queryId: string }) => {
      if (!activeAction && !implicitAction) nextPresentation();
      const originatingAction = activeAction ?? implicitAction!;
      const query: RegistrationQuery = Object.freeze({
        askerSeat: self.seat, abilityRole: ability.role, abilityInstanceId: ability.instanceId,
        abilityMode: ability.mode, targetSeat: target.seat, reading,
        actionId: originatingAction.id, actionKey: originatingAction.key,
        ...(queryOptions ? { queryId: queryOptions.queryId } : {}),
        ...(purpose ? {purpose} : {}),
      });
      const selected = await reservation?.consume(query);
      if (selected) return selected;
      const parent = activeAction;
      activeAction = originatingAction;
      try { return await identityResolver(target, reading, self.seat, query); }
      finally { activeAction = parent; }
    };
    const registrationPlans = createRegistrationPlanner(state, {
      registry, buildContext,
      nextPlanId: () => `${state.gameId}:information-query:${++registrationPlanSeq}`,
      authority: () => JSON.stringify([effects.revision, state.phase, state.dayNumber, state.players,
        [...pluginStates], state.ruleState, state.retainedAbilities, state.arbitraryDeathNight]),
      source: () => {
        const presentation = activeAction ?? implicitAction;
        if (!presentation) nextPresentation();
        const action = activeAction ?? implicitAction!;
        return { actionId: action.id, actionKey: action.key, askerSeat: self.seat,
          abilityRole: ability.role, abilityInstanceId: ability.instanceId, abilityMode: ability.mode };
      },
    });
    const registration: RegistrationContext = {
      ...registrationPlans,
      identity: readIdentity,
      status: (target) => statusResolver(target, self.seat),
      candidates: (filter: CandidateFilter = {}) =>
        findCandidates(state, filter, readIdentity),
    };

    const emitTruth = (event: JournalEvent, presentation = nextPresentation()) => recordGameEvent(state, {
      audience: {kind: 'truth'},
      actorSeat: self.seat,
      actionId: presentation.actionId, presentation,
      event,
    });
    const action: ActionContext = {
      get id() { return activeAction?.id; },
      async run(key, operation, runOptions) {
        const parent = activeAction;
        const parentActionId = runOptions?.parentActionId ?? parent?.id;
        const id = reservation?.actionKey === key && !reservedActionUsed ? reservation.actionId : `${state.gameId}:a${++actionSeq}`;
        if (id === reservation?.actionId) reservedActionUsed = true;
        activeAction = { id, key, ...(parentActionId ? { parentActionId } : {}),
          groupId: (parentActionId ? actions.get(parentActionId)?.groupId : undefined) ?? parent?.groupId ?? options.groupId ?? id, nextStep: 0 };
        actions.set(id, activeAction);
        try {
          emitTruth({
            type: 'action.started',
            abilityKey: key,
            role: ability.role,
            sourceRole: current.role,
            abilityLineage: [...abilityLineage],
            abilityInstanceId: ability.instanceId,
            mode: ability.mode,
            ...(parentActionId ? {parentActionId} : {}),
          });
          return await operation();
        } finally {
          activeAction = parent;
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
      if (!findPlayer(state, recipientSeat)) {
        throw new EngineContextError(`no player occupies seat ${recipientSeat}`);
      }
      const actualMessage = gameInformationSchema.parse(info);
      const actionId = activeAction?.id;
      const concealedIdentity = plugin?.concealedInformationSource === true;
      const lastIdentity = concealedIdentity ? [...state.journal.entries].reverse().find(entry => entry.event.type === 'information.received'
        && entry.event.recipientSeat === recipientSeat && entry.event.actualMessage.type === 'identity')?.event : undefined;
      const displayRole = concealedIdentity ? actualMessage.type === 'identity' ? actualMessage.role
        : lastIdentity?.type === 'information.received' && lastIdentity.actualMessage.type === 'identity' ? lastIdentity.actualMessage.role : undefined : ability.role;
      if(channel==='setup'&&actualMessage.type==='identity'&&actionId){
        const previous=[...state.journal.entries].reverse().find(entry=>entry.event.type==='information.received'&&entry.event.recipientSeat===recipientSeat);
        if(previous?.actionId===actionId&&previous.event.type==='information.received'&&JSON.stringify(previous.event.actualMessage)===JSON.stringify(actualMessage))return;
      }
      if (deps.beforeInformation) await deps.beforeInformation(recipientSeat, actualMessage, actionId);
      if (channel === 'ability' && recipientSeat === self.seat) markWake();
      recordGameEvent(state, {
        audience: {kind: 'seat', seat: recipientSeat},
        ...(actionId ? {actionId} : {}),
        presentation: nextPresentation(),
        event: {
          type: 'information.received',
          recipientSeat,
          ...((recipientSeat === self.seat || revealSource) && displayRole ? {displayRole} : {}),
          channel,
          actualMessage,
        },
      });
    }
    const choose = createChooseContext(
      {...self, role: ability.role}, gateway, () => nextPlayerChoiceId(self.seat),
      (choiceKind, selection, presentation, choicePresentation) => {
        markWake();
        const choice = {chooserSeat: self.seat, displayRole: ability.role, choiceKind, ...choicePresentation};
        recordGameEvent(state, {
          audience: {kind: 'seat', seat: self.seat},
          actorSeat: self.seat,
          ...(presentation ? {actionId: presentation.actionId, presentation} : {}),
          event: selection
            ? {type: 'choice.made', ...choice, selection}
            : {type: 'choice.passed', ...choice},
        });
      },
      async targets => {
        if (state.phase !== 'night') return;
        for (const target of targets) {
          const selected = findPlayer(state, target.seat);
          const hook = selected && registry.get(selected.role)?.hooks.onChosen;
          if (selected && hook) await hook(buildContext(selected), {
            chooser: { seat: self.seat, alive: current.alive }, role: ability.role, mode: ability.mode,
            targets, nightNumber: state.dayNumber + 1, phase: state.phase,
          });
        }
      },
      {}, nextPresentation,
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
        const revived = buildContext(player);
        await registry.get(player.role)?.hooks.onRevived?.(revived);
        const plans = registry.get(player.role)?.hooks.onNightSchedule?.({
          self: revived.self, players: revived.players, state: revived.state, ability: revived.ability,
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
      if (state.phase !== 'night' || state.arbitraryDeathNight !== state.dayNumber + 1 || !policy) return;
      const chosen = await decide({ type: 'choosePlayer', prompt: '新恶魔诞生：选择此时额外死亡的玩家（可不选）；额外死亡由麻脸巫婆造成，原恶魔击杀另行裁定',
        actorSeat: policy.seat, roleId: policy.role, candidates: state.players.filter(value => value.alive).map(value => ({ seat: value.seat, alive: true })), count: { min: 0, max: state.players.filter(value => value.alive).length } });
      for (const target of chosen) await deathResolver.submit({ target, source: policy.instanceId as AbilityRef, sourceSeat: policy.seat, tags: [] });
    }

    const context: PluginContext = {
      get interactions() { return createInteractionContext(context, interactionRegistry, (rule,stage)=>{emitTruth({type:'interaction.applied',ruleId:rule.id,revision:rule.revision,stage});}); },
      abilityInstanceIdFor: target => { const player=findPlayer(state,target.seat); if(!player)throw new EngineContextError('Unknown ability owner'); return abilityIdentityFor(player).instanceId; },
      attack: { record: declaration => {
        if(!activeAction || state.phase!=='night')throw new EngineContextError('Attacks require an active night action');
        if(new Set(declaration.targets).size!==declaration.targets.length || declaration.targets.some(seat=>!findPlayer(state,seat)))throw new EngineContextError('Invalid attack targets');
        emitTruth({type:'attack.declared',abilityKey:activeAction.key,role:ability.role,abilityInstanceId:ability.instanceId,sourceRole:current.role,mode:ability.mode,
          abilityLineage:[...abilityLineage],livingDemonSeats:state.players.filter(player=>player.alive && registry.get(player.role)?.team==='demon').map(player=>player.seat),
          batchId:activeAction.id,night:state.dayNumber+1,kind:declaration.kind,targets:[...declaration.targets],...(declaration.selectedRole?{selectedRole:declaration.selectedRole}:{})});
      } },
      borrow: (borrowedRole, relativePath) => {
        const fullPath = [...statePath, ...relativePath];
        if (fullPath.some(segment => !segment || ['__proto__', 'constructor', 'prototype'].includes(segment))) throw new EngineContextError('invalid borrowed state path');
        return buildContextFor(current, borrowedRole, night, options, { statePath: fullPath, parent: identity, mode: ability.mode, rootInstance, lineage: abilityLineage });
      },
      chooseFor: target => {
        const player = findPlayer(state, target.seat);
        if (!player) throw new EngineContextError('unknown choice actor');
        // The granted ability is not the chooser's identity. Preserve only their delivered identity.
        const identityReceipt = [...state.journal.entries].reverse().find(entry => entry.event.type === 'information.received'
          && entry.event.recipientSeat === player.seat && entry.event.actualMessage.type === 'identity');
        const displayRole = player.seat === self.seat ? ability.role : identityReceipt?.event.type === 'information.received' && identityReceipt.event.actualMessage.type === 'identity'
          ? identityReceipt.event.actualMessage.role : 'unknown';
        return createChooseContext({ ...snapshot(player), role: displayRole }, gateway, () => nextPlayerChoiceId(player.seat), (choiceKind, selection, presentation, choicePresentation) => {
          recordGameEvent(state, { audience: {kind:'seat',seat:player.seat}, actorSeat:player.seat,
            ...(presentation ? {actionId:presentation.actionId,presentation} : {}), event: selection
            ? {type:'choice.made',chooserSeat:player.seat,displayRole,choiceKind,selection,...choicePresentation, ...(player.seat !== self.seat ? {grantedByOther:true} : {})}
            : {type:'choice.passed',chooserSeat:player.seat,displayRole,choiceKind,...choicePresentation, ...(player.seat !== self.seat ? {grantedByOther:true} : {})} });
        }, async () => {}, player.seat !== self.seat ? { grantedByOther: true } : {}, nextPresentation);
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
        const player = findPlayer(state, target.seat);
        if (!player) throw new EngineContextError('unknown retained ability owner');
        const records = state.retainedAbilities ??= [];
        if (!records.some(record => record.sourceInstance === abilityIdentityFor(current).instanceId && record.target === target.seat)) records.push({ source: self.seat, sourceRole: current.role, sourceInstance: abilityIdentityFor(current).instanceId, target: target.seat, teams: [...(allowedTeams ?? [registry.get(player.role)!.team])], ...(retainedOptions?.persistAfterSourceDeath ? {persistAfterSourceDeath:true}: {}) });
      },
      releaseRetainedAbility: async target => {
        state.retainedAbilities = state.retainedAbilities?.filter(record => record.target !== target.seat || record.source !== self.seat);
        const player=findPlayer(state,target.seat);
        if(player&&!player.alive&&!abilityPresent(state,registry,player))await registry.get(player.role)?.hooks.onAbilityLost?.(buildContext(player),{reason:'death'});
      },
      nightDeathPolicy: {
        activate: async () => { state.arbitraryDeathNight = state.dayNumber + 1; state.arbitraryDeathSource = { seat: self.seat, role: ability.role, instanceId: identity.instanceId }; },
        resolve: resolveArbitraryDeaths,
      },
      get informationPolicy() {
        let falseTownsfolk = false;
        for (const owner of state.players) {
          if (!abilityPresent(state, registry, owner)) continue;
          const policy = registry.get(owner.role)?.hooks.passive?.informationPolicy;
          if (policy?.(buildContext(owner))?.falseTownsfolk) falseTownsfolk = true;
        }
        return Object.freeze({ falseTownsfolk });
      },
      awakenSelf: markWake,
      get clock() { return Object.freeze({ phase: state.phase, dayNumber: state.dayNumber, nightNumber: state.dayNumber + 1 }); },
      get history() { return pluginHistory(state, registry); },
      get nightAwakened() { return Object.freeze([...(state.nightAwakened ?? [])]); },
      get nightExpectedAwakened() { return Object.freeze(state.players.filter(owner=>registry.get(owner.role)?.hooks.passive?.expectedNightWake?.(buildContext(owner))).map(owner=>owner.seat)); },
      get self() { return snapshot(current); },
      get players() { return Object.freeze(state.players.map(player => Object.freeze({ ...snapshot(player), actualAlive: player.alive, alive: player.alive && !player.registeredDead }))); },
      get publiclyAlive() {
        const life = new Set(state.players.map(player => player.seat));
        for (const entry of state.journal.entries) if (entry.audience.kind === 'public' && entry.event.type === 'life.announced') {
          if (entry.event.alive) life.add(entry.event.seat); else life.delete(entry.event.seat);
        }
        return Object.freeze([...life]);
      },
      changeAlignment: async (target, alignment) => {
        const player = findPlayer(state, target.seat);
        if (!player) throw new EngineContextError(`no player occupies seat ${target.seat}`);
        if (player.alignment === alignment || !context.interactions.allowsAlignmentChange(target,alignment)) return;
        const before = player.alignment;
        player.alignment = alignment;
        emitTruth({ type: 'alignment.changed', seat: player.seat, before, after: alignment });
        for(const observer of state.players){const hook=registry.get(observer.role)?.hooks.onAlignmentChanged;if(hook)await hook(buildContext(observer),{player:{seat:player.seat,alive:player.alive},before,after:alignment});}
      },
      appearDead: async () => {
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
        return buildContextFor(current, simulatedRole, night, {
          ...(options.groupId ? { groupId: options.groupId } : {}),
          ...(options.tags ? { tags: options.tags } : {}),
        }, { statePath: fullPath, parent: identity, rootInstance, lineage: abilityLineage });
      },
      effects: Object.freeze({ get: effects.get }),
      preview: Object.freeze({
        identityMayRegister: (target: PlayerRef) => {
          const player = findPlayer(state, target.seat);
          return !!player && abilityPresent(state, registry, player) && !!registry.get(player.role)?.hooks.onIdentityRegistration;
        },
        effect: (target: PlayerRef, kind: 'drunk' | 'poisoned') => ({ protected: effectImmune({
          target: currentTarget(target), kind, source: identity, tags: plugin?.team === 'demon' ? ['demon-ability'] : [],
        }) }),
        death: async (target: PlayerRef, killOptions?: KillOptions) => {
          const intent = { target: currentTarget(target), source, sourceSeat: killOptions?.sourceSeat ?? self.seat,
            tags: [...new Set<DeathTag>([...hostTags, ...(killOptions?.tags ?? [])])] };
          return previewDeath(state, { registry, buildContext }, intent);
        },
      }),
      abilityProviders: role => Object.freeze(state.players.filter(player => {
        if (player.role === role) return true;
        return registry.get(player.role)?.providedAbilities?.(buildContext(player)).includes(role) === true;
      }).map(player => buildContext(player).self)),
      systems: {
        request(systemId, key, night) {
          if (mode !== 'actual' || abilityIdentityFor(current).instanceId !== rootInstance) return;
          if (!registry.systemAbilities?.some(system => system.id === systemId) || !key.trim()
            || !Number.isSafeInteger(night) || night < state.dayNumber + 1) {
            throw new EngineContextError('invalid system information request');
          }
          const id = JSON.stringify([identity.instanceId, systemId, key, night]);
          if ((state.systemRequests ??= []).some(request => request.id === id)) return;
          state.systemRequests.push({ id, systemId, key, night });
          emitTruth({ type: 'rule.applied', abilityKey: key, role: ability.role, rule: 'system-information-requested' });
        },
      },
      scriptRoles: Object.freeze(registry.all().filter(role => !deps.scriptRoles || deps.scriptRoles.includes(role.id)).map(role => Object.freeze({ id: role.id, team: role.team }))),
      update: edit => effects.update({
        ...identity,
        ...(activeAction ? {originActionId: activeAction.id} : {}),
      }, pluginState, draft => {
        const boundState = nestedState(draft.state, statePath, true);
        const result = edit({ state: boundState, effects: draft.effects });
        assertPluginState(boundState);
        return result;
      }),
      registration,
      storyteller,
      random,
      get state() { return readonlySnapshot(nestedState(pluginState, statePath)); },
      setup: { choices: state.setup.setupChoices?.get(self.seat) ?? {}, initialOutsiderCount },
      choose,
      night,
      action,
      inform: async (info: GameInformation) => deliver(self.seat, info, 'ability'),
      informAbilityPlayer: async (target: PlayerRef, info: GameInformation, options?: {readonly revealSource?:boolean}) => deliver(target.seat, info, 'ability', options?.revealSource),
      announce: async (text: string) => { recordGameEvent(state, { audience: {kind:'public'}, event:{type:'ability.announced',text} }); },
      informPlayer: async (target: PlayerRef, info: GameInformation) => deliver(target.seat, info, 'setup'),
      kill: async (target: PlayerRef, killOptions?: KillOptions): Promise<DeathOutcome> => {
        const tags = [
          ...new Set<DeathTag>([...hostTags, ...(killOptions?.tags ?? [])]),
        ];
        return deathResolver.submit({
          presentation: nextPresentation(),
          ...(killOptions?.replaceLethal ? { replaceLethal: killOptions.replaceLethal } : {}),
          target,
          ...(activeAction ? {actionId:activeAction.id}:{}),
          ...(killOptions?.originActionId ? {originActionId:killOptions.originActionId}:{}),
          source,
          sourceSeat: killOptions?.sourceSeat ?? self.seat,
          tags,
        });
      },
      revive: (target) => revival.revive(target),
      changeRole:async (target,nextRole)=>{
        const player=findPlayer(state,target.seat); if(!player)throw new RoleChangeError('Unknown role change target');
        const before=player.role, beforeAlignment=player.alignment, previousInstanceId=abilityIdentityFor(player).instanceId;
        const result=await changeRole(target,nextRole,night);
        if(before!==nextRole)await context.interactions.afterRoleChange({target:{seat:player.seat,alive:player.alive},before,after:nextRole,beforeAlignment,previousInstanceId});
        return result;
      },

    };
    return context;
  }

  const systems = createSystemRuntime({
    state, registry, buildContext, decide, random, beforeInformation:deps.beforeInformation,
    nextActionId: () => `${state.gameId}:system:${++actionSeq}`,
  });
  return { buildContext, buildNightContext, systemView:systems.view, runSystemAction:systems.run,
    prepareDeclarationRegistration: (player, review) => prepareDeclarationRegistration(state, review, {
      registry, buildContext, context: buildContext(player), actionId: `${state.gameId}:a${++actionSeq}`,
      queryId: `${state.gameId}:declaration-query:${++registrationPlanSeq}`,
      snapshot: () => {
        const {journal: _journal, ...game} = state;
        return {revision: effects.revision, game, memories: [...pluginStates]};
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
    if (!filter.includeDead && !player.alive) {
      continue;
    }
    if (filter.exclude?.includes(player.seat)) {
      continue;
    }
    const ref = { seat: player.seat, alive: player.alive };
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

function choicePresentationFor(source: ChoicePresentation): ChoicePresentation {
  return { ...(source.choiceOperation ? { choiceOperation: source.choiceOperation } : {}),
    ...(source.choiceIndex !== undefined ? { choiceIndex: source.choiceIndex } : {}),
    ...(source.choiceTotal !== undefined ? { choiceTotal: source.choiceTotal } : {}) };
}

function createChooseContext(
  self: SelfPlayerRef,
  gateway: DecisionGateway,
  nextDecisionId: () => DecisionId,
  record: (kind:'player'|'role',selection:{seats:number[]}|{role:string}|undefined,presentation?:ActionPresentationRef,choicePresentation?:ChoicePresentation)=>void,
  selected: (targets: readonly PlayerRef[]) => Promise<void>,
  origin: PlayerChoiceOrigin = {},
  nextPresentation?: () => ActionPresentationRef,
): ChooseContext {
  async function openPlayerChoice(
    options: ChoosePlayerOptions,
    count: PlayerCountRange,
  ): Promise<readonly PlayerRef[]> {
    const { prompt, candidates } = options;
    const question: ChoosePlayerQuestion = {
      ...(nextPresentation ? { presentation: nextPresentation() } : {}),
      ...origin,
      ...choicePresentationFor(options),
      actorSeat: self.seat, roleId: self.role,
      type: 'choosePlayer',
      prompt,
      candidates: candidates.map(({ seat, alive }) => ({ seat, alive })),
      count: structuredClone(count),
    };
    const picked = await gateway.open<ChoosePlayerQuestion, readonly PlayerRef[]>({
      kind: 'choose',
      ownerSeat: self.seat,
      id: nextDecisionId(),
      question,
      parse: (answer) => parsePlayerChoices(answer, candidates.map(({ seat, alive }) => ({ seat, alive })), count),
    });
    record('player',picked.length ? {seats:picked.map(p=>p.seat)}:undefined,question.presentation,choicePresentationFor(question));
    await selected(picked);
    return picked;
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
    const picked = await openPlayerChoice(options, count);
    return picked[0];
  }

  function choosePlayers(
    options: ChoosePlayersOptions & { readonly optional: true },
  ): Promise<readonly PlayerRef[] | undefined>;
  function choosePlayers(options: ChoosePlayersOptions): Promise<readonly PlayerRef[]>;
  async function choosePlayers(
    options: ChoosePlayersOptions & { readonly optional?: boolean },
  ): Promise<readonly PlayerRef[] | undefined> {
    const count: PlayerCountRange = {
      min: options.optional ? 0 : options.count,
      max: options.count,
      ...(options.optional && options.count > 1 ? { allowedCounts: [0, options.count] } : {}),
    };
    const picked = await openPlayerChoice(options, count);
    return picked.length === 0 && options.optional ? undefined : picked;
  }

  function chooseRole(
    options: ChooseRoleOptions & { readonly optional: true },
  ): Promise<Role | undefined>;
  function chooseRole(options: ChooseRoleOptions): Promise<Role>;
  async function chooseRole(
    options: ChooseRoleOptions & { readonly optional?: boolean },
  ): Promise<Role | undefined> {
    const question: ChooseRoleQuestion = {
      ...(nextPresentation ? { presentation: nextPresentation() } : {}),
      ...origin,
      ...choicePresentationFor(options),
      actorSeat: self.seat, roleId: self.role,
      type: 'chooseRole',
      optional: options.optional === true,
      prompt: options.prompt,
      candidates: options.candidates,
    };
    const picked = await gateway.open<ChooseRoleQuestion, Role | undefined>({
      kind: 'choose',
      ownerSeat: self.seat,
      id: nextDecisionId(),
      question,
      parse: (answer) => {
        if (answer === null || answer === undefined) {
          if (options.optional) {
            return undefined;
          }
          throw new EngineContextError('role choice requires an answer');
        }
        return canonicalRole(answer, options.candidates);
      },
    });
    record('role',picked ? {role:picked.id}:undefined,question.presentation,choicePresentationFor(question));
    return picked;
  }

  return { player: choosePlayer, players: choosePlayers, role: chooseRole };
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
    case 'choosePlayer':
      return parsePlayerChoices(answer, question.candidates, question.count);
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
