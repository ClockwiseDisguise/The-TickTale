import { afterSeat } from '../table/participants.js';
import { visibleVoteBalances } from '../view/public-vote-balance.js';
export { publicVoteBalance } from '../view/public-vote-balance.js';
import type { DayBus, DayEmitResult } from './day-bus.js';
import { DEFAULT_DAY_POLICY, type DayPolicies } from './policy.js';
import { findPlayer } from '../domain/game-state.js';
import type { GameState } from '../domain/game-state.js';
import type { DecisionId } from '../domain/ids.js';
import { UNLIMITED_VOTES, isAliveForRules } from '../domain/player.js';
import type { Player } from '../domain/player.js';
import type { PlayerRef } from '../domain/player-ref.js';
import { STORYTELLER_SEAT } from '../plugin/granted-ability.js';
import { recordGameEvent } from '../journal/index.js';
import type { JournalInput } from '../journal/index.js';
import type { PostVoteEvent, VoteBallot, VoteDraft, VoteResultEvent, VoteTally } from '../plugin/hooks.js';
import { DecisionAbandonedError } from '../ports/decision-gateway.js';
import type { DecisionGateway } from '../ports/decision-gateway.js';

/** 投票流程自身的错误：被提名人不存在，或座位表对不上。 */
export class VotingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VotingError';
  }
}

/**
 * 玩家对投票决策点的回答。
 *
 * 旧答案 inFavor 表示举手一票；整数答案给出举手票数。零票与在指针定格时
 * 放弃决策都表示没举手。每座的原始票数与结算权重独立保存。
 */
export type VoteAnswer = 'inFavor' | { readonly votes: number; readonly useDeadVote?: boolean };

/** 结算时汇总进同一条公开 `vote.cast` 的单座举手记录。 */
type VoteCastRecord = { readonly voter: number; readonly inFavor: boolean; readonly deadVoteConsumed: boolean; readonly votes?: number };

/**
 * 投票决策点的问题形状。通信层按 `kind: 'vote'` + `ownerSeat` 路由给
 * 对应座位；`nominee` 是这次投票要处决的人。
 */
export interface VoteDecisionQuestion {
  /** 缺省为 1。向玩家展示的上限只使用该座位可见的事实。 */
  readonly maxVotes?: number;
  readonly type: 'vote';
  readonly nominee: PlayerRef;
  readonly prompt: string;
}

/** 指针计票一次走完的结论。 */
export interface VoteOutcome {
  readonly visibility?: import('./policy.js').VoteVisibility;
  readonly tallyConcealed?: true;
  readonly executionSeat?: number;
  /** The owning day operation ended this ballot before tallying. */
  readonly cancelled?: true;
  /** 被提名的座位。 */
  readonly nominee: number;
  /** 结算后的最终票数：各票 `votes` 之和；整项提名被判无效时为 0。 */
  readonly votes: number;
  /** 本次投票的处决门槛：存活玩家人数的一半向上取整。 */
  readonly threshold: number;
  /** 是否达到门槛且严格多于今日此前的最高票（Architecture.md §5）。 */
  readonly result: 'passed' | 'rejected';
  /** 达到门槛但与此前最高票相同：平票，今日待处决项被清空。 */
  readonly tied: boolean;
  /** 任一计票规则判定整轮无效时，votes 为 0、result 为 rejected。 */
  readonly invalidated: boolean;
}

/** 本次投票属于哪次提名：事件里要把发起者和被提名者一起交给插件。 */
export interface VoteRequest {
  readonly nominator: number;
  readonly nominee: number;
}

export interface VotingDeps {
  readonly additional?: boolean;
  readonly visibility?: import('./policy.js').VoteVisibility;
  readonly policies?: DayPolicies;
  readonly ineligibleNomination?: boolean;
  /** The nomination owner checkpoints the tally and dispatches its two listener windows. */
  readonly completeTally?: (event: PostVoteEvent) => Promise<DayEmitResult>;
  readonly interruption?: { begin(): void; end(): void; wait<T>(ballot: Promise<T>): Promise<T> };
  /** 一局一个的决策等待管道；投票决策点与 `ctx.choose` 走同一条。 */
  readonly gateway: DecisionGateway;
  /** 计票结算与结论的分发出口。 */
  readonly bus: DayBus;
}

/**
 * 指针计票（Architecture.md §5「投票流程」，DemandDesign/05 §5.5）。
 *
 * 投票开始时一次性为所有有资格的座位开立决策点：存活玩家一律询问，死者
 * 保留相同的公开尝试顺序，私下已耗尽的票在实际结算时权重为零。指针从被提名者的
 * 下一位（座位序顺时针）起、扫完整一圈、不早停，被提名者最后投票，逐座等
 * 房间层把该座位的答案定格（注入 `'inFavor'`，或放弃 / 超时 = 没投）。
 *
 * core 不见时钟、也不见投了又撤的翻转过程：房间层只在指针到达时注入
 * 定格结果，撤销与重投都发生在注入之前。每座定格结果先收集在本地，结算
 * 时汇总为一条公开 `vote.cast`；赞成票并按拍板在此刻消耗死者那张一次性票
 * （`UNLIMITED_VOTES` 哨兵不参与扣减，活人天然不消耗）。门槛的分母只数
 * 投票开始时还活着的人，死人票不改变门槛。
 *
 * 结果按今日此前的提名记录统一判定：票数达到门槛、且严格高于此前最高票
 * 才算通过；与此前最高票相同即平票，当日待处决项清空（由调用方落实）。
 * 返回值只报结论，不改 `dayState`、不裁断谁被处决 —— 记录与待处决项由
 * `nomination.ts` 在命令提交时落定。
 *
 * 扫完一圈后把逐票 `ballots` 交给 `settleVotes`，插件可直接改写每张票的
 * `votes`（默认 1）并决定整项提名是否无效。引擎按改后的票数重新求和
 * （每张票与总和都必须是安全整数），再算门槛、平票与结论，随后落一条汇总
 * 原始 `vote.cast`（保密轮次仅说书人可见），最后 emit
 * `voteResult`（含 `invalidated` 与逐票票数）。事件载荷里的提名者 /
 * 被提名者生死在分发时现取 —— 前面的钩子可能在投票或结算中带走他们。
 * 漏掉的票数不会因为改票而退回死人票 —— 定格时已经消耗。
 */
export async function runVoting(
  state: GameState,
  request: VoteRequest,
  deps: VotingDeps,
): Promise<VoteOutcome> {
  const spent = new Map<Player, number>();
  const previousPublicBalances = {...state.dayState.publicVoteBalances};
  try {
    return await collectAndSettleVotes(state, request, deps, spent);
  } catch (error) {
    for (const [player, before] of spent) {
      // A later revival or new death may already have replaced this balance.
      if (player.votes === before - 1) player.votes = before;
      if (state.dayState.publicVoteBalances && previousPublicBalances[player.seat] === undefined) {
        delete state.dayState.publicVoteBalances[player.seat];
      }
    }
    throw error;
  }
}

async function collectAndSettleVotes(
  state: GameState, request: VoteRequest, deps: VotingDeps, spent: Map<Player, number>,
): Promise<VoteOutcome> {
  const nominee = findPlayer(state, request.nominee);
  if (!nominee && !(request.nominee === STORYTELLER_SEAT && deps.policies?.storytellerExecution)) {
    throw new VotingError(`no player occupies seat ${request.nominee}`);
  }
  const target = (): PlayerRef => nominee ? toRef(nominee) : { seat: STORYTELLER_SEAT, alive: true };
  const author = findPlayer(state, request.nominator);
  if (!author && !(request.nominator === STORYTELLER_SEAT && deps.policies?.storytellerNominations?.())) {
    throw new VotingError(`no player occupies seat ${request.nominator}`);
  }
  const nominator = () => author ? toRef(author) : { seat: STORYTELLER_SEAT, alive: true };

  const visibility = deps.visibility ?? deps.policies?.voteVisibility?.() ?? 'public';
  if (visibility === 'blind') state.dayState.tallyConcealed = true;
  const tallyConcealed = state.dayState.tallyConcealed;
  const privacy = tallyConcealed ? {visibility, tallyConcealed} : {};
  const livingCount = state.players.filter(isAliveForRules).length;
  const threshold = deps.policies?.voteThreshold?.() ?? Math.ceil(livingCount / 2);

  const publicBalances = visibleVoteBalances(state);
  if (request.nominee !== STORYTELLER_SEAT && !findPlayer(state, request.nominee))
    throw new VotingError(`no player occupies seat ${request.nominee}`);
  const ordered = afterSeat(state, request.nominee);

  const nominationSeq = state.dayState.nominations.length + 1;
  type Sealed = { voter?: PlayerRef; debit: boolean; weight: number; raw: number };
  const opened: Array<{ readonly seat: number; readonly id: DecisionId; readonly settled: Promise<number>; readonly sealed: Sealed }> =
    [];

  try {
    for (const voter of ordered) {
      const shown = deps.policies?.public(voter.seat) ?? DEFAULT_DAY_POLICY;
      // An exhausted public token may coexist with a privately renewed actual token.
      // Keep the same attempt slot in both cases and apply the actual weight on sealing.
      if (!shown.maxVotesPerNomination) continue;
      const id = voteDecisionId(state, nominationSeq, voter.seat);
      const question: VoteDecisionQuestion = {
        type: 'vote',
        ...(shown.maxVotesPerNomination === 1 ? {} : {maxVotes: shown.maxVotesPerNomination}),
        nominee: target(),
        prompt: nominee ? `是否投票处决座位 ${nominee.seat}？` : '是否投票处决说书人？',
      };
      const sealed: Sealed = { debit: false, weight: 0, raw: 0 };
      opened.push({
        sealed,
        seat: voter.seat,
        id,
        settled: deps.gateway.open<VoteDecisionQuestion, number>({
          kind: 'vote',
          ownerSeat: voter.seat,
          id,
          question,
          parse: answer => {
            const {votes: parsed, useDeadVote} = parseVoteAnswer(answer, shown.maxVotesPerNomination);
            // The gateway seals synchronously. Later day interruptions must not
            // turn a living ballot into an unconsented use of a new ghost vote.
            const current = findPlayer(state, voter.seat)!;
            const actual = deps.policies?.actual(voter.seat) ?? DEFAULT_DAY_POLICY;
            sealed.voter = toRef(current);
            sealed.raw = parsed;
            const needsToken = current.votes !== UNLIMITED_VOTES && actual.consumeDeadVote;
            const refusedGhostVote = !isAliveForRules(current) && (!shown.consumeDeadVote || useDeadVote === false);
            sealed.weight = needsToken && (current.votes <= 0 || refusedGhostVote)
              ? 0 : Math.min(parsed, actual.maxVotesPerNomination);
            sealed.debit = needsToken && sealed.weight > 0;
            return parsed;
          },
        }),
      });
    }
  } catch (error) {
    // 开点中途失败（网关已封、决策 id 撞车）：已经挂起的决策点不能留在
    // 管道里没人等 —— 先挂上 catch 免得放弃时留下未处理的拒绝，再逐个放弃。
    for (const entry of opened) {
      void entry.settled.catch(() => {});
      deps.gateway.abandon(entry.id);
    }
    throw error;
  }

  for (const entry of opened) void entry.settled.catch(() => undefined);
  const ballots: VoteBallot[] = [];
  const rawBallots: VoteBallot[] = [];
  const casts: VoteCastRecord[] = [];
  const deadVotes: NonNullable<GameState['interruptedDeadVotes']> = [];
  const cancelled = () => state.status === 'ended' || state.dayState.executedToday || state.dayState.dayEnded;
  deps.interruption?.begin();
  try {
  for (const entry of opened) {
    try {
      await (deps.interruption?.wait(entry.settled) ?? entry.settled);
      if (cancelled()) break;
    } catch (error) {
      if (cancelled()) break;
      if (error instanceof DecisionAbandonedError) {
        rawBallots.push({ voter: toRef(findPlayer(state, entry.seat)!), votes: 0 });
        casts.push({ voter: entry.seat, inFavor: false, deadVoteConsumed: false });
        continue;
      }
      for (const pending of opened) { void pending.settled.catch(() => {}); deps.gateway.abandon(pending.id); }
      await Promise.allSettled(opened.map(pending => pending.settled));
      throw error;
    }

    const voter = findPlayer(state, entry.seat);
    if (!voter) {
      throw new VotingError(`no player occupies seat ${entry.seat}`);
    }
    if (entry.sealed.debit) {
      // 拍板：票被计数时才消耗，撤销发生在定格之前、不烧票。
      spent.set(voter, voter.votes);
      deadVotes.push({seat: voter.seat, day: state.dayNumber, afterSeq: state.journal.entries.at(-1)?.seq ?? 0, concealed: !!tallyConcealed});
      if (tallyConcealed) (state.dayState.publicVoteBalances ??= {})[voter.seat] ??= voter.votes;
      voter.votes -= 1;
    }
    const voterRef = entry.sealed.voter!;
    rawBallots.push({ voter: voterRef, votes: entry.sealed.raw });
    if (entry.sealed.weight > 0) ballots.push({ voter: voterRef, votes: entry.sealed.weight });
    casts.push({
      voter: voterRef.seat, inFavor: entry.sealed.raw > 0, deadVoteConsumed: entry.sealed.debit,
      ...(entry.sealed.raw > 1 ? { votes: entry.sealed.raw } : {}),
    });
  }

  } finally {
    deps.interruption?.end();
    if (cancelled()) {
      for (const entry of opened) deps.gateway.abandon(entry.id);
      await Promise.allSettled(opened.map(entry => entry.settled));
    }
  }
  if (cancelled()) {
    if (deadVotes.length) (state.interruptedDeadVotes ??= []).push(...deadVotes);
    return { ...privacy, nominee: request.nominee, votes: 0, threshold, result: 'rejected', tied: false, invalidated: false, cancelled: true };
  }
  const rawHands = Object.freeze(rawBallots.map(({voter, votes}) => Object.freeze({voter: Object.freeze({...voter}), votes})));
  const draft: VoteDraft = {
    visibility, rawBallots: rawHands,
    nominator: nominator(),
    nominee: target(),
    ballots,
  };
  const audit: JournalInput[] = [];
  const invalidated = await deps.bus.settleVotes(draft, audit);

  for (const ballot of ballots) {
    if (!Number.isSafeInteger(ballot.votes)) {
      throw new VotingError(
        `settled vote count for seat ${ballot.voter.seat} must be a safe integer`,
      );
    }
  }
  const settledVotes = ballots.reduce((sum, ballot) => sum + ballot.votes, 0);
  if (!Number.isSafeInteger(settledVotes)) {
    throw new VotingError('settled vote total must be a safe integer');
  }
  const votes = invalidated ? 0 : settledVotes;

  const priorVotes = state.dayState.nominations
    .filter(record => !state.dayState.ineligibleNominees?.includes(record.nominee))
    .map(record => record.votes);
  const bestBefore = priorVotes.length > 0 && !deps.additional ? Math.max(...priorVotes) : Number.NEGATIVE_INFINITY;
  const reached = votes >= threshold && !deps.ineligibleNomination;
  const forced = !!draft.immediateExecution && !deps.ineligibleNomination;
  const tied = !forced && !invalidated && reached && votes === bestBefore;
  const result = forced || (!invalidated && reached && votes > bestBefore) ? 'passed' : 'rejected';

  const tally: VoteTally = {
    nominator: nominator(),
    nominee: target(),
    // 结算后复制一份：`onVoteResult` 只观察结论，不能再改已落账的票数。
    ballots: ballots.map((ballot) => ({ voter: ballot.voter, votes: ballot.votes })),
    votes,
    threshold,
    result,
    tied,
  };
  const event: VoteResultEvent = { ...tally, ...privacy, invalidated };

  for (const entry of audit) recordGameEvent(state, entry);
  const privateDebits = !tallyConcealed && casts.some(cast => cast.inFavor && publicBalances.get(cast.voter) === 0);
  const castEntry = recordGameEvent(state, { audience: {kind: tallyConcealed || privateDebits ? 'truth' : 'public'}, event: {
    type: 'vote.cast', nominee: request.nominee, casts, ...privacy, ...(privateDebits ? {privateDebits: true} : {}),
  }});
  if (deadVotes.length) {
    (state.completedDeadVotePositions ??= {})[castEntry.seq] = Object.fromEntries(deadVotes.map(debit => [debit.seat, debit.afterSeq]));
  }
  if (privateDebits || tallyConcealed && visibility === 'public') {
    recordGameEvent(state, {audience: {kind: 'public'}, event: {
      type: 'vote.handsShown', nominee: request.nominee,
      casts: casts.map(({voter, inFavor, votes}) => ({voter, inFavor, ...(votes === undefined ? {} : {votes})})),
    }});
  }
  spent.clear();
  // Retain an approved extra execution in the ordinary completion receipt.
  // A failed listener can then resume without replaying the ballot.
  const immediateExecution = draft.immediateExecution ?? (deps.additional && result === 'passed' ? tally.nominee : undefined);
  const postEvent = { ...event, rawBallots: rawHands, ...(immediateExecution ? { immediateExecution } : {}) };
  const post = deps.completeTally
    ? await deps.completeTally(postEvent)
    : await notifyVoteListeners(deps.bus, postEvent, undefined, deps.ineligibleNomination);

  return {
    ...privacy,
    nominee: request.nominee,
    votes,
    threshold,
    result,
    tied,
    invalidated,
    ...(post.immediateExecution ? {executionSeat: post.immediateExecution.seat} : {}),
  };
}

export async function notifyVoteListeners(bus: DayBus, event: PostVoteEvent, receipts?: {
  resultDelivery: import('../domain/game-state.js').DayDelivery; postDelivery: import('../domain/game-state.js').DayDelivery;
}, ineligibleNomination = false): Promise<DayEmitResult> {
  const {rawBallots, immediateExecution, ...tally} = event;
  await bus.emit({type: 'voteResult', ...tally}, undefined, receipts?.resultDelivery);
  if (ineligibleNomination) return {immediateExecution: null};
  const response = await bus.emit({type: 'postVote', ...tally, rawBallots}, undefined, receipts?.postDelivery);
  return immediateExecution ? { immediateExecution } : response;
}

function toRef(player: Player): PlayerRef {
  return { seat: player.seat, alive: isAliveForRules(player) };
}

/**
 * 局内稳定的决策 id：重启重放走到同一次投票，开出的 id 与持久化的待决策
 * 能重新对上（Architecture.md §9 / §15 约束 8）。不用网关的自增计数 ——
 * 那个计数在重放里可能因更早的决策点数量不同而错位。
 */
function voteDecisionId(state: GameState, nominationSeq: number, seat: number): DecisionId {
  return `${state.gameId}:day${state.dayNumber}:n${nominationSeq}:vote:${seat}` as DecisionId;
}

function parseVoteAnswer(answer: unknown, max: number): Exclude<VoteAnswer, string> {
  if (answer === 'inFavor') return {votes: 1};
  if (answer && typeof answer === 'object' && 'votes' in answer && Object.keys(answer).every(key => key === 'votes' || key === 'useDeadVote')) {
    const votes = answer.votes;
    const useDeadVote = 'useDeadVote' in answer ? answer.useDeadVote : undefined;
    if (typeof votes === 'number' && Number.isSafeInteger(votes) && votes >= 0 && votes <= max
      && (useDeadVote === undefined || typeof useDeadVote === 'boolean')) return {votes, useDeadVote};
  }
  throw new VotingError(`vote answer must be "inFavor" or a vote count between 0 and ${max}`);
}
