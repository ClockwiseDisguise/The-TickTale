import { confirmDayAction } from '../day/confirmation.js';
import { assertCanNominate } from '../day/nomination.js';
import { createDayPolicies, type ResolvedDayPolicy } from '../day/policy.js';
import { createVotingInterruption } from '../day/voting-interruption.js';
import type { AbilityRef } from '../death/death-intent.js';
import type { DeathResolver } from '../death/death-resolver.js';
import { createDayBus } from '../day/day-bus.js';
import { executeSeat, settleExecution } from '../day/execution.js';
import type {
  NominationRequest,
  NominationResolution,
} from '../day/nomination.js';
import { prepareVoteVisibility, acceptNomination as acceptDay, voteAcceptedNomination } from '../day/nomination.js';
import type { PublicClaimRequest } from '../day/public-claim.js';
import { submitPublicClaim, validatePublicClaim } from '../day/public-claim.js';
import { declarationCanInterrupt, getActualDayAbility, invitedGuess, isGuestGuess, isPubliclyAlive, resolveDayDeclaration, resolveDayPrivateVisit } from '../day/abilities.js';
import { findPlayer } from '../domain/game-state.js';
import { isAliveForRules } from '../domain/player.js';
import type { GameState } from '../domain/game-state.js';
import { recordGameEvent, revealJournal } from '../journal/index.js';
import type { NightContextRequest } from '../night/night-pipeline.js';
import { runNight } from '../night/night-pipeline.js';
import { createNightScheduler } from '../night/night-scheduler.js';
import type { NightProgress, NightScheduler } from '../night/night-scheduler.js';
import type { GameVerdict, WinCheckTrigger } from '../plugin/hooks.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import type { DecisionGateway } from '../ports/decision-gateway.js';
import { baseWinVerdict, evaluateWinCondition } from '../rules/win-condition.js';
import type { ContextFactory } from './context.js';
import type { Command, MadnessSpeech, PrivateVisitRequest } from './command.js';
import { activeAbilityBindings } from '../plugin/ability-presence.js';
import type { DeclarationRegistrationAnswer } from '../day/ability-types.js';
import type { DeclarationRegistration } from '../day/declaration-review.js';
import type { RegistrationPlan } from '../registration/registration-context.js';
import type { PluginContext } from '../plugin/plugin-context.js';
import {
  assertCanEnterDay,
  assertCanEnterNight,
  assertPhaseInvariants,
  transitionPhase,
} from './phase-machine.js';

/** 说书人直接下刀的能力来源；不归因到任何玩家，命中按 `pierce` 处理。 */
const STORYTELLER_KILL_SOURCE = 'engine:storyteller-kill' as AbilityRef;

/**
 * 主循环自身的守卫错误，例如对已结束的对局下命令、玩家命令不在白天、
 * 座位不存在或首夜入口的位置不对。
 *
 * 循环不包下游的错误：昼夜迁移的方向与不变量仍由 `phase-machine.ts` 抛
 * `PhaseTransitionError`，`day/` / `death/` 模块与插件的错误原样上抛 ——
 * 与白天总线、夜晚管线同一约定（房间层统一按命令错误处理），也避免丢掉
 * 错误身份。命令层的同类校验仍由 `engine/command.ts` 在前面做，这里守的是
 * 循环被直接调用（重放、测试、宿主接线）时的边界。
 */
export class GameLoopError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GameLoopError';
  }
}

/** 一次胜负检查的结果。`deferred` 为真时 `verdict` 必为 null（主谋推迟）。 */
export interface WinCheckpoint {
  readonly trigger: WinCheckTrigger;
  readonly deferred: boolean;
  readonly verdict: GameVerdict | null;
}

/**
 * 一次主循环操作跑完后的结果。
 *
 * `ended` / `verdict` 是权威状态的镜像，方便 `dispatch()` 直接组装
 * `CommandResult`；`checkpoints` 按执行顺序记下本次跑过的检查点 ——
 * `endDay` 最多跑 `execution` 与 `dusk` 两个，`enterNight` 不再跑检查点。
 */
export interface GameLoopResult {
  readonly ended: boolean;
  readonly verdict: GameVerdict | null;
  readonly checkpoints: readonly WinCheckpoint[];
}

/**
 * 一次提名命令的完整结果：提名结论，以及它顺带推进的循环结果。
 *
 * 普通提名不推进任何阶段（`result.checkpoints` 为空）；被
 * `immediateExecution` 打断时，同一命令里结算处决并跑 `execution`
 * 检查点。处决一旦发生即关闭今天的提名，但白天仍由说书人的 `endDay`
 * 收尾（`onDusk` / `dusk` 检查点 / `dayEnded` 不在这条命令里跑）。
 */
export interface NominationCommandResult {
  readonly outcome: NominationResolution;
  readonly result: GameLoopResult;
}

export interface GameLoopDeps {
  readonly isSpeechCurrent?: (target: number, evidence: string, speech: MadnessSpeech) => boolean;
  /** Stateful hosts can supply each seat's actual delivery order for public permissions. */
  readonly publicDayPolicy?: (seat: number) => ResolvedDayPolicy;
  readonly beforeFirstNight?: () => Promise<void>;
  readonly scriptRoles?: readonly string[];
  readonly onNightProgress?: (progress: NightProgress) => void;
  readonly state: GameState;
  readonly registry: CharacterRegistry;
  /** 一局一个的决策等待管道；终局时在这里封口。 */
  readonly gateway: DecisionGateway;
  /** 一局一个的死亡结算入口；处决与说书人下刀都走它。 */
  readonly deathResolver: DeathResolver;
  /** 夜晚、白天与胜负判定共用的上下文工厂。 */
  readonly contexts: ContextFactory;
  /**
   * 一晚开跑时报告当晚的调度器，夜晚结束后报告 `null`。宿主靠它把
   * `ctx.changeRole` 的换角补排接到 `NightScheduler.rescheduleAfterRoleChange`
   * （Architecture.md §4）；不需要就别传。
   */
  readonly onNightScheduler?: (scheduler: NightScheduler | null) => void;
}

/**
 * 一局的主循环（Architecture.md §5 / §9-2 / §10）：把命令要跑的结算按
 * 检查点顺序串起来，阶段机只负责迁移、这里负责迁移前后的事。
 *
 * - `start()` 跑首夜；之后的夜晚由 `enterNight` 在白天收尾之后自动跑。
 * - 进白天：`dawn` 检查点 → 迁移 → 公开 "dawn" 条目 → 宣布夜里的生死
 *   变化 → 分发 `onDawn`。
 * - 结束白天：结算待处决项 → `execution` 检查点 → 分发 `onDusk` →
 *   `dusk` 检查点 → 置 `dayEnded`，停在白天等说书人准备入夜。
 * - 进夜晚：要求 `dayEnded` → 迁移 → 公开 "dusk" 条目 → 跑夜。
 * - 任一检查点拿到结论就终局：写结论、公开真相、封卷、封网关，本次操作
 *   后面的阶段与事件全部不再执行。
 *
 * 白天命令与循环方法一一对应，`game-engine.dispatch()` 校验完命令后直接
 * 调这里；`GameState` 始终是唯一写入对象，循环自己不存跨命令状态。
 */
export interface GameLoop {
  checkWin(): Promise<boolean>;
  assertCanAttemptNomination(request: NominationRequest): void;
  prepareVoteVisibility(token: string): import('../day/policy.js').VoteVisibility;
  getPublicDayPolicy(seat: number): ResolvedDayPolicy;
  recordPhraseTrigger(request: Extract<Command, { type: 'recordPhraseTrigger' }>): Promise<GameLoopResult>;
  useStorytellerAbility(request: Extract<Command, { type: 'useStorytellerAbility' }>): Promise<GameLoopResult>;
  /** Trusted host approval consumes only this declaration's original confirmation. */
  prepareDeclarationReview(request: PublicClaimRequest): Promise<RegistrationPlan> | undefined;
  cancelDeclarationReview(request: PublicClaimRequest): void;
  approveDeclaration(request: PublicClaimRequest, answer?: DeclarationRegistrationAnswer, statementTruth?: boolean): void;
  /** 开局入口：初始化完成后跑首夜（只在第 0 天夜晚调用）。 */
  readonly canInterruptDay: boolean;
  interruptPublicClaim(request: PublicClaimRequest): Promise<GameLoopResult>;
  readonly immediateMadnessSource: { role: string; seat: number; instanceId: string } | undefined;
  readonly canInterruptNight: boolean;
  interruptMadness(target: number, evidence: string, intentId: string, speech?: MadnessSpeech, publish?: () => Promise<void>): Promise<GameLoopResult>;
  start(): Promise<GameLoopResult>;
  acceptNomination(request: NominationRequest): Promise<GameLoopResult>;
  startVote(token: string): Promise<NominationCommandResult>;
  enterDay(): Promise<GameLoopResult>;
  /** 独立结算待处决项与胜负检查；不结束白天。 */
  execute(): Promise<GameLoopResult>;
  /** 说书人结束白天：处决结算、`onDusk` 与两个检查点；不迁移阶段。 */
  endDay(): Promise<GameLoopResult>;
  /** 白天收尾之后进入夜晚并跑夜。 */
  enterNight(): Promise<GameLoopResult>;
  nominate(request: NominationRequest): Promise<NominationCommandResult>;
  endNominations(): Promise<GameLoopResult>;
  publicClaim(request: PublicClaimRequest): Promise<GameLoopResult>;
  privateVisit(seat: number, request: PrivateVisitRequest, intentId: string): Promise<GameLoopResult>;
  judgeMadness(target: number, evidence: string, intentId: string, speech?: MadnessSpeech): Promise<GameLoopResult>;
  storytellerKill(target: number): Promise<GameLoopResult>;
  forceEnd(verdict: GameVerdict): GameLoopResult;
}

export function createGameLoop(deps: GameLoopDeps): GameLoop {
  const { state, registry, gateway, deathResolver, contexts, onNightScheduler } = deps;
  const defaults = createDayPolicies(state, registry, contexts, deps.scriptRoles);
  const policies = {...defaults, public: deps.publicDayPolicy ?? defaults.public};
  const assertCanAttemptNomination = (request: NominationRequest) => {
    assertCanNominate(state, request, policies.public(request.nominator), 'public');
  };
  let declarationContext: {seat: number; context: PluginContext} | undefined;
  const bus = createDayBus(state, {
    registry,
    buildContext: player => {
      if (declarationContext?.seat === player.seat) {
        const context = declarationContext.context;
        declarationContext = undefined;
        return context;
      }
      return contexts.buildContext(player);
    },
    ...(contexts.buildGrantedContext ? { buildGrantedContext: (grant: import('../plugin/granted-ability.js').GrantedAbility) => contexts.buildGrantedContext!(grant) } : {}),
  });

  const isDemon = (request: NightContextRequest): boolean =>
    registry.get(request.role)?.team === 'demon';

  let nightOpen = false;
  let nightJudgment: { run: () => Promise<void>; reject: (reason: unknown) => void } | undefined;
  const runNightInternal = async (): Promise<void> => {
    // 自己建调度器再交给管线：宿主要在夜晚期间拿它做换角补排。
    const scheduler = createNightScheduler(state, registry, deps.onNightProgress);
    onNightScheduler?.(scheduler);
    const scheduledSystems = new Set<string>();
    const refreshSystems = () => {
      for (const system of registry.systemAbilities ?? []) {
        for (const plan of system.plan(contexts.systemView())) {
          const key = `${system.id}:${plan.key}:${plan.actorSeat}`;
          if (scheduledSystems.has(key)) continue;
          scheduledSystems.add(key);
          scheduler.insertSystem(system.id, plan, groupId => contexts.runSystemAction(system.id, plan, groupId));
        }
      }
    };
    try {
      await contexts.flushIdentities?.();
      refreshSystems();
      nightOpen = true;
      await runNight(state, {
        interrupt: () => nightJudgment?.run(),
        refreshSystems,
        registry,
        scheduler,
        buildContext: (request) =>
          isDemon(request)
            ? contexts.buildNightContext(request, { tags: ['demon-ability'] })
            : contexts.buildNightContext(request),
      });
    } finally {
      nightOpen = false;
      nightJudgment?.reject(new GameLoopError('night closed before the pending judgment'));
      nightJudgment = undefined;
      if (!scheduler.closed) scheduler.close();
      onNightScheduler?.(null);
    }
  };

  const checkpoint = async (trigger: WinCheckTrigger): Promise<WinCheckpoint> => {
    const outcome = await evaluateWinCondition(
      state,
      {
        registry,
        buildContext: contexts.buildContext,
        ...(contexts.buildGrantedContext ? { buildGrantedContext: contexts.buildGrantedContext } : {}),
      },
      { trigger, base: baseWinVerdict(state, registry) },
    );
    if (outcome.verdict) {
      finish(outcome.verdict);
    }
    return { trigger, deferred: outcome.deferred, verdict: outcome.verdict };
  };

  /**
   * 终局收场：写结论、把公开生死补齐、封卷、封网关。
   *
   * 公开生死要在封卷前对齐 —— 投影层的座位视图只认 `deathAnnounced` /
   * `revivalAnnounced`，封卷只放宽日志可见性，不会替未公告的死亡补标记。
   * 黎明检查点直接终局时，夜里的死讯正是靠这里补上的。
   */
  const finish = (verdict: GameVerdict): void => {
    if (state.status === 'ended') return;
    state.status = 'ended';
    state.verdict = verdict;
    announcePublicLifecycle();
    recordGameEvent(state,{audience:{kind:'public'},event:{type:'game.ended',winner:verdict.winner,reason:verdict.reason}});
    revealJournal(state.journal);
    gateway.close();
  };

  const result = (checkpoints: readonly WinCheckpoint[] = []): GameLoopResult => ({
    ended: state.status === 'ended',
    verdict: state.verdict,
    checkpoints: [...checkpoints],
  });

  const assertRunning = (operation: string): void => {
    if (state.status === 'ended') {
      throw new GameLoopError(`cannot ${operation} after the game has ended`);
    }
  };

  const assertRunningDay = (operation: string): void => {
    assertRunning(operation);
    assertPhaseInvariants(state);
    if (state.phase !== 'day') {
      throw new GameLoopError(
        `${operation} can only run during daytime, got ${state.phase} ${state.dayNumber}`,
      );
    }
  };

  const start = async (): Promise<GameLoopResult> => {
    assertRunning('start');
    assertPhaseInvariants(state);
    if (state.phase !== 'night' || state.dayNumber !== 0) {
      throw new GameLoopError(
        'start() runs the first night only; later nights run inside enterNight()',
      );
    }
    await deps.beforeFirstNight?.();
    await runNightInternal();
    return result();
  };

  const enterDay = async (): Promise<GameLoopResult> => {
    // 终局先由循环自己拒绝；迁移方向与不变量仍归阶段机（PhaseTransitionError）。
    assertRunning('enterDay');
    assertCanEnterDay(state);

    const checkpoints: WinCheckpoint[] = [await checkpoint('dawn')];
    if (state.status === 'ended') {
      return result(checkpoints);
    }

    transitionPhase(state, 'enterDay');
    recordGameEvent(state,{audience:{kind:'public'},event:{type:'phase.changed',phase:state.phase,stage:'dawn'}});
    announcePublicLifecycle(true);
    await bus.emit({ type: 'dawn' });
    return result(checkpoints);
  };

  const execute = async (): Promise<GameLoopResult> => {
    assertRunningDay('execute');
    if (state.dayState.dayEnded) {
      throw new GameLoopError('cannot execute after the day has ended');
    }
    const settled = await settleExecution(state, { bus, registry, deathResolver });
    if (!settled) return result();
    return result([await checkpoint('execution')]);
  };

  /**
   * 说书人结束白天：结算待处决项、分发 `onDusk`、跑两个检查点，然后停在
   * 白天等说书人准备入夜。阶段迁移留给随后的 `enterNight`。
   */
  const endDay = async (): Promise<GameLoopResult> => {
    assertRunningDay('endDay');
    if (state.dayState.dayEnded) {
      throw new GameLoopError('endDay has already run today');
    }

    const checkpoints: WinCheckpoint[] = [];
    const settled = await settleExecution(state, { bus, registry, deathResolver });
    if (settled) {
      checkpoints.push(await checkpoint('execution'));
      if (state.status === 'ended') {
        return result(checkpoints);
      }
    }

    await bus.emit({ type: 'dusk' });
    await contexts.expireRetentions?.();
    checkpoints.push(await checkpoint('dusk'));
    if (state.status === 'ended') {
      return result(checkpoints);
    }

    state.dayState.dayEnded = true;
    return result(checkpoints);
  };

  const enterNight = async (): Promise<GameLoopResult> => {
    assertRunningDay('enterNight');
    // 白天必须已收尾；校验失败时不迁移、不公开条目、不跑夜。
    assertCanEnterNight(state);

    transitionPhase(state, 'enterNight');
    recordGameEvent(state,{audience:{kind:'public'},event:{type:'phase.changed',phase:state.phase,stage:'dusk'}});
    await runNightInternal();
    return result();
  };

  /**
   * 发起提名。普通提名只跑计票；若 `onNomination` 要求立即处决（贞洁者），
   * 则同一命令内按标准处决流程结算并跑 `execution` 检查点。
   *
   * 处决一旦发生，今天的提名即关闭（`executeSeat` 置 `executedToday`），
   * 先前挂着的待处决项一并作废 —— 今天的处决已经用掉了。白天本身不在这里
   * 收尾：`onDusk`、`dusk` 检查点与 `dayEnded` 仍留给说书人的 `endDay`，
   * 与普通白天一致。
   */
  const acceptNomination = async (request: NominationRequest): Promise<GameLoopResult> => {
    assertRunningDay('nominate');
    assertCanAttemptNomination(request);
    if (!state.dayState.acceptedNomination?.acceptance) {
      const nominee = findPlayer(state, request.nominee)!;
      const ctx = contexts.buildContext(nominee);
      const event = { nominator: { seat: request.nominator, alive: findPlayer(state, request.nominator)!.alive }, nominee: { seat: request.nominee, alive: nominee.alive } };
      let reference = registry.get(nominee.role)?.dayAbilities?.nominationReference?.(ctx, event);
      if (!reference) {
        for (const entry of activeAbilityBindings(state, registry, contexts, { seat: nominee.seat, includePlayer: () => false })) {
          reference = entry.plugin.dayAbilities?.nominationReference?.(entry.buildContext(), event);
          if (reference) break;
        }
      }
      // A role may add details (e.g. uses remaining) without replacing the nomination itself.
      const confirmation = reference == null || (typeof reference === 'object' && !Array.isArray(reference) && !('action' in reference))
        ? { ...reference, action: 'accept-nomination', targets: [request.nominator, request.nominee],
            nomineeRole: nominee.role, alive: nominee.alive, drunk: ctx.self.status.drunk, poisoned: ctx.self.status.poisoned }
        : reference;
      await confirmDayAction(ctx, '确认受理本次提名', confirmation);
    }
    return (await resolveAcceptance(request)).result;
  };

  const resolveAcceptance = async (request: NominationRequest): Promise<{
    result: GameLoopResult; outcome?: NominationResolution;
  }> => {
    assertNominationDeathSettled();
    const stopped = await acceptDay(state, request, { bus, gateway, policies });
    // A listener may have caught an error after the death pipeline partially committed.
    assertNominationDeathSettled();
    // Nomination listeners can change life before the ballot. Publish at this
    // day boundary so both voters and the next dawn see the correct baseline.
    announcePublicLifecycle();
    const checkpoints: WinCheckpoint[] = [];
    // The nomination fact bounds the complete delivery, including listeners from a previous attempt.
    for (let i = state.journal.entries.length - 1; i >= 0; i--) {
      const { event } = state.journal.entries[i]!;
      if (event.type === 'nomination.made') break;
      if (event.type === 'death.resolved' && event.outcome === 'killed') {
        checkpoints.push(await checkpoint('death'));
        break;
      }
    }
    if (state.status === 'ended') {
      delete state.dayState.acceptedNomination;
      return { result: result(checkpoints), outcome: { ...request, cancelled: true, interrupted: false,
        votes: 0, threshold: 0, result: 'rejected', tied: false, invalidated: false } };
    }
    if (stopped) return finishNomination(stopped, checkpoints);
    return { result: result(checkpoints) };
  };
  function assertNominationDeathSettled(): void {
    if (state.deathResolutionFailed) throw new GameLoopError('cannot continue a nomination after an interrupted death resolution');
  }
  const interruption = createVotingInterruption<() => Promise<GameLoopResult>, GameLoopResult>(async execute => {
    const outcome = await execute();
    if (state.dayState.executedToday || state.dayState.dayEnded) {
      for (const decision of gateway.pending()) if (decision.kind === 'vote') gateway.abandon(decision.id);
    }
    return outcome;
  });
  const startVote = async (token: string, checkpoints: readonly WinCheckpoint[] = []): Promise<NominationCommandResult> => {
    assertRunningDay('startVote');
    assertNominationDeathSettled();
    const outcome = await voteAcceptedNomination(state, token, { bus, gateway, interruption, policies });
    return finishNomination(outcome, checkpoints);
  };

  const nominate = async (
    request: NominationRequest,
  ): Promise<NominationCommandResult> => {
    assertRunningDay('nominate');
    const prior = state.dayState.acceptedNomination;
    if (prior?.completion && prior.nominator === request.nominator && prior.nominee === request.nominee) {
      return startVote(prior.token);
    }
    const accepted = await resolveAcceptance(request);
    if (accepted.outcome) return { outcome: accepted.outcome, result: accepted.result };
    return startVote(state.dayState.acceptedNomination!.token, accepted.result.checkpoints);
  };

  const finishNomination = async (outcome: NominationResolution, checkpoints: readonly WinCheckpoint[]): Promise<NominationCommandResult> => {
    if (outcome.executionSeat === undefined) {
      return { outcome, result: result(checkpoints) };
    }

    const progress = state.dayState.acceptedNomination?.completion?.execution;
    await executeSeat(state, outcome.executionSeat, { bus, registry, deathResolver, progress },
      !outcome.interrupted && outcome.executionSeat === outcome.nominee ? outcome.nominator : undefined);
    // 贞洁者的立即处决就是今天的处决：此前通过的提名不再执行。
    state.dayState.pendingExecution = null;
    const settled = result([...checkpoints, await checkpoint('execution')]);
    if (progress) delete state.dayState.acceptedNomination;
    return { outcome, result: settled };
  };

  /**
   * 提名阶段结束只是推进信号，不落状态、不结算待处决项 —— 处决统一在
   * `endDay` 里结算，晚点提名也仍然合法（Architecture.md §5 / §9-2）。
   */
  const endNominations = async (): Promise<GameLoopResult> => {
    assertRunningDay('endNominations');
    return result();
  };

  const declarationApprovals = new Map<string, {signature: string; statementTruth?: boolean; registration?: DeclarationRegistration}>();
  const declarationReviews = new Map<string, {claim: string; registration: DeclarationRegistration}>();
  const declarationPreparations = new Map<string, object>();
  const approvalKey = (request: PublicClaimRequest) => `${state.dayNumber}:${request.player}:${request.intentId ?? ''}`;
  const approvalSignature = (request: PublicClaimRequest) => {
    const player = findPlayer(state, request.player);
    return JSON.stringify([request.claim, player?.role, player?.alignment, player?.status.ability?.incarnation ?? 1]);
  };
  const prepareDeclarationReview = (request: PublicClaimRequest): Promise<RegistrationPlan> | undefined => {
    assertRunningDay('publicClaim');
    validatePublicClaim(state, request, registry);
    const player = findPlayer(state, request.player)!;
    const ctx = contexts.buildContext(player);
    const definition = resolveDayDeclaration(registry, request.claim);
    const review = definition.registrationReview?.(ctx, request.claim, getActualDayAbility(ctx, registry, definition.id));
    if (!review?.reads.length) return;
    if (!request.intentId) throw new GameLoopError('review requires declaration intentId');
    const claim = JSON.stringify(request.claim);
    const preparation = {};
    declarationPreparations.set(approvalKey(request), preparation);
    return contexts.prepareDeclarationRegistration(player, review).then(reservation => {
      if (declarationPreparations.get(approvalKey(request)) === preparation) {
        declarationReviews.set(approvalKey(request), {claim, registration:reservation});
        declarationPreparations.delete(approvalKey(request));
      }
      return reservation.plan;
    });
  };
  const cancelDeclarationReview = (request: PublicClaimRequest): void => {
    declarationReviews.delete(approvalKey(request)); declarationPreparations.delete(approvalKey(request));
  };
  const approveDeclaration = (request: PublicClaimRequest, answer?: DeclarationRegistrationAnswer, statementTruth?: boolean): void => {
    assertRunningDay('publicClaim');
    validatePublicClaim(state, request, registry);
    if (!request.intentId) throw new GameLoopError('approval requires declaration intentId');
    if (statementTruth !== undefined && (typeof statementTruth !== 'boolean' || !resolveDayDeclaration(registry, request.claim).statementRuling)) {
      throw new GameLoopError('unexpected declaration ruling');
    }
    const prepared = declarationReviews.get(approvalKey(request));
    if (prepared && prepared.claim !== JSON.stringify(request.claim)) throw new GameLoopError('declaration review does not match the approved claim');
    const registration = prepared?.registration;
    if (!!registration !== !!answer) throw new GameLoopError('declaration registration answer required only for the prepared review');
    if (registration && answer) registration.approve(answer);
    declarationReviews.delete(approvalKey(request));
    declarationApprovals.set(approvalKey(request), {signature: approvalSignature(request), statementTruth, ...(registration ? {registration} : {})});
  };
  const publicClaim = async (request: PublicClaimRequest): Promise<GameLoopResult> => {
    assertRunningDay('publicClaim');
    if (state.dayState.dayEnded) throw new GameLoopError('cannot declare after the day has ended');
    const claim = request.claim;
    const definition = resolveDayDeclaration(registry, claim);
    const proposed = definition.presentation?.(claim);
    const intentId = request.intentId ?? ('intentId' in claim ? claim.intentId : undefined) ?? proposed?.intentId;
    const presentation = proposed ? { ...proposed, intentId: intentId! } : undefined;
    const key = intentId ? `dayDeclaration:${request.player}:${intentId}` : undefined;
    const signature = JSON.stringify({ action: definition.id, claim });
    if (key && completedIntent(key, signature)) return result();
    validatePublicClaim(state, request, registry);
    if (presentation && (!findPlayer(state, presentation.target) || !/^[A-Za-z0-9_-]{1,100}$/.test(presentation.intentId) || !presentation.ability.trim())) throw new GameLoopError('invalid declaration presentation');
    const actor = findPlayer(state, request.player)!;
    const ctx = contexts.buildContext(actor);
    const approval = declarationApprovals.get(approvalKey(request));
    if (approval !== undefined) {
      declarationApprovals.delete(approvalKey(request));
      if (approval.signature !== approvalSignature(request)) throw new GameLoopError('declaration conditions changed after approval');
    } else await definition.confirm?.(ctx, claim, getActualDayAbility(ctx, registry, definition.id));
    const target = presentation ? findPlayer(state, presentation.target) : undefined;
    const wasAlive = target ? isAliveForRules(target) : false;
    if (approval?.registration || actor.registeredAlive) declarationContext = {seat: request.player,
      context: contexts.buildContext(actor, { declarationRegistration: approval?.registration, simulateSecret: true })};
    try { await submitPublicClaim(state, request, { bus, registry, statementTruth: approval?.statementTruth }); }
    finally { declarationContext = undefined; }
    await definition.perform?.(ctx, claim);
    if (definition.logResolution && presentation) {
      recordGameEvent(state, { audience: { kind: 'public' }, event: { type: 'declaration.resolved', actor: request.player,
        ...presentation, died: wasAlive && !isAliveForRules(findPlayer(state, presentation.target)!) } });
    }
    if (key) completeIntent(key, signature);
    const checkpoints = [await checkpoint('publicClaim')];
    announcePublicLifecycle();
    return result(checkpoints);
  };

  function completedIntent(key: string, signature: string): boolean {
    const previous = state.ruleState?.[key];
    if (previous !== undefined && previous !== signature) throw new GameLoopError('intentId already used for different content');
    return previous === signature;
  }
  function completeIntent(key: string, signature: string): void {
    state.ruleState ??= {};
    state.ruleState[key] = signature;
  }
  const privateVisit = async (seat: number, request: PrivateVisitRequest, intentId: string): Promise<GameLoopResult> => {
    assertRunningDay('privateVisit');
    const actor = findPlayer(state, seat);
    if (!actor || state.dayState.dayEnded) throw new GameLoopError('cannot visit outside an active day');
    const definition = resolveDayPrivateVisit(registry, request);
    if (!definition) throw new GameLoopError('unknown private visit request');
    if (!isPubliclyAlive(state, seat) && !definition.allowDead) throw new GameLoopError('only a living player may visit during the day');
    definition.validate?.(request);
    const key = `privateVisit:${seat}:${intentId}`;
    const signature = JSON.stringify({ day: state.dayNumber, request });
    if (completedIntent(key, signature)) return result();
    let bindings;
    if (definition.scriptRequest) {
      const {role,actors} = definition.scriptRequest;
      if (!deps.scriptRoles?.includes(role) || !actors.includes(actor.role) || !actor.alive)
        throw new GameLoopError('private request is unavailable');
      recordGameEvent(state,{audience:{kind:'seat',seat},actorSeat:seat,event:{
        type:'choice.made',chooserSeat:seat,displayRole:actor.role,choiceKind:'role',
        grantedByOther:true,selection:{role},
      }});
    }
    if (definition.invitedBy) {
      const target = findPlayer(state, Number(request.question));
      const { team, role } = definition.invitedBy;
      const eligible = registry.get(actor.role)?.team === team || (team === 'demon' && state.demonHolderSeat === seat);
      if (!target || !eligible || !invitedGuess(registry, definition, { seat, entries: state.journal.entries })?.remaining) {
        throw new GameLoopError('private visit is unavailable');
      }
      const spent = state.journal.entries.some(entry => isGuestGuess(entry, definition.id));
      // Both the successful and ignored guesses give only the same private receipt.
      recordGameEvent(state, { audience: { kind: 'seat', seat }, actorSeat: seat, event: {
        type: 'choice.made', chooserSeat: seat, displayRole: definition.id, choiceKind: 'player',
        grantedByOther: true, selection: { seats: [target.seat] },
      } });
      bindings = spent ? [] : activeAbilityBindings(state, registry, contexts, { seat: target.seat })
        .filter(binding => binding.role === role);
    } else {
      bindings = activeAbilityBindings(state, registry, contexts, { seat, includePlayer: () => true });
    }
    for (const entry of bindings) {
      const ctx = !definition.invitedBy && entry.player?.registeredAlive
        ? contexts.buildContext(actor, { simulateSecret: true }) : entry.buildContext();
      await entry.plugin.hooks.onPrivateVisit?.(ctx, { player: { seat, alive: isAliveForRules(actor) }, request });
    }
    completeIntent(key, signature);
    return result([await checkpoint('ability')]);
  };
  const recordPhraseTrigger = async (request: Extract<Command, { type: 'recordPhraseTrigger' }>): Promise<GameLoopResult> => {
    const key = `recordPhraseTrigger:${request.intentId}`;
    const signature = JSON.stringify([state.dayNumber, state.phase, request.seat, request.phraseKey, request.channel, request.count ?? 1]);
    if (completedIntent(key, signature)) return result();
    assertRunning(request.type);
    const player = findPlayer(state, request.seat)!;
    const event = { player: { seat: player.seat, alive: player.alive }, phraseKey: request.phraseKey,
      channel: request.channel, count: request.count ?? 1, intentId: request.intentId };
    const journalKey = `${key}:journal`;
    if (!completedIntent(journalKey, signature)) {
      recordGameEvent(state, { audience: { kind: 'truth' }, event: { type: 'phrase.triggered', ...event, player: player.seat } });
      completeIntent(journalKey, signature);
    }
    for (const entry of activeAbilityBindings(state, registry, contexts)) {
      const hook = entry.plugin.hooks.onPhraseTriggered;
      if (!hook) continue;
      const ctx = entry.buildContext();
      const deliveryKey = `${key}:ability:${entry.grant?.id ?? ctx.ability.instanceId}`;
      if (completedIntent(deliveryKey, signature)) continue;
      await hook(ctx, event);
      completeIntent(deliveryKey, signature);
    }
    completeIntent(key, signature);
    return result([await checkpoint('ability')]);
  };

  const useStorytellerAbility = async (request: Extract<Command, { type: 'useStorytellerAbility' }>): Promise<GameLoopResult> => {
    const key = `useStorytellerAbility:${request.intentId}`;
    const signature = JSON.stringify([state.dayNumber, state.phase, request.seat, request.abilityId, request.targets, request.instanceId]);
    if (completedIntent(key, signature)) return result();
    assertRunning(request.type);
    const event = { abilityId: request.abilityId, targets: request.targets.map(seat => {
      const target = findPlayer(state, seat)!; return { seat, alive: target.alive };
    }), intentId: request.intentId };
    for (const entry of activeAbilityBindings(state, registry, contexts, { seat: request.seat, includePlayer: () => true })) {
      const hook = entry.plugin.hooks.onStorytellerAction;
      if (!hook) continue;
      const ctx = entry.buildContext();
      if (entry.player && !ctx.ability.active) continue;
      const instanceId = entry.grant?.id ?? ctx.ability.instanceId;
      if (request.instanceId && request.instanceId !== instanceId) continue;
      const deliveryKey = `${key}:ability:${instanceId}`;
      if (completedIntent(deliveryKey, signature)) continue;
      await hook(ctx, event);
      completeIntent(deliveryKey, signature);
    }
    completeIntent(key, signature);
    const checkpoints = [await checkpoint('ability')];
    if (state.phase === 'day') announcePublicLifecycle();
    return result(checkpoints);
  };

  const executionAvailable = () => state.phase !== 'day' || (!state.dayState.executedToday && !state.dayState.dayEnded);
  const immediateMadnessBinding = () => {
    if (state.status === 'ended' || !executionAvailable()) return;
    for (const entry of activeAbilityBindings(state, registry, contexts)) {
      const hook = entry.plugin.hooks.onImmediateMadness;
      if (!hook) continue;
      const ctx = entry.buildContext();
      if (ctx.ability.active && !ctx.ability.impaired) return { ctx, hook, role: entry.role, seat: entry.seat };
    }
  };
  const judgeMadness = async (target: number, evidence: string, intentId: string, speech?: MadnessSpeech): Promise<GameLoopResult> => {
    const player = findPlayer(state, target);
    if (!player) throw new GameLoopError('unknown madness target');
    const key = `judgeMadness:${intentId}`;
    const signature = JSON.stringify({ day: state.dayNumber, phase: state.phase, target, evidence, speech });
    if (completedIntent(key, signature)) return result();
    assertRunning('judgeMadness');
    const executionAllowed = executionAvailable();
    const event = { player: { seat: target, alive: player.alive }, evidence, executionAllowed };
    let execution: number | undefined;
    if (speech) {
      // The host can retry a submission, but cannot put the same utterance on trial twice.
      const speechKey = speech.kind === 'public' ? `speech:public:${speech.seq}` : `speech:witness:${target}:${speech.at}`;
      const current = () => player.alive && executionAvailable() && deps.isSpeechCurrent?.(target, evidence, speech) === true;
      const source = immediateMadnessBinding();
      if (!source || state.ruleState?.[speechKey] || !current()) return result();
      const response = await source.hook(source.ctx, { ...event, current });
      if (response?.immediateExecution?.seat === target && current()) execution = target;
      completeIntent(speechKey, intentId);
      if (execution === undefined) {
        completeIntent(key, signature);
        return result();
      }
    } else {
      for (const entry of activeAbilityBindings(state, registry, contexts)) {
        const response = await entry.plugin.hooks.onMadness?.(entry.buildContext(), event);
        if (response?.immediateExecution && executionAllowed) { execution = response.immediateExecution.seat; break; }
      }
    }
    if (execution !== undefined) {
      await executeSeat(state, execution, { bus, registry, deathResolver, announceAtNight: !!speech });
      if (state.phase === 'day') {
        state.dayState.pendingExecution = null;
        delete state.dayState.acceptedNomination;
      }
      completeIntent(key, signature);
      const checkpoints = [await checkpoint('execution')];
      if (state.phase === 'day') announcePublicLifecycle();
      return result(checkpoints);
    }
    completeIntent(key, signature);
    // Hooks can resolve an entire batch of direct ability deaths without asking
    // for execution. Check only after that batch, then publish current day life.
    const checkpoints = [await checkpoint('death')];
    if (state.phase === 'day') announcePublicLifecycle();
    return result(checkpoints);
  };

  const storytellerKill = async (target: number): Promise<GameLoopResult> => {
    assertRunning('storytellerKill');
    const player = findPlayer(state, target);
    if (!player) {
      throw new GameLoopError(`no player occupies seat ${target}`);
    }

    await deathResolver.submit({
      target: { seat: player.seat, alive: player.alive },
      source: STORYTELLER_KILL_SOURCE,
      sourceSeat: null,
      tags: ['pierce'],
    });

    const checkpoints = [await checkpoint('death')];
    if (state.phase === 'day') {
      announcePublicLifecycle();
    }
    return result(checkpoints);
  };

  const forceEnd = (verdict: GameVerdict): GameLoopResult => {
    assertRunning('forceEnd');
    finish(verdict);
    return result();
  };

  /**
   * 把公开生死对齐到真相：按日志里已有的 `deathAnnounced` / `revivalAnnounced`
   * 重放桌面标记（开局全活），再按座位序补上差的那些。幂等 —— 没有差的
   * 就不写条目，所以重复调用安全。
   */
  function announcePublicLifecycle(atDawn = false): void {
    const publiclyAlive = new Set(state.players.map((player) => player.seat));
    for (const entry of state.journal.entries) {
      if (entry.audience.kind !== 'public') {
        continue;
      }
      if (entry.event.type !== 'life.announced') {
        continue;
      }
      const seat = entry.event.seat;
      if (typeof seat !== 'number') {
        continue;
      }
      if (!entry.event.alive) {
        publiclyAlive.delete(seat);
      } else {
        publiclyAlive.add(seat);
      }
    }

    for (const player of state.players) {
      if (!isAliveForRules(player) && publiclyAlive.has(player.seat)) {
        recordGameEvent(state,{audience:{kind:'public'},event:{type:'life.announced',atDawn,seat:player.seat,alive:false}});
      } else if (isAliveForRules(player) && !publiclyAlive.has(player.seat)) {
        recordGameEvent(state,{audience:{kind:'public'},event:{type:'life.announced',atDawn,seat:player.seat,alive:true}});
      }
    }
  }

  return {
    checkWin: async () => {
      if (state.status === 'ended') return true;
      return (await checkpoint('death')).verdict !== null;
    },
    prepareVoteVisibility: token => prepareVoteVisibility(state, token, policies),
    assertCanAttemptNomination, getPublicDayPolicy: policies.public,
    recordPhraseTrigger, useStorytellerAbility,
    approveDeclaration, prepareDeclarationReview, cancelDeclarationReview,
    get canInterruptDay() { return interruption.available; },
    interruptPublicClaim: async request => {
      if (!declarationCanInterrupt(resolveDayDeclaration(registry, request.claim), 'vote')) throw new GameLoopError('declaration cannot interrupt voting');
      return interruption.enqueue(() => publicClaim(request));
    },
    get immediateMadnessSource() {
      const binding = immediateMadnessBinding();
      if (binding) return { role: binding.role, seat: binding.seat, instanceId: binding.ctx.ability.instanceId };
    },
    get canInterruptNight() { return nightOpen && !nightJudgment && state.status !== 'ended'; },
    interruptMadness(target, evidence, intentId, speech, publish) {
      if (state.phase === 'day') return interruption.enqueue(() => judgeMadness(target, evidence, intentId, speech));
      if (!speech || !nightOpen || nightJudgment) throw new GameLoopError('night judgment unavailable');
      return new Promise((resolve, reject) => {
        nightJudgment = { reject, run: async () => {
          try {
            const outcome = await judgeMadness(target, evidence, intentId, speech);
            await publish?.();
            resolve(outcome);
          } catch (error) { reject(error); throw error; }
          finally { nightJudgment = undefined; }
        } };
      });
    },
    start,
    enterDay,
    execute,
    endDay,
    enterNight,
    nominate,
    acceptNomination,
    startVote,
    endNominations,
    publicClaim,
    privateVisit,
    judgeMadness,
    storytellerKill,
    forceEnd,
  };
}
