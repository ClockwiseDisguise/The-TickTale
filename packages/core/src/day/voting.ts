import { findPlayer } from '../domain/game-state.js';
import type { GameState } from '../domain/game-state.js';
import type { DecisionId } from '../domain/ids.js';
import { UNLIMITED_VOTES } from '../domain/player.js';
import type { Player } from '../domain/player.js';
import { appendLogEntry } from '../log/game-log.js';
import type { PlayerRef } from '../perception/player-ref.js';
import { DecisionGatewayError } from '../ports/decision-gateway.js';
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
  /** 被提名的座位。 */
  readonly nominee: number;
  /** 指针扫完一圈后定格在账的赞成票数。 */
  readonly votes: number;
  /** 本次投票的处决门槛：存活玩家人数的一半向上取整。 */
  readonly threshold: number;
  /** 是否达到门槛且严格多于今日此前的最高票（Architecture.md §5）。 */
  readonly result: 'passed' | 'rejected';
  /** 达到门槛但与此前最高票相同：平票，今日待处决项被清空。 */
  readonly tied: boolean;
}

export interface VotingDeps {
  /** 一局一个的决策等待管道；投票决策点与 `ctx.choose` 走同一条。 */
  readonly gateway: DecisionGateway;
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
 * 定格结果，撤销与重投都发生在注入之前。定格在账的赞成票逐条公开落账，
 * 并按拍板在此刻消耗死者那张一次性票（`UNLIMITED_VOTES` 哨兵不参与扣减，
 * 活人天然不消耗）。门槛的分母只数投票开始时还活着的人，死人票不改变
 * 门槛。
 *
 * 结果按今日此前的提名记录统一判定：票数达到门槛、且严格高于此前最高票
 * 才算通过；与此前最高票相同即平票，当日待处决项清空（由调用方落实）。
 * 返回值只报结论，不改 `dayState`、不裁断谁被处决 —— 记录与待处决项由
 * `nomination.ts` 在命令提交时落定。
 */
export async function runVoting(
  state: GameState,
  nomineeSeat: number,
  deps: VotingDeps,
): Promise<VoteOutcome> {
  const nominee = findPlayer(state, nomineeSeat);
  if (!nominee) {
    throw new VotingError(`no player occupies seat ${nomineeSeat}`);
  }

  const livingCount = state.players.filter((player) => player.alive).length;
  const threshold = Math.ceil(livingCount / 2);

  const ordered = clockwiseFromNext(state.players, nominee.seat);
  const voters = ordered.filter((player) => player.alive || player.votes > 0);

  const nominationSeq = state.dayState.nominations.length + 1;
  const opened: Array<{ readonly seat: number; readonly id: DecisionId; readonly settled: Promise<VoteAnswer> }> =
    [];

  try {
    for (const voter of voters) {
      const id = voteDecisionId(state, nominationSeq, voter.seat);
      const question: VoteDecisionQuestion = {
        type: 'vote',
        nominee: { seat: nominee.seat, alive: nominee.alive },
        prompt: `是否投票处决座位 ${nominee.seat}？`,
      };
      opened.push({
        seat: voter.seat,
        id,
        settled: deps.gateway.open<VoteDecisionQuestion, VoteAnswer>({
          kind: 'vote',
          ownerSeat: voter.seat,
          id,
          question,
          parse: parseVoteAnswer,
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

  let votes = 0;
  for (const entry of opened) {
    try {
      await entry.settled;
    } catch (error) {
      if (error instanceof DecisionGatewayError) {
        // 房间层在指针到达时放弃 = 定格"没投"，不落条目。
        continue;
      }
      throw error;
    }

    votes += 1;
    const voter = findPlayer(state, entry.seat);
    if (!voter) {
      throw new VotingError(`no player occupies seat ${entry.seat}`);
    }
    if (voter.votes !== UNLIMITED_VOTES) {
      // 拍板：票被计数时才消耗，撤销发生在定格之前、不烧票。
      voter.votes -= 1;
    }
    appendLogEntry(state, {
      source: { actor: 'engine' },
      visibility: { scope: 'public' },
      type: 'vote',
      data: { voter: voter.seat, nominee: nominee.seat, inFavor: true },
    });
  }

  const priorVotes = state.dayState.nominations.map((record) => record.votes);
  const bestBefore = priorVotes.length > 0 ? Math.max(...priorVotes) : Number.NEGATIVE_INFINITY;
  const reached = votes >= threshold;
  const tied = reached && votes === bestBefore;
  const result = reached && votes > bestBefore ? 'passed' : 'rejected';

  appendLogEntry(state, {
    source: { actor: 'engine' },
    visibility: { scope: 'public' },
    type: 'voteResult',
    data: { nominee: nominee.seat, votes, result, tied },
  });

  return { nominee: nominee.seat, votes, threshold, result, tied };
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
