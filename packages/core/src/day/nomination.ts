import { findPlayer } from '../domain/game-state.js';
import type { GameState, NominationRecord } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import type { PlayerRef } from '../perception/player-ref.js';
import type { DecisionGateway } from '../ports/decision-gateway.js';
import type { DayBus } from './day-bus.js';
import { runVoting } from './voting.js';

/** 提名不合法：死者发起、今日已发起 / 已被提名、座位不存在。 */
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
  /** 达到门槛但与今日最高票相同（平票，待处决项清空）。 */
  readonly tied: boolean;
  /** 本次计票的处决门槛。 */
  readonly threshold: number;
  /** 本次提名被插件判为无效（票数已归零、结论为 rejected）。 */
  readonly invalidated: boolean;
}

/**
 * 发起一次提名并跑完投票（Architecture.md §5 / DemandDesign/05 §5）。
 *
 * 已拍板的限制全部在这里查：发起者必须存活；每人每天只能发起一次、只能
 * 被提名一次（查今日的提名记录）。被提名者可以是任何人 —— 包括发起者自己
 * 与死者，被提名权不随死亡消失。
 *
 * 顺序是刻意的：先 emit `nomination`（公开条目与所有 `onNomination` 钩子
 * 先响应），再开票；投票结果回来后才把记录写进 `dayState`、更新待处决项。
 * 提名事件里带的是事实，不裁断谁该死；计票结论只决定 `pendingExecution`。
 *
 * 平票的落地：本次达到门槛但票数等于今日最高票时，`pendingExecution`
 * 清空（双方都不处决）；后续提名必须严格超过这个数才能重新挂上待处决项。
 */
export async function nominate(
  state: GameState,
  request: NominationRequest,
  deps: NominationDeps,
): Promise<NominationOutcome> {
  assertCanNominate(state, request);

  const nominator = findPlayer(state, request.nominator);
  const nominee = findPlayer(state, request.nominee);
  if (!nominator || !nominee) {
    // assertCanNominate 已经查过，这里只是收窄类型。
    throw new NominationError('nomination seats were lost between validation and dispatch');
  }

  await deps.bus.emit({
    type: 'nomination',
    nominator: playerRef(nominator),
    nominee: playerRef(nominee),
  });

  const outcome = await runVoting(
    state,
    { nominator: nominator.seat, nominee: nominee.seat },
    { gateway: deps.gateway, bus: deps.bus },
  );

  const record: NominationRecord = {
    nominator: nominator.seat,
    nominee: nominee.seat,
    votes: outcome.votes,
    result: outcome.result,
  };
  state.dayState.nominations.push(record);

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
  };
}

/** 提名合法性校验。命令层在开票前调用，也可单独用于界面置灰判断。 */
export function assertCanNominate(state: GameState, request: NominationRequest): void {
  const nominator = findPlayer(state, request.nominator);
  if (!nominator) {
    throw new NominationError(`no player occupies seat ${request.nominator}`);
  }
  const nominee = findPlayer(state, request.nominee);
  if (!nominee) {
    throw new NominationError(`no player occupies seat ${request.nominee}`);
  }
  if (!nominator.alive) {
    throw new NominationError(`seat ${nominator.seat} is dead and cannot nominate`);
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
