import type { DayBus } from './day-bus.js';
import { findPlayer } from '../domain/game-state.js';
import type { GameState } from '../domain/game-state.js';
import type { DecisionId } from '../domain/ids.js';
import { UNLIMITED_VOTES, isAliveForRules } from '../domain/player.js';
import type { Player } from '../domain/player.js';
import type { PlayerRef } from '../domain/player-ref.js';
import { recordGameEvent } from '../journal/index.js';
import type { VoteBallot, VoteDraft, VoteResultEvent, VoteTally } from '../plugin/hooks.js';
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
 * 只有"投了"这一个正面动作：Architecture.md §5 拍板没有弃票这个动作、
 * 也没有弃票这个状态 —— 座位只有"投了"与"没投"两态。"没投"由房间层
 * 在指针到达时经 `DecisionGateway.abandon` 了结决策点表达，core 逐座
 * 捕获放弃即可，不需要（也不接受）一个"反对"答案。
 */
export type VoteAnswer = 'inFavor';

/** 结算时汇总进同一条公开 `vote.cast` 的单座举手记录。 */
type VoteCastRecord = { readonly voter: number; readonly inFavor: boolean; readonly deadVoteConsumed: boolean };

/**
 * 投票决策点的问题形状。通信层按 `kind: 'vote'` + `ownerSeat` 路由给
 * 对应座位；`nominee` 是这次投票要处决的人。
 */
export interface VoteDecisionQuestion {
  readonly type: 'vote';
  readonly nominee: PlayerRef;
  readonly prompt: string;
}

/** 指针计票一次走完的结论。 */
export interface VoteOutcome {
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
  /** 被插件判为无效（`passive.voteSettlement`）；为 true 时 votes 为 0、result 为 rejected。 */
  readonly invalidated: boolean;
}

/** 本次投票属于哪次提名：事件里要把发起者和被提名者一起交给插件。 */
export interface VoteRequest {
  readonly nominator: number;
  readonly nominee: number;
}

export interface VotingDeps {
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
 * 只在一次性死人票还没用掉（`Player.votes > 0`）时询问。指针从被提名者的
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
 * 公开 `vote.cast`（按指针顺序列出每座的举手与亡者票消耗），最后 emit
 * `voteResult`（含 `invalidated` 与逐票票数）。事件载荷里的提名者 /
 * 被提名者生死在分发时现取 —— 前面的钩子可能在投票或结算中带走他们。
 * 漏掉的票数不会因为改票而退回死人票 —— 定格时已经消耗。
 */
export async function runVoting(
  state: GameState,
  request: VoteRequest,
  deps: VotingDeps,
): Promise<VoteOutcome> {
  const nominee = findPlayer(state, request.nominee);
  if (!nominee) {
    throw new VotingError(`no player occupies seat ${request.nominee}`);
  }
  const nominator = findPlayer(state, request.nominator);
  if (!nominator) {
    throw new VotingError(`no player occupies seat ${request.nominator}`);
  }

  const livingCount = state.players.filter(isAliveForRules).length;
  const threshold = Math.ceil(livingCount / 2);

  const ordered = clockwiseFromNext(state.players, nominee.seat);
  const voters = ordered.filter((player) => isAliveForRules(player) || player.votes > 0);

  const nominationSeq = state.dayState.nominations.length + 1;
  const opened: Array<{ readonly seat: number; readonly id: DecisionId; readonly settled: Promise<VoteAnswer>; readonly sealed: { voter?: PlayerRef; debit: boolean } }> =
    [];

  try {
    for (const voter of voters) {
      const id = voteDecisionId(state, nominationSeq, voter.seat);
      const question: VoteDecisionQuestion = {
        type: 'vote',
        nominee: { seat: nominee.seat, alive: nominee.alive },
        prompt: `是否投票处决座位 ${nominee.seat}？`,
      };
      const sealed: { voter?: PlayerRef; debit: boolean } = { debit: false };
      opened.push({
        sealed,
        seat: voter.seat,
        id,
        settled: deps.gateway.open<VoteDecisionQuestion, VoteAnswer>({
          kind: 'vote',
          ownerSeat: voter.seat,
          id,
          question,
          parse: answer => {
            const parsed = parseVoteAnswer(answer);
            // The gateway seals synchronously. Later day interruptions must not
            // turn a living ballot into an unconsented use of a new ghost vote.
            const current = findPlayer(state, voter.seat)!;
            sealed.voter = toRef(current);
            sealed.debit = current.votes !== UNLIMITED_VOTES;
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
  const casts: VoteCastRecord[] = [];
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
      voter.votes -= 1;
    }
    const voterRef = entry.sealed.voter!;
    ballots.push({ voter: voterRef, votes: 1 });
    casts.push({ voter: voterRef.seat, inFavor: true, deadVoteConsumed: entry.sealed.debit });
  }

  } finally {
    deps.interruption?.end();
    if (cancelled()) {
      for (const entry of opened) deps.gateway.abandon(entry.id);
      await Promise.allSettled(opened.map(entry => entry.settled));
    }
  }
  if (cancelled()) return { nominee: nominee.seat, votes: 0, threshold, result: 'rejected', tied: false, invalidated: false, cancelled: true };
  const draft: VoteDraft = {
    nominator: toRef(nominator),
    nominee: toRef(nominee),
    ballots,
  };
  const invalidated = await deps.bus.settleVotes(draft);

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

  const priorVotes = state.dayState.nominations.map((record) => record.votes);
  const bestBefore = priorVotes.length > 0 ? Math.max(...priorVotes) : Number.NEGATIVE_INFINITY;
  const reached = votes >= threshold;
  const tied = !invalidated && reached && votes === bestBefore;
  const result =
    !invalidated && reached && votes > bestBefore ? 'passed' : 'rejected';

  const tally: VoteTally = {
    nominator: toRef(nominator),
    nominee: toRef(nominee),
    // 结算后复制一份：`onVoteResult` 只观察结论，不能再改已落账的票数。
    ballots: ballots.map((ballot) => ({ voter: ballot.voter, votes: ballot.votes })),
    votes,
    threshold,
    result,
    tied,
  };
  const event: VoteResultEvent = { ...tally, invalidated };

  recordGameEvent(state, { audience: { kind: 'public' }, event: { type: 'vote.cast', nominee: nominee.seat, casts } });
  await deps.bus.emit({ type: 'voteResult', ...event });

  return {
    nominee: nominee.seat,
    votes,
    threshold,
    result,
    tied,
    invalidated,
  };
}

function toRef(player: Player): PlayerRef {
  return { seat: player.seat, alive: player.alive };
}

/**
 * 指针顺序：从被提名者的下一位起，按座位号顺时针排完整一圈，被提名者最后
 * （官方规则里被提名者可以投给自己，但排在最后）。
 */
function clockwiseFromNext(players: readonly Player[], seat: number): readonly Player[] {
  const ordered = [...players].sort((a, b) => a.seat - b.seat);
  const nomineeIndex = ordered.findIndex((player) => player.seat === seat);
  if (nomineeIndex === -1) {
    throw new VotingError(`no player occupies seat ${seat}`);
  }
  const start = nomineeIndex + 1;
  return [...ordered.slice(start), ...ordered.slice(0, start)];
}

/**
 * 局内稳定的决策 id：重启重放走到同一次投票，开出的 id 与持久化的待决策
 * 能重新对上（Architecture.md §9 / §15 约束 8）。不用网关的自增计数 ——
 * 那个计数在重放里可能因更早的决策点数量不同而错位。
 */
function voteDecisionId(state: GameState, nominationSeq: number, seat: number): DecisionId {
  return `${state.gameId}:day${state.dayNumber}:n${nominationSeq}:vote:${seat}` as DecisionId;
}

function parseVoteAnswer(answer: unknown): VoteAnswer {
  if (answer === 'inFavor') {
    return 'inFavor';
  }
  throw new VotingError(
    'vote answer must be "inFavor"; abstaining is expressed by abandoning the decision',
  );
}
