import { findPlayer } from '../domain/game-state.js';
import type { GameState, NominationRecord } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import { isAliveForRules } from '../domain/player.js';
import type { PlayerRef } from '../domain/player-ref.js';
import type { DecisionGateway } from '../ports/decision-gateway.js';
import { STORYTELLER_SEAT } from '../plugin/granted-ability.js';
import { recordGameEvent } from '../journal/index.js';
import type { DayBus } from './day-bus.js';
import { type VotingDeps, notifyVoteListeners, runVoting } from './voting.js';
import { DEFAULT_DAY_POLICY, type ResolvedDayPolicy } from './policy.js';
import { isPubliclyAlive } from './abilities.js';
import { isTraveler } from '../table/participants.js';

/** 提名不合法：死者发起、今日已发起 / 已被提名 / 已处决、座位不存在。 */
export class NominationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NominationError';
  }
}

export interface NominationRequest {
  /** 发起提名的座位，默认须存活。 */
  readonly nominator: number;
  /** 玩家座位，或由公开剧本开放的 STORYTELLER_SEAT。 */
  readonly nominee: number;
}

export interface NominationDeps {
  /** An ability awarded this one extra nomination after a completed execution. */
  readonly additional?: boolean;
  readonly policies?: VotingDeps['policies'];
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
  /** An ability requested execution after this completed tally. */
  readonly executionSeat?: number;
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
  const prior = state.dayState.acceptedNomination;
  if (prior?.completion && matchesRequest(prior, request)) return voteAcceptedNomination(state, prior.token, deps);
  const stopped = await acceptNomination(state, request, deps);
  if (stopped) return stopped;
  return voteAcceptedNomination(state, state.dayState.acceptedNomination!.token, deps);
}

const dispatching = new WeakSet<GameState>();

function matchesRequest(a: NominationRequest, b: NominationRequest): boolean {
  return a.nominator === b.nominator && a.nominee === b.nominee;
}

const nextToken = (state: GameState) => state.gameId + ':day' + state.dayNumber + ':nomination' + (state.dayState.nominations.length + 1);

/** 能力强制连续提名时，刚死亡的玩家仍可被指定为这轮投票的发起者。 */
export function acceptStorytellerBallot(state: GameState, nominator: number, allowed: boolean) {
  if (!allowed || !findPlayer(state, nominator) || state.dayState.executedToday || state.status !== 'running'
    || state.dayState.nominations.some(n => n.nominee === STORYTELLER_SEAT)) {
    throw new NominationError('cannot open a chained storyteller ballot');
  }
  const nomination = { nominator, nominee: STORYTELLER_SEAT };
  state.dayState.acceptedNomination = { ...nomination, token: nextToken(state) };
  recordGameEvent(state, { audience: { kind: 'public' }, event: { type: 'nomination.made', ...nomination } });
}

/** Acceptance is committed once, before any ability observes the public fact. */
export async function acceptNomination(state: GameState, request: NominationRequest, deps: NominationDeps): Promise<InterruptedNomination | null> {
  if (dispatching.has(state)) throw new NominationError('a nomination operation is already running');
  const scope = deps.policies ? 'public' : 'actual';
  const storytellerOnly = deps.policies?.storytellerNominations?.() ?? false;
  if (!deps.additional) assertCanNominate(state, request, request.nominator ? deps.policies?.public(request.nominator) : undefined,
    scope, !!deps.policies?.storytellerExecution, storytellerOnly);
  else if (!state.dayState.executedToday || state.dayState.acceptedNomination || storytellerOnly
    || !findPlayer(state, request.nominator) || !findPlayer(state, request.nominee)
    || isTraveler(findPlayer(state, request.nominee)!.role)) throw new NominationError('invalid additional nomination');
  let accepted = state.dayState.acceptedNomination;
  if (!accepted) {
    const nominator = request.nominator === STORYTELLER_SEAT
      ? { seat: STORYTELLER_SEAT, alive: true } : playerRef(findPlayer(state, request.nominator)!);
    const nominee = request.nominee === STORYTELLER_SEAT
      ? { seat: STORYTELLER_SEAT, alive: true } : playerRef(findPlayer(state, request.nominee)!);
    const usage = nominationUsage(state, nominator.seat);
    const actual = deps.policies?.actual(nominator.seat) ?? DEFAULT_DAY_POLICY;
    const ineligible = !deps.additional && !storytellerOnly && nominationLimit(usage, actual, nominator.alive, nominator.seat, nominee.seat) !== undefined;
    accepted = {
      ...request, token: nextToken(state), ...(ineligible ? {ineligible: true} : {}),
      acceptance: {event: {nominator, nominee}, delivery: {delivered: []}},
    };
    (state.nominationUsage ??= {})[nominator.seat] = {day: state.dayNumber, today: usage.today + 1, total: usage.total + 1};
    state.dayState.acceptedNomination = accepted;
    if (deps.additional) {
      state.dayState.executedToday = false;
      (state.ruleState ??= {}).additionalNomination = accepted.token;
    }
  }
  const progress = accepted.acceptance!;
  dispatching.add(state);
  try {
    const response = await deps.bus.emit({
      type: 'nomination', ...progress.event, ...(accepted.ineligible ? {publicAttemptOnly: true} : {}),
    }, undefined, progress.delivery);
    delete accepted.acceptance;
    if (response.storytellerVoteBy !== undefined) {
      acceptStorytellerBallot(state, response.storytellerVoteBy, !!deps.policies?.storytellerExecution);
      return null;
    }
    if (!response.immediateExecution) return null;
    delete state.dayState.acceptedNomination;
    return { ...request, votes: 0, result: 'rejected', tied: false, threshold: 0, invalidated: false,
      interrupted: true, executionSeat: response.immediateExecution.seat };
  } finally {
    dispatching.delete(state);
  }
}

export function prepareVoteVisibility(state: GameState, token: string, policies?: VotingDeps['policies']) {
  const accepted = state.dayState.acceptedNomination;
  if (!accepted || accepted.token !== token || accepted.acceptance) throw new NominationError('no ready nomination for this ballot');
  const visibility = accepted.voteVisibility ??= policies?.voteVisibility?.() ?? 'public';
  if (visibility === 'blind') state.dayState.tallyConcealed = true;
  return visibility;
}

export async function voteAcceptedNomination(state: GameState, token: string, deps: NominationDeps): Promise<NominationOutcome> {
  const accepted = state.dayState.acceptedNomination;
  if (!accepted || accepted.token !== token) throw new NominationError('no matching accepted nomination');
  if (accepted.acceptance) throw new NominationError('nomination acceptance has not finished');
  if (dispatching.has(state)) throw new NominationError('voting has already started for this nomination');
  dispatching.add(state);
  try {
    if (accepted.completion) {
      const event = accepted.completion.event;
      let executionSeat = accepted.completion.execution?.seat;
      if (executionSeat === undefined) {
        const response = await notifyVoteListeners(deps.bus, event, accepted.completion, accepted.ineligible);
        executionSeat = response.immediateExecution?.seat;
        if (executionSeat !== undefined) accepted.completion.execution = pendingExecution(executionSeat);
        else delete state.dayState.acceptedNomination;
      }
      return {nominator: accepted.nominator, nominee: accepted.nominee, votes: event.votes, result: event.result,
        ...(event.tallyConcealed ? {visibility: event.visibility, tallyConcealed: true} : {}),
        threshold: event.threshold, tied: event.tied, invalidated: event.invalidated, interrupted: false,
        ...(executionSeat === undefined ? {} : {executionSeat})};
    }
    const visibility = prepareVoteVisibility(state, token, deps.policies);
    const ballot = { ...accepted, votingStarted: true };
    state.dayState.acceptedNomination = ballot;
    const outcome = await runVoting(state, accepted, {
      bus: deps.bus, gateway: deps.gateway, interruption: deps.interruption, policies: deps.policies,
      visibility, ineligibleNomination: accepted.ineligible,
      additional: state.ruleState?.additionalNomination === token,
      completeTally: (event) => {
        state.dayState.nominations.push({nominator: accepted.nominator, nominee: accepted.nominee, votes: event.votes, result: event.result,
          ...(event.tallyConcealed ? {visibility, tallyConcealed: true} : {})});
        if (accepted.ineligible) (state.dayState.ineligibleNominees ??= []).push(accepted.nominee);
        if (event.result === 'passed') state.dayState.pendingExecution = accepted.nominee;
        else if (event.tied) state.dayState.pendingExecution = null;
        const completion = {event, resultDelivery: {delivered: []}, postDelivery: {delivered: []}};
        ballot.completion = completion;
        return notifyVoteListeners(deps.bus, event, completion, accepted.ineligible);
      },
    }).catch(error => {
      if (!ballot.completion && state.dayState.acceptedNomination === ballot) state.dayState.acceptedNomination = accepted;
      throw error;
    });
    if (outcome.executionSeat !== undefined && ballot.completion) {
      ballot.completion.execution = pendingExecution(outcome.executionSeat);
    } else delete state.dayState.acceptedNomination;
    return { ...outcome, nominator: accepted.nominator, interrupted: false };
  } finally {
    dispatching.delete(state);
  }
}

function pendingExecution(seat: number): import('./execution.js').PendingExecution {
  return {seat, before: {delivered: []}, after: {delivered: []}};
}

/** 校验资格。玩家入口使用 GameEngine.assertCanAttemptNomination，以可见事实取得策略。 */
export function assertCanNominate(state: GameState, request: NominationRequest, policy: ResolvedDayPolicy = DEFAULT_DAY_POLICY,
  scope: 'actual' | 'public' = 'actual', allowStoryteller = false, storytellerOnly = false): void {
  if (state.status !== 'running' || state.phase !== 'day' || state.dayState.dayEnded) throw new NominationError('nominations are closed');
  if (state.dayState.executedToday) throw new NominationError('an execution has already happened today; nominations are closed');
  const accepted = state.dayState.acceptedNomination;
  if (accepted) {
    if (accepted.acceptance && matchesRequest(accepted, request)) return;
    throw new NominationError('a nomination is already accepted');
  }
  const nominator = findPlayer(state, request.nominator);
  if (storytellerOnly && request.nominator !== STORYTELLER_SEAT) throw new NominationError('当前仅说书人可以发起提名');
  if (!nominator && !(storytellerOnly && request.nominator === STORYTELLER_SEAT)) throw new NominationError(`no player occupies seat ${request.nominator}`);
  if (request.nominee === STORYTELLER_SEAT) {
    if (!allowStoryteller || storytellerOnly) throw new NominationError('this script does not allow nominating the storyteller');
  } else if (!findPlayer(state, request.nominee)) throw new NominationError(`no player occupies seat ${request.nominee}`);
  else if (isTraveler(findPlayer(state, request.nominee)!.role)) throw new NominationError('旅行者只能被流放');
  if (nominator) {
    const alive = scope === 'public' ? isPubliclyAlive(state, nominator.seat) : isAliveForRules(nominator);
    const error = nominationLimit(nominationUsage(state, nominator.seat), policy, alive, nominator.seat, request.nominee);
    if (error) throw new NominationError(error);
  }
  if (state.dayState.nominations.some(record => record.nominee === request.nominee)) {
    const name = request.nominee === STORYTELLER_SEAT ? 'the storyteller' : `seat ${request.nominee}`;
    throw new NominationError(`${name} has already been nominated today`);
  }
}

function nominationLimit(usage: {today: number; total: number}, policy: ResolvedDayPolicy, alive: boolean, seat: number, nominee: number): string | undefined {
  if (!alive && (!policy.allowWhileDead || nominee === STORYTELLER_SEAT)) return `seat ${seat} is dead and cannot nominate`;
  if (usage.today >= policy.maxNominationsPerDay) return `seat ${seat} has already nominated today`;
  if (policy.maxNominationsPerGame !== undefined && usage.total >= policy.maxNominationsPerGame) {
    return `seat ${seat} has reached its nomination limit for this game`;
  }
}

function nominationUsage(state: GameState, seat: number) {
  const saved = state.nominationUsage?.[seat];
  if (saved) return { day: state.dayNumber, today: saved.day === state.dayNumber ? saved.today : 0, total: saved.total };
  const since = state.seatEntrySeq?.[seat] ?? 0;
  const prior = state.journal.entries.filter(e => e.seq >= since && e.event.type === 'nomination.made' && e.event.nominator === seat);
  const historyToday = prior.filter(e => e.day === state.dayNumber).length;
  const recordsToday = since ? 0 : state.dayState.nominations.filter(n => n.nominator === seat).length + Number(state.dayState.acceptedNomination?.nominator === seat);
  const today = Math.max(historyToday, recordsToday);
  return { day: state.dayNumber, today, total: prior.length - historyToday + today };
}

function playerRef(player: Player): PlayerRef {
  return { seat: player.seat, alive: isAliveForRules(player) };
}
