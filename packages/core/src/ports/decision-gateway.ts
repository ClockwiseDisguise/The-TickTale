import type { DecisionId } from '../domain/ids.js';

/** 对不存在/已了结的决策注入答案、答案没过门槛、撞 id、封网关后开点时抛出。 */
export class DecisionGatewayError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'DecisionGatewayError';
  }
}

/**
 * 开立决策点的请求。说书人决策（`ctx.storyteller.decide`）、玩家选择
 * （`ctx.choose`）、投票决策点全走这一个形状 —— "与夜晚 `ctx.choose`
 * 同一条等待管道"（Architecture.md §5 投票拍板、§9）。
 */
export interface DecisionRequest<TQuestion = unknown, TAnswer = unknown> {
  /**
   * 决策族标签，通信层照它路由决策界面；core 不枚举取值。
   * 首个取值是 `'storyteller'`，投票决策点随后落地。
   */
  readonly kind: string;
  /** Trusted runtime grant; excluded from PendingDecision and wire projections. */
  readonly grimoireCapability?: import('../plugin/grimoire.js').GrimoireCapability;
  /** 决策内容，形状由决策族约定；网关不解释，原样透传给 PendingDecision。 */
  readonly question: TQuestion;
  /**
   * 玩家决策点归属的座位（§15 约束 9：决策以座位号为键）。缺省即说书人
   * 决策。网关不拿它做任何事 —— 路由与鉴权是通信层的事，core 只负责透传。
   */
  readonly ownerSeat?: number;
  readonly group?: import('../action/group-choice.js').GroupChoiceMetadata;
  /**
   * 自带决策 id。人类说书人的决策可能跨越进程重启（§15 约束 8）：重启后
   * 重放再次开立同一决策点，持久化的待决策要靠稳定 id 重新对上。缺省由
   * 网关按开立顺序发 `dec<n>`（同一网关内确定，每个实例从 1 数起）。
   */
  readonly id?: DecisionId;
  /**
   * 答案门槛：注入的答案先过这道门，抛错即打回（决策点保持挂起，可以重新
   * 注入），返回值才 resolve 给挂起方 —— 引擎拿到的是收窄/规范化后的答案，
   * 不是原始载荷。必须是同步函数；自由格式问题可直接挂 `question.schema.parse`。
   */
  readonly parse: (answer: unknown) => TAnswer;
}

/**
 * 一条挂起中的决策：通信层照它渲染与路由决策界面，房间层照它持久化
 * （§15 约束 8）。`question` 可能携带只有说书人该看的内容（比如登记裁定
 * 会暴露真角色），离开服务端前必须由通信层按查看者裁剪 —— core 不做投影
 * 过滤，与"只有投影可以离开服务端"同一纪律。
 */
export interface PendingDecision {
  readonly id: DecisionId;
  readonly kind: string;
  readonly ownerSeat?: number;
  readonly question: unknown;
  readonly group?: import('../action/group-choice.js').GroupChoiceMetadata;
  readonly draft?: unknown;
}

export interface DecisionGatewayDeps {
  /** Persist a validated, revisable group draft without settling its decision. */
  readonly onUpdated?: (decision: PendingDecision) => void;
  /**
   * 决策点挂起时同步回调 —— 这就是"挂起时刻"：房间层在这里持久化待决策
   * （§15 约束 8）。此时决策已可经 `pending()` 看到；回调抛错原样从
   * `open()` 抛出，决策点不挂起。
   */
  readonly onOpened?: (decision: PendingDecision) => void;
  /**
   * 决策点了结（注入/放弃/封网关）时回调：房间层在这里清掉持久化记录。
   * 只在真实了结时触发；放弃不存在的决策不会来这儿。
   */
  readonly onSettled?: (id: DecisionId) => void;
}

/**
 * 决策等待管道（Architecture.md §9「决策等待与恢复」）：一局一个，引擎
 * 在 `dispatch()` 内经它挂起，通信层按 `decisionId` 旁路注入答案把它唤醒。
 * 旁路不经命令队列、不碰游戏状态 —— 状态由被唤醒的命令继续跑完后自己提交；
 * 等待期间该房间拒绝其他写命令，那是房间队列的职责，网关管不着也不管。
 */
/** Explicit abstention/cancellation by the host, distinct from transport shutdown. */
export class DecisionAbandonedError extends DecisionGatewayError {}

export interface DecisionGateway {
  /** 封网关后不再接受新决策点；对已挂起者的拒绝在 `close()` 时一次性发出。 */
  readonly closed: boolean;
  /**
   * 开立决策点并挂起：登记 → `onOpened` → 返回 Promise，直到注入合格答案
   * 才 resolve。id 撞上仍在挂起的决策、或网关已封，同步抛
   * `DecisionGatewayError` —— 都是调用侧的编程错误，在挂起前就暴露。
   */
  open<TQuestion, TAnswer>(
    request: DecisionRequest<TQuestion, TAnswer>,
  ): Promise<TAnswer>;
  /**
   * 旁路注入：按 `decisionId` 找到挂起中的决策，答案过 `parse` 后 resolve
   * 它，唤醒挂起的 `dispatch()`。查无此决策、答案没过 `parse` 都抛
   * `DecisionGatewayError`；后者决策点保持挂起，可重新注入。
   */
  answer(id: DecisionId, answer: unknown): void;
  /**
   * 放弃一条未决决策：挂起方以"已放弃"拒绝。说书人路径任其上抛 = 命令
   * 失败、不提交事件；投票路径逐座捕获 = 定格"没投"、无需注入（§5 投票
   * 拍板）。对不存在的决策是幂等空操作 —— 清理性调用，重复放弃不当错误。
   */
  abandon(id: DecisionId): void;
  /** 当前挂起中的决策，按开立顺序的快照。断线重连重绘决策界面也从这儿取。 */
  pending(): readonly PendingDecision[];
  /** Host-owned group closure, including seats whose sequential question has not opened yet. */
  isGroupAbandoned?(groupId: string): boolean;
  /**
   * 封网关：全部未决决策以"已放弃"拒绝（各触发一次 `onSettled`），此后
   * `open()` 一律抛错。对局中止时收场用；重复调用是空操作。
   */
  close(): void;
}

/**
 * 内存态的挂起/恢复登记表：没有 I/O、没有时钟、不碰 `GameState` ——
 * 超时"没投"无需任何注入，弃权语义由调用方在放弃路径里表达。
 * `onOpened` / `onSettled` 是房间层持久化待决策的挂点（§15 约束 8）。
 */
export function createDecisionGateway(deps: DecisionGatewayDeps = {}): DecisionGateway {
  interface OpenDecision {
    readonly id: DecisionId;
    readonly kind: string;
    readonly ownerSeat: number | undefined;
    readonly question: unknown;
    readonly parse: (answer: unknown) => unknown;
    readonly group?: import('../action/group-choice.js').GroupChoiceMetadata;
    draft?: unknown;
    hasDraft?: boolean;
    settle(value: unknown): void;
    fail(error: unknown): void;
  }

  const pending = new Map<DecisionId, OpenDecision>();
  let counter = 0;
  let closed = false;

  const snapshot = (entry: OpenDecision): PendingDecision => ({
    id: entry.id,
    kind: entry.kind,
    ownerSeat: entry.ownerSeat,
    question: entry.question,
    ...(entry.group ? { group: entry.group } : {}),
    ...(entry.hasDraft ? { draft: entry.draft } : {}),
  });

  return {
    get closed() {
      return closed;
    },

    open<TQuestion, TAnswer>(request: DecisionRequest<TQuestion, TAnswer>) {
      if (closed) {
        throw new DecisionGatewayError('decision gateway is closed');
      }
      const id = request.id ?? (`dec${++counter}` as DecisionId);
      if (pending.has(id)) {
        throw new DecisionGatewayError(`decision ${id} is already open`);
      }
      let settle!: (value: unknown) => void;
      let fail!: (error: unknown) => void;
      const promise = new Promise<unknown>((resolve, reject) => {
        settle = resolve;
        fail = reject;
      });
      const entry: OpenDecision = {
        id,
        kind: request.kind,
        ownerSeat: request.ownerSeat,
        question: request.question,
        parse: request.parse,
        ...(request.group ? { group: request.group } : {}),
        settle,
        fail,
      };
      pending.set(id, entry);
      try {
        deps.onOpened?.(snapshot(entry));
      } catch (cause) {
        // 持久化失败 = 这次开立没有完成：撤掉登记原样上抛，
        // 不留一条既没人 await 也了结不了的决策点。
        pending.delete(id);
        throw cause;
      }
      return promise as Promise<TAnswer>;
    },

    answer(id, answer) {
      const entry = pending.get(id);
      if (!entry) {
        throw new DecisionGatewayError(`no pending decision ${id}`);
      }
      let parsed: unknown;
      try {
        parsed = entry.parse(answer);
      } catch (cause) {
        throw new DecisionGatewayError(`answer for decision ${id} did not pass validation`, {
          cause,
        });
      }
      if (entry.group?.mutableUntilDeadline) { entry.draft = parsed; entry.hasDraft = true; deps.onUpdated?.(snapshot(entry)); return; }
      pending.delete(id);
      entry.settle(parsed);
      deps.onSettled?.(id);
    },

    abandon(id) {
      const entry = pending.get(id);
      if (!entry) return;
      pending.delete(id);
      if (entry.group?.mutableUntilDeadline && entry.hasDraft) entry.settle(entry.draft);
      else entry.fail(new DecisionAbandonedError(`decision ${id} was abandoned`));
      deps.onSettled?.(id);
    },

    pending() {
      return [...pending.values()].map(snapshot);
    },

    close() {
      if (closed) return;
      closed = true;
      const entries = [...pending.values()];
      pending.clear();
      for (const entry of entries) {
        entry.fail(new DecisionGatewayError(`decision ${entry.id} was abandoned: gateway closed`));
        deps.onSettled?.(entry.id);
      }
    },
  };
}
