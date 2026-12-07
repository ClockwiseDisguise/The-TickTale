import { findPlayer } from '../domain/game-state.js';
import type { GameState, NominationRecord } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import { isAliveForRules } from '../domain/player.js';
import type { PlayerRef } from '../domain/player-ref.js';
import type { DecisionGateway } from '../ports/decision-gateway.js';
import type { DayBus } from './day-bus.js';
import { type VotingDeps, runVoting } from './voting.js';

/** 提名不合法：死者发起、今日已发起 / 已被提名 / 已处决、座位不存在。 */
export class NominationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NominationError';
  }
}

export interface NominationRequest {
  /** 发起提名的座位。必须是活人。 */
  readonly nominator: number;
  /** 被提名的座位。存活与死亡玩家都可以被提名，发起者也可提名自己。 */
  readonly nominee: number;
}

export interface NominationDeps {
  readonly interruption?: VotingDeps['interruption'];
  readonly bus: DayBus;
  /**
   * 投票决策点走一局一个的等待管道。`nominate` 是一个命令：提名事实落定、
   * emit 之后当场开票，房间队列在投票挂起期间拒绝其他写命令
   * （Architecture.md §9）。所以"同一时间只有一项提名在进行"由命令队列
   * 结构性保证，不需要额外的在飞标记。
   */
  readonly gateway: DecisionGateway;
}

/** 一次提名走完的完整结果：提名事实、票数、结论。 */
export interface NominationOutcome extends NominationRecord {
  /** No tally was committed because another operation closed the ballot. */
  readonly cancelled?: true;
  /** 达到门槛但与今日最高票相同（平票，待处决项清空）。 */
  readonly tied: boolean;
  /** 本次计票的处决门槛。 */
  readonly threshold: number;
  /** 本次提名被插件判为无效（票数已归零、结论为 rejected）。 */
  readonly invalidated: boolean;
  readonly interrupted: false;
}

/**
 * 提名被能力当场打断：`onNomination` 返回了 `immediateExecution`。
 *
 * 这段流程没有开票，所以没有真正的计票结论：`votes` / `result` /
 * `threshold` 等字段只是占位，消费方必须先判 `interrupted` 再使用。
 * 宿主必须按 `executionSeat` 走标准处决结算并关闭当日提名；白天仍由
 * 说书人的 `endDay` 收尾。
 */
export interface InterruptedNomination {
  readonly nominator: number;
  readonly nominee: number;
  readonly votes: 0;
  readonly result: 'rejected';
  readonly tied: false;
  readonly threshold: 0;
  readonly invalidated: false;
  readonly interrupted: true;
  /** 被立即处决的座位（贞洁者的提名者）。 */
  readonly executionSeat: number;
}

export type NominationResolution = NominationOutcome | InterruptedNomination;

/**
 * 发起一次提名并跑完投票（Architecture.md §5 / DemandDesign/05 §5）。
 *
 * 已拍板的限制全部在这里查：发起者必须存活；每人每天只能发起一次、只能
 * 被提名一次（查今日的提名记录）；今天一旦发生过处决
 * （`dayState.executedToday`），提名全部关闭。被提名者可以是任何人 ——
 * 包括发起者自己与死者，被提名权不随死亡消失。
 *
 * 顺序是刻意的：先 emit `nomination`（公开条目与所有 `onNomination` 钩子
 * 先响应），再开票；投票结果回来后才把记录写进 `dayState`、更新待处决项。
 * 提名事件里带的是事实，不裁断谁该死；计票结论只决定 `pendingExecution`。
 *
 * 若 `onNomination` 返回 `immediateExecution`（贞洁者），提名当场被打断：
 * 不开票、不落记录，直接返回 `InterruptedNomination`。处决结算与关闭提名
 * 是宿主的职责，不在本模块内做；白天何时收尾仍由说书人决定。
 *
 * 平票的落地：本次达到门槛但票数等于今日最高票时，`pendingExecution`
 * 清空（双方都不处决）；后续提名必须严格超过这个数才能重新挂上待处决项。
 */
export async function nominate(
  state: GameState,
  request: NominationRequest,
  deps: NominationDeps,
): Promise<NominationResolution> {
  const stopped = await acceptNomination(state, request, deps);
  if (stopped) return stopped;
  return voteAcceptedNomination(state, state.dayState.acceptedNomination!.token, deps);
}

/** Acceptance owns hooks; ballot start consumes its token without emitting again. */
export async function acceptNomination(state: GameState, request: NominationRequest, deps: NominationDeps): Promise<InterruptedNomination | null> {
  assertCanNominate(state, request);

  const nominator = findPlayer(state, request.nominator);
  const nominee = findPlayer(state, request.nominee);
  if (!nominator || !nominee) {
    // assertCanNominate 已经查过，这里只是收窄类型。
    throw new NominationError('nomination seats were lost between validation and dispatch');
  }

  const emitted = await deps.bus.emit({
    type: 'nomination',
    nominator: playerRef(nominator),
    nominee: playerRef(nominee),
  });

  if (emitted.immediateExecution) return { ...request, votes: 0, result: 'rejected', tied: false, threshold: 0, invalidated: false, interrupted: true, executionSeat: emitted.immediateExecution.seat };
  const token = state.gameId + ':day' + state.dayNumber + ':nomination' + (state.dayState.nominations.length + 1);
  state.dayState.acceptedNomination = { ...request, token };
  return null;
}

export async function voteAcceptedNomination(state: GameState, token: string, deps: NominationDeps): Promise<NominationOutcome> {
  const request = state.dayState.acceptedNomination;
  if (!request || request.token !== token) throw new NominationError('no matching accepted nomination');
  if (request.votingStarted) throw new NominationError('voting has already started for this nomination');
  state.dayState.acceptedNomination = { ...request, votingStarted: true };
  const nominator = findPlayer(state, request.nominator)!;
  const nominee = findPlayer(state, request.nominee)!;
  const outcome = await runVoting(
    state,
    { nominator: nominator.seat, nominee: nominee.seat },
    { gateway: deps.gateway, bus: deps.bus, interruption: deps.interruption },
  ).catch(error => {
    // A failed ballot opening returns to the same public nomination window for retry.
    if (state.dayState.acceptedNomination?.token === token) state.dayState.acceptedNomination = request;
    throw error;
  });

  const record: NominationRecord = {
    nominator: nominator.seat,
    nominee: nominee.seat,
    votes: outcome.votes,
    result: outcome.result,
  };
  if (outcome.cancelled) {
    delete state.dayState.acceptedNomination;
    return { ...record, ...outcome, interrupted: false };
  }
  state.dayState.nominations.push(record);
  delete state.dayState.acceptedNomination;

  if (outcome.result === 'passed') {
    state.dayState.pendingExecution = nominee.seat;
  } else if (outcome.tied) {
    // 平票：此前挂在待处决项上的人也一并作废（DemandDesign/05 §5.5.4）。
    state.dayState.pendingExecution = null;
  }

  return {
    ...record,
    tied: outcome.tied,
    threshold: outcome.threshold,
    invalidated: outcome.invalidated,
    interrupted: false,
  };
}

/** 提名合法性校验。命令层在开票前调用，也可单独用于界面置灰判断。 */
export function assertCanNominate(state: GameState, request: NominationRequest): void {
  if (state.dayState.acceptedNomination) throw new NominationError('a nomination is already accepted');
  const nominator = findPlayer(state, request.nominator);
  if (!nominator) {
    throw new NominationError(`no player occupies seat ${request.nominator}`);
  }
  const nominee = findPlayer(state, request.nominee);
  if (!nominee) {
    throw new NominationError(`no player occupies seat ${request.nominee}`);
  }
  if (!isAliveForRules(nominator)) {
    throw new NominationError(`seat ${nominator.seat} is dead and cannot nominate`);
  }
  // 处决一旦发生，白天即结束（被处决者是否死亡不影响）；只是收尾仍由
  // 说书人的 endDay 决定，所以这里用 executedToday 而不是 dayEnded。
  if (state.dayState.executedToday) {
    throw new NominationError('an execution has already happened today; nominations are closed');
  }
  if (state.dayState.nominations.some((record) => record.nominator === nominator.seat)) {
    throw new NominationError(`seat ${nominator.seat} has already nominated today`);
  }
  if (state.dayState.nominations.some((record) => record.nominee === nominee.seat)) {
    throw new NominationError(`seat ${nominee.seat} has already been nominated today`);
  }
}

function playerRef(player: Player): PlayerRef {
  return { seat: player.seat, alive: player.alive };
}
