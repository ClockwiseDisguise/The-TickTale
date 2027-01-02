import { declarationCanInterrupt, resolveDayDeclaration } from '../day/abilities.js';
import type { DeclarationRegistrationAnswer } from '../day/ability-types.js';
import { settleExecution } from '../day/execution.js';
import { acceptStorytellerBallot, type NominationRequest, type NominationResolution } from '../day/nomination.js';
import type { ResolvedDayPolicy, VoteVisibility } from '../day/policy.js';
import type { PublicClaimRequest } from '../day/public-claim.js';
import type { DeathResolver } from '../death/death-resolver.js';
import type { GameState } from '../domain/game-state.js';
import { recordGameEvent } from '../journal/index.js';
import type { NightProgress, NightScheduler } from '../night/night-scheduler.js';
import type { GameVerdict } from '../plugin/hooks.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import type { DecisionGateway } from '../ports/decision-gateway.js';
import type { RegistrationPlan } from '../registration/registration-context.js';
import type { Command, MadnessSpeech, PrivateVisitRequest } from './command.js';
import type { ContextFactory } from './context.js';
import { createDeclarationCommands } from './loop/declarations.js';
import {
  createLoopLifecycle, createNightCycle, GameLoopError, type GameLoopResult, type WinCheckpoint,
} from './loop/lifecycle.js';
import { createNominationCommands } from './loop/nominations.js';
import { createStorytellerCommands } from './loop/storyteller.js';
import {
  assertCanEnterDay,
  assertCanEnterNight,
  assertPhaseInvariants,
  transitionPhase,
} from './phase-machine.js';

export { GameLoopError, type GameLoopResult, type WinCheckpoint };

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
  readonly onNightBoundary?: () => Promise<void> | undefined;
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
 * 调这里。`GameState` 保存可重放的进度，审批和中断窗口只属于当前这一局。
 */
export interface GameLoop {
  checkWin(): Promise<boolean>;
  assertCanAttemptNomination(request: NominationRequest): void;
  prepareVoteVisibility(token: string): VoteVisibility;
  getPublicDayPolicy(seat: number): ResolvedDayPolicy;
  getVoteThreshold(): number | undefined;
  canCloseNominations(): boolean;
  recordPhraseTrigger(request: Extract<Command, { type: 'recordPhraseTrigger' }>): Promise<GameLoopResult>;
  useStorytellerAbility(request: Extract<Command, { type: 'useStorytellerAbility' }>): Promise<GameLoopResult>;
  /** Trusted host approval consumes only this declaration's original confirmation. */
  prepareDeclarationReview(request: PublicClaimRequest): Promise<RegistrationPlan> | undefined;
  cancelDeclarationReview(request: PublicClaimRequest): void;
  approveDeclaration(request: PublicClaimRequest, answer?: DeclarationRegistrationAnswer, statementTruth?: boolean): void;
  readonly canInterruptDay: boolean;
  interruptPublicClaim(request: PublicClaimRequest): Promise<GameLoopResult>;
  readonly immediateMadnessSource: { role: string; seat: number; instanceId: string } | undefined;
  readonly canInterruptNight: boolean;
  interruptMadness(target: number, evidence: string, intentId: string, speech?: MadnessSpeech, publish?: () => Promise<void>): Promise<GameLoopResult>;
  /** 开局入口：初始化完成后跑首夜（只在第 0 天夜晚调用）。 */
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
  const { state, registry, deathResolver, contexts } = deps;
  const lifecycle = createLoopLifecycle(deps);
  const { assertRunning, assertRunningDay, checkpoint, announcePublicLifecycle, result } = lifecycle;
  const declarations = createDeclarationCommands(deps, lifecycle);
  const { bus, publicClaim } = declarations;
  const nominations = createNominationCommands(deps, lifecycle, bus);
  const execution = { bus, registry, deathResolver, storytellerExecution: nominations.storytellerExecution };
  const storyteller = createStorytellerCommands(deps, lifecycle, bus);
  const night = createNightCycle(deps, storyteller.judgeMadness);

  const start = async (): Promise<GameLoopResult> => {
    assertRunning('start');
    assertPhaseInvariants(state);
    if (state.phase !== 'night' || state.dayNumber !== 0) {
      throw new GameLoopError(
        'start() runs the first night only; later nights run inside enterNight()',
      );
    }
    await deps.beforeFirstNight?.();
    await night.run();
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
    recordGameEvent(state, { audience: { kind: 'public' }, event: { type: 'phase.changed', phase: state.phase, stage: 'dawn' } });
    announcePublicLifecycle(true);
    await bus.emit({ type: 'dawn' });
    return result(checkpoints);
  };

  const execute = async (): Promise<GameLoopResult> => {
    assertRunningDay('execute');
    if (state.dayState.dayEnded) {
      throw new GameLoopError('cannot execute after the day has ended');
    }
    nominations.assertCanCloseNominations();
    const settled = await settleExecution(state, execution);
    if (!settled) return result();
    const checked = await checkpoint('execution', settled.verdict);
    if (state.status !== 'ended') await nominations.offerAdditionalNomination();
    return result([checked]);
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

    nominations.assertCanCloseNominations();
    const checkpoints: WinCheckpoint[] = [];
    const settled = await settleExecution(state, execution);
    if (settled) {
      checkpoints.push(await checkpoint('execution', settled.verdict));
      if (state.status === 'ended') {
        return result(checkpoints);
      }
      if (await nominations.offerAdditionalNomination()) return result(checkpoints);
    }

    const dusk = await bus.emit({ type: 'dusk' });
    if (dusk.verdict) return lifecycle.forceEnd(dusk.verdict);
    if (dusk.storytellerVoteBy !== undefined) {
      acceptStorytellerBallot(state, dusk.storytellerVoteBy, !!nominations.storytellerExecution);
      announcePublicLifecycle();
      return result(checkpoints);
    }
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
    recordGameEvent(state, { audience: { kind: 'public' }, event: { type: 'phase.changed', phase: state.phase, stage: 'dusk' } });
    await night.run();
    return result();
  };

  return {
    checkWin: lifecycle.checkWin,
    prepareVoteVisibility: nominations.prepareVoteVisibility,
    assertCanAttemptNomination: nominations.assertCanAttemptNomination,
    getPublicDayPolicy: nominations.getPublicDayPolicy,
    getVoteThreshold: nominations.getVoteThreshold,
    canCloseNominations: nominations.canCloseNominations,
    recordPhraseTrigger: storyteller.recordPhraseTrigger,
    useStorytellerAbility: storyteller.useStorytellerAbility,
    approveDeclaration: declarations.approveDeclaration,
    prepareDeclarationReview: declarations.prepareDeclarationReview,
    cancelDeclarationReview: declarations.cancelDeclarationReview,
    get canInterruptDay() { return nominations.canInterruptDay; },
    interruptPublicClaim: async request => {
      if (!declarationCanInterrupt(resolveDayDeclaration(registry, request.claim), 'vote')) {
        throw new GameLoopError('declaration cannot interrupt voting');
      }
      return nominations.enqueue(() => publicClaim(request));
    },
    get immediateMadnessSource() { return storyteller.immediateMadnessSource; },
    get canInterruptNight() { return night.canInterruptNight; },
    interruptMadness(target, evidence, intentId, speech, publish) {
      if (state.phase === 'day') {
        return nominations.enqueue(() => storyteller.judgeMadness(target, evidence, intentId, speech));
      }
      return night.interruptMadness(target, evidence, intentId, speech, publish);
    },
    start, enterDay, execute, endDay, enterNight,
    nominate: nominations.nominate,
    acceptNomination: nominations.acceptNomination,
    startVote: nominations.startVote,
    endNominations: nominations.endNominations,
    publicClaim,
    privateVisit: declarations.privateVisit,
    judgeMadness: storyteller.judgeMadness,
    storytellerKill: storyteller.storytellerKill,
    forceEnd: lifecycle.forceEnd,
  };
}
