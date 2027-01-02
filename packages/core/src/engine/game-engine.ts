import { initializeTable, informTraveler, updateTable, type TableUpdate } from '../table/participants.js';
import {recordGameEvent} from '../journal/index.js';
import type { NominationResolution } from '../day/nomination.js';
import { createDeathResolver } from '../death/death-resolver.js';
import type { DeathResolver } from '../death/death-resolver.js';
import type { GameState } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import { UNLIMITED_VOTES } from '../domain/player.js';
import type { PlayerKnownIdentity } from '../view/player-view.js';
import type { NightProgress, NightScheduler } from '../night/night-scheduler.js';
import type { GameVerdict, MadnessTask } from '../plugin/hooks.js';
import { activeAbilityBindings } from '../plugin/ability-presence.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import type { PluginContext } from '../plugin/plugin-context.js';
import type { PluginState } from '../plugin/plugin-state.js';
import type { AbilityInstanceId } from '../status/status-effects.js';
import type { DecisionGateway } from '../ports/decision-gateway.js';
import type { RandomSource } from '../ports/random-source.js';
import { assertValidSetup } from '../rules/setup.js';
import { resolveSetupParticipant } from '../rules/setup-character-rules.js';
import { requiresAllGood } from '../rules/no-evil-setup.js';
import { assertCommand } from './command.js';
import type { Command, CommandType } from './command.js';
import { createContextFactory } from './context.js';
import { nightObservers } from './context/delivery.js';
import type { ContextFactory, ContextFactoryDeps } from './context.js';
import type { StartGameRequest } from './game-options.js';
import { initialAlignment } from './game-options.js';
import { createGameLoop } from './game-loop.js';
import { STORYTELLER_SEAT } from '../plugin/granted-ability.js';
import type { GameLoop, GameLoopResult, WinCheckpoint } from './game-loop.js';
import { declarationCanInterrupt, getActualDayAbility, resolveDayDeclaration } from '../day/abilities.js';
import type { PublicClaimRequest } from '../day/public-claim.js';
import type { DayAbilityActualStatus } from '../day/ability-types.js';
import type { DayAbilityStage, DayDeclarationDefinition } from '../day/ability-types.js';
import type { PublicClaim } from '../plugin/hooks.js';

/**
 * 引擎门面自身的生命周期错误：在 `start()` 之前调用 `dispatch()`，或对同一
 * 引擎重复开局。命令层、阶段机与下游模块的错误不在这里包装 ——
 * `CommandError` / `PhaseTransitionError` / `GameLoopError`、`SetupError`
 * 以及插件错误都原样上抛（Architecture.md §9）。
 */
export class GameEngineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GameEngineError';
  }
}

/** 一次命令新增日志条目的 seq 区间；命令没有写日志时为 null。 */
export interface CommandJournalRange {
  readonly from: number;
  readonly to: number;
}

/**
 * `dispatch()` 的结果（Architecture.md §9-1 / §9-5）。
 *
 * 本阶段没有领域事件流与 `view()` 门面：宿主靠这里的日志区间与权威状态
 * 快照（`engine.state`）自己投影，投影器已独立落在 `core/view/`。
 */
export interface CommandResult {
  readonly type: CommandType;
  readonly ended: boolean;
  readonly verdict: GameVerdict | null;
  readonly checkpoints: readonly WinCheckpoint[];
  /**
   * 本次命令新追加的日志条目区间。完全没写日志的命令（如
   * `endNominations`）为 null；终局命令也可能补写公开生死公告，因此区间
   * 不一定为空。范围按 `seq` 闭区间给出，宿主可直接拿去投影增量日志。
   */
  readonly journalSeq: CommandJournalRange | null;
  /** 仅 `nominate` 有：这次提名的完整结果（可能被立即处决打断）。 */
  readonly nomination?: NominationResolution;
}

export interface GameEngineDeps {
  /** The simulator handles voluntary observation and co-wakes in the current action. */
  readonly manualNightObservation?: boolean;
  readonly isSpeechCurrent?: import('./game-loop.js').GameLoopDeps['isSpeechCurrent'];
  /** Live in-person storytelling can present one hook as one timeline group. */
  readonly groupImplicitActions?: boolean;
  readonly publicDayPolicy?: import('./game-loop.js').GameLoopDeps['publicDayPolicy'];
  readonly onPublicAnnouncement?: ContextFactoryDeps['onPublicAnnouncement'];
  readonly beforeInformation?: ContextFactoryDeps['beforeInformation'];
  readonly onIdentityChanged?: (seat: number, identity: PlayerKnownIdentity) => void;
  readonly onNightProgress?: (progress: NightProgress) => void;
  /** 在夜醒及其结算全部完成后、取下一项之前，由夜间管线接纳预约者。 */
  readonly onNightBoundary?: (admit: (change: TableUpdate, seat: number) => void) => Promise<void> | undefined;
  /** 在线房间分发后等说书人的 enterNight；CLI 可继续一次跑完首夜。 */
  readonly deferFirstNight?: boolean;
  readonly registry: CharacterRegistry;
  /** 一局一个的决策等待管道；由房间层持有并绑定通信层。 */
  readonly gateway: DecisionGateway;
  readonly random: RandomSource;
  /**
   * 发牌完成、首夜开始前回调一次：座位 → 该玩家应当看到的身份。
   *
   * 普通角色是真实角色与阵营；发牌钩子返回覆盖值的角色（酒鬼等）
   * 用覆盖值。宿主据此在首夜任何投影之前更新已送达身份 —— 角色分发在
   * 发牌阶段就已完成，不拖到首夜行动里。
   */
  readonly onDealt?: (identities: ReadonlyMap<number, PlayerKnownIdentity>) => void;
}

/**
 * 一局游戏的唯一门面（Architecture.md §9「引擎门面」）。
 *
 * - `start(request)` 校验开局配置、构造权威状态与按座位的插件状态容器，
 *   接上死亡管道、上下文工厂与主循环，然后发牌，经 `onDealt` 交付认知身份。
 *   在线房间以 `deferFirstNight` 停在待入夜，
 *   由说书人的 `enterNight` 跑首夜；其他宿主默认立即跑首夜。
 *   首夜抛错时引擎标记失败、封网关，不可重开。
 * - `dispatch(command)` 是命令的唯一入口：先过 `assertCommand`，再交给
 *   主循环执行。待入夜只接受 `enterNight` / `forceEnd`，执行中或失败后拒绝。
 * - `state` 在 `start()` 之后都可读：首夜等待决策期间是进行中的快照，
 *   首夜失败后仅作诊断。`start()` 之前读取是编程错误；宿主可拿它调用
 *   `projectGameView`，但不能直接把它发给客户端。
 *
 * 门面不排队：`dispatch()` 返回 Promise，串行性与单写者由房间命令队列保证
 * （ProjectStructure.md §15-3）；`start()` 也应作为房间队列的首个操作。
 */
export interface GameEngine {
  updateTable(change: TableUpdate): void;
  assertCanAttemptNomination(request: import('../day/nomination.js').NominationRequest): void;
  prepareVoteVisibility(token: string): import('../day/policy.js').VoteVisibility;
  getVoteThreshold(): number | undefined;
  canCloseNominations(): boolean;
  getPublicDayPolicy(seat: number): import('../day/policy.js').ResolvedDayPolicy;
  prepareDeclarationReview(request: PublicClaimRequest): Promise<import('../registration/registration-context.js').RegistrationPlan> | undefined;
  cancelDeclarationReview(request: PublicClaimRequest): void;
  approveDeclaration(request: PublicClaimRequest, answer?: import('../day/ability-types.js').DeclarationRegistrationAnswer, statementTruth?: boolean): void;
  getDayDeclarationStatus(seat: number, claim: PublicClaim): DayAbilityActualStatus | undefined;
  getDayDeclaration(claim: PublicClaim): DayDeclarationDefinition;
  canInterruptDeclaration(claim: PublicClaim, stage: DayAbilityStage): boolean;
  getDayPreview(): readonly string[];
  getNightObservers(): readonly number[];
  getMadnessTasks(): readonly (MadnessTask & { readonly sourceSeat: number })[];
  readonly initialized: boolean;
  readonly state: GameState;
  /**
   * 开局入口：只在第一次调用时有效，负责初始化、发牌，按配置等待或跑首夜。
   * 发牌期间（含说书人挑选认知伪装）`onDealt` 已交付身份，随后才进入
   * 首夜行动。首夜失败后引擎作废，重开须由房间层新建引擎与网关。
   */
  start(request: StartGameRequest): Promise<GameLoopResult>;
  dispatch(command: Command): Promise<CommandResult>;
  readonly canInterruptDay: boolean;
  interruptPublicClaim(command: Extract<Command, { type: 'publicClaim' }>): Promise<CommandResult>;
  readonly immediateMadnessSource: GameLoop['immediateMadnessSource'];
  readonly canInterruptNight: boolean;
  interruptMadness(command: Extract<Command, { type: 'judgeMadness' }>, publish?: () => Promise<void>): Promise<CommandResult>;
}

export function createGameEngine(deps: GameEngineDeps): GameEngine {
  const { registry, gateway, random } = deps;

  /**
   * 开局生命周期：`state` 是否存在不等于对局已可用。首夜可能在决策点挂起，
   * 期间状态可读但命令必须拒绝；首夜失败后引擎作废，只留状态供诊断。
   */
  type Lifecycle = 'idle' | 'starting' | 'ready' | 'running' | 'failed';

  let lifecycle: Lifecycle = 'idle';
  let current: { readonly state: GameState; readonly loop: GameLoop; readonly contexts: ContextFactory; readonly pluginStates: Map<number, PluginState> } | null = null;

  const requireStarted = (): { state: GameState; loop: GameLoop; contexts: ContextFactory } => {
    if (!current) {
      throw new GameEngineError('game has not started; call start() first');
    }
    return current;
  };

  const requireRunning = (): { state: GameState; loop: GameLoop } => {
    const started = requireStarted();
    if (lifecycle === 'starting') {
      throw new GameEngineError('game is still starting; the first night has not finished');
    }
    if (lifecycle === 'failed') {
      throw new GameEngineError('game start failed; this engine can no longer be used');
    }
    return started;
  };

  const start = async (request: StartGameRequest): Promise<GameLoopResult> => {
    switch (lifecycle) {
      case 'starting':
        throw new GameEngineError('game is already starting');
      case 'ready':
      case 'running':
        throw new GameEngineError('game has already started');
      case 'failed':
        throw new GameEngineError('game start failed; this engine cannot be reused');
      case 'idle':
        break;
    }

    const { state: created, alignmentOwner } = createInitialState(request, registry, random);
    recordGameEvent(created,{audience:{kind:'public'},event:{type:'game.started'}});
    const deferred = created.players.some(player => registry.get(player.role)?.setup?.deferredMinionSetup);
    const dealtRoles = new Map(created.players.map(player => [player.seat,player.role]));
    let dealt: ReadonlyMap<number,PlayerKnownIdentity>;
    let inDeal = true;
    let inPreSetup = false;
    const pluginStates = new Map<number, PluginState>(
      created.players.map((player) => [player.seat, {}]),
    );

    // 死亡管道与上下文工厂互相引用：管道要构建插件上下文，上下文里的
    // `ctx.kill` 又要回到管道。构建期不触发任何钩子，所以先挂一个闭包，
    // 等工厂建好后再由它读到真正的实例。
    let contexts!: ContextFactory;
    // 夜晚期间由主循环挂上当天的调度器；`ctx.changeRole` 在夜里换角后
    // 据此补排新角色的行动（Architecture.md §4）。
    let activeNightScheduler: NightScheduler | null = null;
    const deathResolver: DeathResolver = createDeathResolver(created, {
      registry,
      buildContext: (player) => contexts.buildContext(player),
      buildGrantedContext: (grant) => contexts.buildGrantedContext!(grant),
    });
    contexts = createContextFactory({
      manualNightObservation: deps.manualNightObservation,
      groupImplicitActions: deps.groupImplicitActions,
      state: created,
      registry,
      gateway,
      random,
      deathResolver,
      pluginStates,
      beforeInformation: deps.beforeInformation,
      onPublicAnnouncement: deps.onPublicAnnouncement,
      scriptRoles: request.script.roles,
      inDeal: () => inDeal,
      inPreSetup: () => inPreSetup,
      onWinCheck: () => gameLoop.checkWin(),
      activeNightControl: (seat,role,grant) => activeNightScheduler?.controlFor(seat,role,grant),
      onIdentityKnown: deps.onIdentityChanged,
      onRoleChanged: seat => {

        activeNightScheduler?.rescheduleAfterRoleChange(seat);
      },
      onAbilityGranted: (grant) => {
        activeNightScheduler?.enqueueGranted?.(grant);
      },
      onAbilityRevoked: (id) => {
        activeNightScheduler?.removeGranted?.(id);
      },
    });

    const gameLoop = createGameLoop({
      isSpeechCurrent: deps.isSpeechCurrent,
      publicDayPolicy: deps.publicDayPolicy,
      scriptRoles: request.script.roles,
      state: created,
      registry,
      gateway,
      deathResolver,
      contexts,
      beforeFirstNight: async () => {
        if (!deferred) {
          // 先确定阵营，避免其他角色的初始化结果受座位顺序影响。
          if (alignmentOwner) await chooseEvilTownsfolk(contexts.buildContext(alignmentOwner), deps.onIdentityChanged);
          for (const player of created.players) {
            const plugin = registry.get(player.role)!;
            if (plugin.setup?.initialization === 'beforeFirstNight') await plugin.hooks.onSetup?.(contexts.buildContext(player));
          }
          recordOutsiderAdjustments(created, request, registry);
          return;
        }
        inPreSetup = true;
        try {
          for (const player of created.players) {
            const plugin = registry.get(player.role)!;
            if (plugin.setup?.deferredMinionSetup) await plugin.hooks.onPreSetup?.(contexts.buildContext(player));
          }
        } finally {
          inPreSetup = false;
        }
        const choices = created.setup.setupChoices;
        if (choices instanceof Map) {
          for (const player of created.players) if (dealtRoles.get(player.seat) !== player.role) choices.delete(player.seat);
        }
        created.setup.initialOutsiderCount = created.players.filter(player => registry.get(player.role)?.team === 'outsider').length;
        const final = await dealIdentities(created, registry, contexts.buildContext, 'finalize');
        for (const [seat,known] of final) {
          // A late arrival has already received their identity on admission.
          const initial = dealt.get(seat);
          if (!initial) continue;
          if (initial.role === known.role && initial.alignment === known.alignment) continue;
          await deps.beforeInformation?.(seat,{type:'identity',...known});
          recordIdentity(created,seat,known);
          deps.onIdentityChanged?.(seat,known);
        }
      },
      onNightBoundary: () => deps.onNightBoundary?.((change, seat) => {
        updateTable(created, change, registry, pluginStates);
        // awaken 只排在当前夜序之后，绝不重跑已错过的时段。
        activeNightScheduler?.awaken({ seat, alive: true });
      }),
      onNightProgress: progress => {
        // Don't advertise a spent native ability as a future action. The hook
        // remains scheduled so a later reset can still make it available.
        if (progress.state === 'queued' && !progress.setup
          && created.players.some(p => p.seat === progress.actorSeat && p.role === progress.roleId)
          && pluginStates.get(progress.actorSeat)?.usesRemaining?.[progress.roleId] === 0) return;
        deps.onNightProgress?.(progress);
      },
      onNightScheduler: (scheduler) => {
        activeNightScheduler = scheduler;
      },
    });

    // 首夜可能在决策点挂起：状态先就位，宿主等待期间仍能读到已初始化的
    // 权威状态；但 `dispatch()` 在 lifecycle 进入 running 前一律拒绝，首夜
    // 失败则整局作废 —— 不能把半截首夜当成跑完。
    current = { state: created, loop: gameLoop, contexts, pluginStates };
    lifecycle = 'starting';
    try {
      for (const grant of created.grantedAbilities ?? []) {
        const ctx = contexts.buildGrantedContext!(grant);
        await registry.get(grant.role)?.hooks.onSetup?.(ctx);
        await ctx.interactions.onAbilityAcquired();
      }
      dealt = await dealIdentities(created, registry, contexts.buildContext, deferred ? 'provisional' : 'deal');
      inDeal = false;
      deps.onDealt?.(dealt);
      for (const [seat,known] of dealt) recordIdentity(created,seat,known);
      for (const visitor of request.table?.travelers ?? []) {
        if (visitor.alignment === 'evil') informTraveler(created, visitor.seat, registry);
      }
      if (deps.deferFirstNight) {
        lifecycle = 'ready';
        return snapshot(created, []);
      }
      const result = await gameLoop.start();
      lifecycle = 'running';
      return result;
    } catch (cause) {
      lifecycle = 'failed';
      try {
        gateway.close();
      } catch {
        // 封网关的持久化回调抛错不能盖掉首夜失败本身。
      }
      throw cause;
    }
  };

  const dispatch = async (command: Command): Promise<CommandResult> => {
    const started = requireRunning();
    assertCommand(started.state, command, registry);

    if (lifecycle === 'ready' && command.type !== 'enterNight' && command.type !== 'forceEnd') {
      throw new GameEngineError('roles are dealt; the storyteller must enter the first night');
    }

    const before = started.state.journal.entries.length;
    let result: GameLoopResult;
    let nomination: NominationResolution | undefined;

    switch (command.type) {
      case 'privateVisit':
        result = await started.loop.privateVisit(command.actor.seat, command.request, command.intentId);
        break;
      case 'recordPhraseTrigger':
        result = await started.loop.recordPhraseTrigger(command);
        break;
      case 'useStorytellerAbility':
        result = await started.loop.useStorytellerAbility(command);
        break;
      case 'judgeMadness':
        result = await started.loop.judgeMadness(command.target, command.evidence, command.intentId, command.speech);
        break;
      case 'enterDay':
        result = await started.loop.enterDay();
        break;
      case 'endDay':
        result = await started.loop.endDay();
        break;
      case 'enterNight':
        if (lifecycle === 'ready') {
          lifecycle = 'starting';
          try {
            result = await started.loop.start();
            lifecycle = 'running';
          } catch (cause) {
            lifecycle = 'failed';
            try { gateway.close(); } catch { /* Preserve the first-night failure. */ }
            throw cause;
          }
        } else result = await started.loop.enterNight();
        break;
      case 'execute':
        result = await started.loop.execute();
        break;
      case 'startVote': {
        const resolved = await started.loop.startVote(command.token);
        nomination = resolved.outcome; result = resolved.result; break;
      }
      case 'nominate': {
        if (command.acceptOnly) {
          result = await started.loop.acceptNomination({ nominator: command.actor.seat, nominee: command.nominee });
          break;
        }
        const resolved = await started.loop.nominate({
          nominator: command.actor.seat,
          nominee: command.nominee,
        });
        nomination = resolved.outcome;
        result = resolved.result;
        break;
      }
      case 'endNominations':
        result = await started.loop.endNominations();
        break;
      case 'publicClaim':
        result = await started.loop.publicClaim({
          player: command.actor.seat,
          claim: command.claim,
          intentId: command.intentId,
        });
        break;
      case 'storytellerKill':
        result = await started.loop.storytellerKill(command.target);
        break;
      case 'forceEnd':
        result = started.loop.forceEnd({
          winner: command.winner,
          reason: command.reason,
        });
        break;
      default: {
        const unhandled: never = command;
        throw new GameEngineError(`unhandled command type: ${String(unhandled)}`);
      }
    }

    return {
      type: command.type,
      ended: result.ended,
      verdict: result.verdict,
      checkpoints: result.checkpoints,
      journalSeq: appendedRange(started.state, before),
      ...(nomination ? { nomination } : {}),
    };
  };

  return {
    updateTable(change) {
      const { state } = requireRunning();
      updateTable(state, change, registry, current!.pluginStates);
    },
    assertCanAttemptNomination: request => requireStarted().loop.assertCanAttemptNomination(request),
    prepareVoteVisibility: token => requireRunning().loop.prepareVoteVisibility(token),
    getVoteThreshold: () => requireStarted().loop.getVoteThreshold(),
    canCloseNominations: () => requireStarted().loop.canCloseNominations(),
    getPublicDayPolicy: seat => requireStarted().loop.getPublicDayPolicy(seat),
    prepareDeclarationReview: request => requireRunning().loop.prepareDeclarationReview(request),
    cancelDeclarationReview: request => requireRunning().loop.cancelDeclarationReview(request),
    approveDeclaration: (request, answer, statementTruth) => requireRunning().loop.approveDeclaration(request, answer, statementTruth),
    getDayDeclarationStatus: (seat, claim) => {
      const started = requireStarted();
      const declaration = resolveDayDeclaration(registry, claim);
      for (const entry of activeAbilityBindings(started.state, registry, started.contexts, { seat, includePlayer: () => true })) {
        const ctx = entry.buildContext();
        const result = getActualDayAbility(ctx, registry, declaration.id);
        if (result !== undefined) {
          const reviewEffect = result.eligible && declaration.reviewEffect;
          return reviewEffect ? { ...result, prepareReviewEffect: () => reviewEffect(ctx, claim) } : result;
        }
      }
      return undefined;
    },
    getDayDeclaration: claim => resolveDayDeclaration(registry, claim),
    canInterruptDeclaration: (claim, stage) => declarationCanInterrupt(resolveDayDeclaration(registry, claim), stage),
    getNightObservers: () => current ? [...nightObservers(current.state, registry, current.contexts).keys()] : [],
    getMadnessTasks: () => {
      if (current?.state.phase !== 'day' || current.state.status === 'ended') return [];
      return activeAbilityBindings(current.state, registry, current.contexts).flatMap(entry => {
        const tasks = entry.plugin.hooks.madnessTasks;
        if (!tasks) return [];
        return tasks(entry.buildContext()).map(task => ({ ...task, sourceSeat: entry.seat }));
      });
    },
    getDayPreview: () => {
      if (current?.state.phase !== 'day') return [];
      const pending = current.state.dayState.pendingExecution;
      if (pending === null || pending === STORYTELLER_SEAT) return [];
      return activeAbilityBindings(current.state, registry, current.contexts, { seat: pending, includePlayer: () => true })
        .flatMap(entry => entry.plugin.dayAbilities?.preview?.(entry.buildContext()) ?? []);
    },
    get initialized() { return current !== null; },
    get state() {
      return requireStarted().state;
    },
    start,
    get canInterruptDay() { return current?.loop.canInterruptDay ?? false; },
    async interruptPublicClaim(command) {
      const started = requireRunning();
      assertCommand(started.state, command, registry);
      if (!declarationCanInterrupt(resolveDayDeclaration(registry, command.claim), 'vote')) throw new GameEngineError('declaration cannot interrupt voting');
      const before = started.state.journal.entries.length;
      const result = await started.loop.interruptPublicClaim({ player: command.actor.seat, claim: command.claim, intentId: command.intentId });
      return { type: 'publicClaim', ...result, journalSeq: appendedRange(started.state, before) };
    },
    get canInterruptNight() { return current?.loop.canInterruptNight ?? false; },
    get immediateMadnessSource() { return current?.loop.immediateMadnessSource; },
    async interruptMadness(command, publish) {
      const started = command.speech && current?.loop.canInterruptNight ? current : requireRunning();
      assertCommand(started.state, command, registry);
      const before = started.state.journal.entries.length;
      const result = await started.loop.interruptMadness(command.target, command.evidence, command.intentId, command.speech, publish);
      return { type: 'judgeMadness', ...result, journalSeq: appendedRange(started.state, before) };
    },
    dispatch,
  };
}

async function chooseEvilTownsfolk(ctx: PluginContext, onIdentityChanged: GameEngineDeps['onIdentityChanged']) {
  await ctx.action.run('turnEvil', async () => {
    const candidates = ctx.players.filter(player => player.team === 'townsfolk' && player.alignment === 'good'
      && ctx.interactions.allowsAlignmentChange(player, 'evil'))
      .map(({ seat, alive }) => ({ seat, alive }));
    const [target] = await ctx.storyteller.decide({
      type: 'choosePlayer', prompt: '请选择一名镇民变为邪恶阵营。', candidates, count: { min: 1, max: 1 },
    });
    if (!target) throw new GameEngineError('one evil Townsfolk is required');
    // 阵营更新不能揭露悟道者等角色的真实身份。
    const known = ctx.knownIdentityFor(target);
    if (!known) throw new GameEngineError('missing dealt identity for seat ' + target.seat);
    await ctx.changeAlignment(target, 'evil');
    const updated: PlayerKnownIdentity = { role: known.role, alignment: 'evil' };
    await ctx.informPlayer(target, { type: 'identity', ...updated });
    onIdentityChanged?.(target.seat, updated);
  });
}

/** 发牌只交付认知身份，首夜能力按声明的时机启用。 */
function recordIdentity(state: GameState, recipientSeat: number, known: PlayerKnownIdentity): void {
  recordGameEvent(state, {
    audience:{kind:'seat',seat:recipientSeat},
    event:{type:'information.received',recipientSeat,displayRole:known.role,channel:'setup',actualMessage:{type:'identity',...known}},
  });
}

/** 按开局声明逐个记录增减，包括互相抵消的调整。任意外来者配比覆盖数值调整。 */
function recordOutsiderAdjustments(state: GameState, request: StartGameRequest, registry: CharacterRegistry) {
  const view = { seats: request.seats, scriptRoles: request.script.roles, registry };
  const adjustments = new Map<string, { seat: number; countDelta: number }>();
  for (const { seat, role } of request.seats) {
    const character = registry.get(role)!;
    const owner = resolveSetupParticipant({ player: { seat, role, alignment: initialAlignment(character.team) }, character },
      view, request.setupChoices?.get(seat));
    const delta = owner.character.setup?.outsiderDelta;
    if (delta === 'any') return;
    const countDelta = typeof delta === 'number' ? delta : request.outsiderChoices?.get(seat);
    if (countDelta && !adjustments.has(role)) adjustments.set(role, { seat, countDelta });
  }
  for (const [role, { seat, countDelta }] of adjustments) {
    // 男爵等插件可能已在初始化钩子中记录。
    if (state.journal.entries.some(({event}) => event.type === 'setup.applied'
      && event.role === role && event.rule === 'outsiderDelta')) continue;
    recordGameEvent(state, { audience: { kind: 'truth' }, actorSeat: seat,
      event: { type: 'setup.applied', abilityKey: 'setup', role, rule: 'outsiderDelta', countDelta } });
  }
}

async function dealIdentities(
  state: GameState,
  registry: CharacterRegistry,
  buildContext: ContextFactory['buildContext'],
  stage: 'deal' | 'provisional' | 'finalize',
): Promise<ReadonlyMap<number, PlayerKnownIdentity>> {
  const identities = new Map<number, PlayerKnownIdentity>();
  for (const player of state.players) {
    const plugin = registry.get(player.role);
    if (!plugin) {
      throw new GameEngineError(
        `role ${player.role} of seat ${player.seat} is not registered`,
      );
    }
    const timing = plugin.setup?.initialization;
    const identityOnly = stage === 'provisional' || timing === 'firstNight'
      || stage === 'deal' && timing === 'beforeFirstNight';
    const setup = identityOnly ? plugin.hooks.onDealIdentity : plugin.hooks.onSetup;
    const known = await setup?.(buildContext(player));
    if (!known && stage === 'finalize') continue;
    identities.set(
      player.seat,
      known ?? { role: player.role, alignment: player.alignment },
    );
  }
  if (stage === 'finalize') return new Map(state.players.map(player => [
    player.seat, identities.get(player.seat) ?? {role:player.role,alignment:player.alignment},
  ]));
  return identities;
}

/**
 * 校验开局配置并构造权威状态（Architecture.md §9-2 / game-options.ts）。
 *
 * 房间层负责角色预设与分发，这里只做一次性校验：`StartGameRequest` 的
 * `script` / `seats` 结构上就是 `SetupRequest`，直接交给 `assertValidSetup`。
 * 座位表按座位号排序后落进状态（座位序是能力语义的一部分）；阵营按角色
 * 团队填默认值。全善良开局不允许显式邪恶阵营，也不再指定邪恶镇民。
 */
function createInitialState(
  request: StartGameRequest,
  registry: CharacterRegistry,
  random: RandomSource,
): { state: GameState; alignmentOwner: Player | undefined } {
  const validated = assertValidSetup(
    {
      fabled: request.table?.fabled,
      script: request.script,
      seats: request.seats,
      reservedMinion: request.reservedMinion,
      outsiderChoices: request.outsiderChoices,
      setupChoices: request.setupChoices,
    },
    { registry },
  );

  const interactionRules = registry.interactions
    ? {version: registry.interactions.version, rules: registry.interactions.forScript(request.script.roles)}
    : undefined;
  const unsupported = interactionRules?.rules.filter(rule => rule.support === 'unsupported');
  if (unsupported?.length) {
    throw new GameEngineError('Unsupported interaction rules: ' + unsupported.map(rule => rule.id).join(', '));
  }

  const deferred = request.seats.some(seat => registry.get(seat.role)?.setup?.deferredMinionSetup);
  const allGood = request.seats.some(seat => requiresAllGood(registry.get(seat.role)));
  if (allGood && request.seats.some(seat => seat.alignment === 'evil')) {
    throw new GameEngineError('an all-good setup cannot start with an evil player');
  }
  const owner = deferred || allGood ? undefined : request.seats.find(seat => registry.get(seat.role)?.setup?.rules?.includes('one-evil-townsfolk'));
  const townsfolk = request.seats.filter(seat => registry.get(seat.role)?.team === 'townsfolk'
    && !registry.get(seat.role)?.setup?.rules?.includes('replace-good-with-self'));
  const collective = request.seats.find(p => registry.get(p.role)?.setup?.rules?.includes('replace-good-with-self'));
  // 整体替换善良角色时，发牌前就必须保留一张邪恶镇民牌。普通局留到首夜指定。
  const evilSeat = owner && (townsfolk.find(seat => seat.alignment === 'evil')?.seat
    ?? (collective ? random.pick(townsfolk).seat : undefined));
  const players: Player[] = [...request.seats]
    .sort((left, right) => left.seat - right.seat)
    .map((seat) => {
      const plugin = registry.get(seat.role);
      return {
        seat: seat.seat,
        role: collective && plugin!.team !== 'traveler' && (plugin!.team === 'townsfolk' || plugin!.team === 'outsider')
          && !(owner && seat.seat === evilSeat) ? collective.role : seat.role,
        alignment: owner && plugin!.team === 'townsfolk' ? (seat.seat === evilSeat ? 'evil' : 'good')
          : initialAlignment(plugin!.team, deferred ? undefined : seat.alignment),
        alive: true,
        votes: UNLIMITED_VOTES,
        status: { effects: [] },
      };
    });

  const state: GameState = {
    gameId: request.gameId,
    // 以对局标记交给延迟入场的相克处理，选定邻座后由该规则消费一次。
    ...(request.reservedMinion ? { ruleState: { [`${request.reservedMinion}.deferred.pending`]: true } } : {}),
    ...(validated.virtualRoles?.length ? {grantedAbilities:validated.virtualRoles.map(role=>({
      id:`${request.gameId}:setup:${role}` as AbilityInstanceId,seat:0,role,mode:'actual' as const,
      statePath:['setupVirtual',role],impairmentMode:'none' as const,persistAfterOwnerDeath:true,
    }))} : {}),
    players,
    setup: {
      spectatorVisibility: request.options.spectatorVisibility,
      ...(interactionRules ? {interactionRules} : {}),
      initialOutsiderCount: players.filter(player => registry.get(player.role)?.team === 'outsider').length,
      ...(request.setupChoices ? { setupChoices: new Map(request.setupChoices) } : {}),
    },
    phase: 'night',
    dayNumber: 0,
    status: 'running',
    verdict: null,
    dayState: { nominations: [], pendingExecution: null, executedToday: false, dayEnded: false },
    journal: { entries: [], revealed: false },
  };
  if (request.table) initializeTable(state, request.table, registry);
  const alignmentOwner = owner && evilSeat === undefined ? players.find(player => player.seat === owner.seat) : undefined;
  return { state, alignmentOwner };
}

function snapshot(
  state: GameState,
  checkpoints: readonly WinCheckpoint[],
): GameLoopResult {
  return {
    ended: state.status === 'ended',
    verdict: state.verdict,
    checkpoints: [...checkpoints],
  };
}

/**
 * 从追加前的条目数截出本次命令写入的 seq 区间。`seq` 由日志层连续盖戳，
 * 但这里按实际条目取首尾，不假设起始值。
 */
function appendedRange(state: GameState, before: number): CommandJournalRange | null {
  const entries = state.journal.entries;
  if (entries.length === before) {
    return null;
  }
  return {
    from: entries[before]!.seq,
    to: entries[entries.length - 1]!.seq,
  };
}
