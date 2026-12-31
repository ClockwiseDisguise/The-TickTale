import type { GameId } from './ids.js';
import type { Phase } from './phase.js';
import type { Player } from './player.js';
import type { GameJournal } from '../journal/index.js';
import type { GameVerdict } from '../plugin/hooks.js';
import type { SetupChoices } from '../rules/game-setup.js';

/** 对局是否还在进行（Architecture.md §9「引擎命令面与阶段推进」第 4 条）。 */
export type GameStatus = 'running' | 'ended';

/**
 * 开局设置在对局开始那一刻的快照。
 *
 * 房间层在大厅里定好，`start()` 随座位表交给引擎；此后不再改变，与座位表
 * 一样冻结（ProjectStructure.md §15-9）。投影层按它决定旁观者能看到多少。
 */
export interface GameSetup {
  readonly interactionRules?: {readonly version:string; readonly rules:readonly import('../interactions/types.js').InteractionDescription[]};
  /** Frozen actual outsider count, unaffected by later character changes. */
  initialOutsiderCount?: number;
  /** 旁观者可见性：`public` 仅公开信息，`storyteller` 全部真相。 */
  readonly spectatorVisibility: 'public' | 'storyteller';
  /**
   * 房间层随开局提交的准备期值选择（按座位）。只供插件读取本座的值；
   * 投影层不得把它带进 `GameView`。
   */
  readonly setupChoices?: SetupChoices;
}

/**
 * 一条已走完计票的提名。
 *
 * 发起与被提名的座位都记在这里：每人每天只能发起一次、只能被提名一次，
 * 查重靠它，不另存名单。投票明细按 Architecture.md §5 在结算时汇总落一条
 * 公开日志；这里只留最终的票数与结论 —— 后面被提名的人要靠"今日最高票"
 * 判平票，光有结论推不出这个数。
 */
export interface NominationRecord {
  /** Recorded for non-public tallies, including public hands after an earlier blind vote. */
  readonly visibility?: import('../day/policy.js').VoteVisibility;
  readonly tallyConcealed?: true;
  /** 发起提名的座位。 */
  readonly nominator: number;
  /** 被提名的座位。 */
  readonly nominee: number;
  /** 指针扫完一圈后定格在账的赞成票数（不含没投的座位）。 */
  readonly votes: number;
  /**
   * 计票结论。通过条件是赞成票不少于存活玩家数的一半、且严格多于今日
   * 此前的最高票（Architecture.md §5）。与最高票相同即平票，当日待处决
   * 项清空 —— 后面的提名要比这个平票数**更多**才算通过。记录只在投票
   * 走完、命令提交时落定，所以不会出现"投票中"的空结论。
   */
  readonly result: 'passed' | 'rejected';
}

/**
 * 白天进行中的权威进度（Architecture.md §9「引擎命令面与阶段推进」第 3 条）。
 *
 * 只装当天还没沉淀进日志的进度：已走完的提名、待处决项与收尾标记。放在
 * `GameState` 里而不是引擎实例内存，重启重放后白天走到哪一步都还在。进入
 * 下一天时清空。投票进行中的实时票态是会话状态，不在这里（Architecture.md §5）。
 */
export interface DayState {
  /** Once a blind ballot starts, subsequent tallies can disclose its secret weights. */
  tallyConcealed?: true;
  /** Public balances before the first concealed debit, indexed by seat. */
  publicVoteBalances?: Record<number, number>;
  /** Publicly counted attempts which cannot set the threshold for another nomination. */
  ineligibleNominees?: number[];
  acceptedNomination?: {
    readonly token: string;
    readonly nominator: number;
    readonly nominee: number;
    readonly votingStarted?: boolean;
    voteVisibility?: import('../day/policy.js').VoteVisibility;
    readonly ineligible?: true;
    acceptance?: {event: import('../plugin/hooks.js').NominationEvent; delivery: DayDelivery};
    completion?: {
      event: import('../plugin/hooks.js').PostVoteEvent;
      resultDelivery: DayDelivery;
      postDelivery: DayDelivery;
      execution?: import('../day/execution.js').PendingExecution;
    };
  };
  /** 今天的提名记录，按发起顺序。 */
  nominations: NominationRecord[];
  /** 已通过计票、等待处决的座位；没有等待项时为 null。 */
  pendingExecution: number | null;
  /**
   * 今天是否已经发生过处决（无论被处决者是否死亡）。
   *
   * 处决一旦结算就置位（`executeSeat`，包括贞洁者这类提名现场处决），
   * 此后今天的提名全部关闭。白天本身不随处决自动收尾：何时 `endDay`
   * 仍由说书人决定。
   */
  executedToday: boolean;
  /**
   * 白天是否已收尾：处决结算与 `onDusk` 都已跑完，等说书人开夜。
   *
   * 由 `endDay` 在 `dusk` 检查点之后置位；置位后 `nominate` /
   * `endNominations` / `publicClaim` / `endDay` 一律拒绝，`enterNight`
   * 才能把阶段迁移到夜晚。它是说书人准备入夜的那个窗口在状态里的落点
   * （Architecture.md §9-2）。
   */
  dayEnded: boolean;
}

/** Durable delivery receipt for a nomination or a committed ballot. */
export interface DayDelivery {
  /** Accepted before-execution protection, retained across delivery retries. */
  preventDeath?: true;
  journaled?: boolean;
  finished?: boolean;
  delivered: string[];
}

/**
 * 一局游戏的"真账本"，只有服务端拿着。
 *
 * 这里写的都是真的。可信第一方插件通过只读上下文读取真相；发送到客户端
 * 的内容必须经过视图投影，避免向玩家泄漏真角色（Architecture.md §8）。
 *
 * 引擎改它的时候走的是房间那条串行命令队列，同一局永远只有一个写入者
 * （ProjectStructure.md §15），所以不用操心并发。
 */
export interface GameState {
  /** Public modifiers selected for this game. They have no seat or character token. */
  fabled?: readonly string[];
  /** Keep clockwise positions independent of permanent seat numbers. */
  tableOrder?: boolean;
  /** Earliest private event for the current occupant of a reusable seat. */
  seatEntrySeq?: Record<number, number>;
  /** Demon token carrier; its role, alignment and intrinsic ability stay unchanged. */
  demonHolderSeat?: number;
  /** An interrupted death pipeline may have applied only part of its effects and cannot be replayed. */
  deathResolutionFailed?: true;
  /** Private journal positions at pointer debit, before settlement may change public life. Indexed by vote.cast seq and voter seat. */
  completedDeadVotePositions?: Record<number, Record<number, number>>;
  /** Counted dead votes on interrupted ballots have no final vote.cast in the journal. */
  interruptedDeadVotes?: {seat: number; day: number; afterSeq: number; concealed: boolean}[];
  /** Accepted nominations, including those whose ballot is interrupted or has yet to open. */
  nominationUsage?: Record<number, { day: number; today: number; total: number }>;
  nightWakeSuppressions?: Record<number, number>;
  silencedAbilities?: { readonly untilDeparture?: boolean; readonly permanent?: boolean; readonly sourceSeat: number; readonly sourceInstance: string; readonly sourceRootInstance?: string; readonly sourceRole?: string; readonly targetSeat: number; readonly teams?: readonly import('./alignment.js').Team[] }[];
  grantedAbilities?: import('../plugin/granted-ability.js').GrantedAbility[];
  systemRequests?: import('../system/recognition.js').SystemRequest[];
  systemDeliveries?: string[];
  ruleState?: Record<string, import('./json.js').JsonValue>;
  retainedAbilities?: { untilDusk?: boolean; source: number; sourceRole: string; sourceInstance: string; target: number; teams: readonly import('./alignment.js').Team[]; persistAfterSourceDeath?: boolean }[];
  arbitraryDeathNight?: number;
  /** The extra deaths are chosen once. Individual Demon attacks remain subject to review all night. */
  arbitraryDeathSource?: { seat: number; role: string; instanceId: string; presentation?: import('../action/presentation.js').ActionPresentationRef; extraDeathsResolved?: true };
  /** 本夜因自身能力实际选择或获知信息的座位，仅可信插件读取。 */
  nightAwakened?: number[];
  readonly gameId: GameId;
  /** 所有入座的玩家，按座位排好，死人也留在里面。 */
  readonly players: Player[];

  /** 开局设置快照，开局时定下、整局不变。 */
  readonly setup: GameSetup;

  /** 现在是夜晚还是白天。 */
  phase: Phase;

  /**
   * 现在是第几天。
   *
   * 第 0 天只有夜、没有白天 —— 游戏从首夜开局。之后按
   * 第 1 天 → 第 1 夜 → 第 2 天 → 第 2 夜 …… 这样轮着走。
   * 所以：白天时它就是正在过的这一天；夜晚时它是"这一夜算第几天"。
   */
  dayNumber: number;

  /**
   * 对局是否还在进行。检查点拿到胜负结论时由 `running` 翻到 `ended`，
   * 此后写命令一律拒绝（Architecture.md §9 第 4 条）。
   */
  status: GameStatus;

  /**
   * 终局结论；对局进行中为 null。与 `status === 'ended'` 同步写入 ——
   * 不会出现已结束却还没有结论的状态。
   */
  verdict: GameVerdict | null;

  /** 白天进行中的进度；夜晚时是空的，进入白天时清空重来。 */
  dayState: DayState;

  /**
   * 对局行动日志（Logging.md §2）：游戏里"谁做了什么、谁得知了什么"的
   * 叙事，由引擎与角色插件主动写入，按查看者裁剪后才经投影离开服务端。
   * 追加是唯一合法写法（`recordGameEvent` 唯一入口）；对局结束封卷
   * （`revealJournal`）后对一切查看者放行全部条目。
   */
  readonly journal: GameJournal;
}

/** 还活着、还能行动的玩家（就是 Architecture.md §4 里的 `state.alivePlayers`）。 */
export function alivePlayers(state: GameState): Player[] {
  return state.players.filter((player) => player.alive);
}

/**
 * 现在（或马上要开始）的这一夜是不是首夜。
 * 夜晚调度器靠它决定读哪一列行动值：`firstNightOrder` 还是 `order`。
 */
export function isFirstNight(state: GameState): boolean {
  return state.phase === 'night' && state.dayNumber === 0;
}

/** 把"不带真相"的玩家引用（比如 `ctx.choose` 返回的那种）换回完整记录。 */
export function findPlayer(state: GameState, seat: number): Player | undefined {
  return state.players.find((player) => player.seat === seat);
}
