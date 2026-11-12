import type { DeathIntent, DeathTag } from '../death/death-intent.js';
import type { Alignment } from '../domain/alignment.js';
import type { Phase } from '../domain/phase.js';
import type { RoleId } from '../domain/role.js';
import type { PlayerStatus } from '../domain/status.js';
import type { NightContext } from '../night/night-context.js';
import type { PerceivedPlayer, PlayerRef, TruePlayer } from '../perception/player-ref.js';
import type { PerceiveReading } from '../perception/query-context.js';
import type { PlayerKnownIdentity } from '../view/player-view.js';
import type { PluginContext, SelfPlayerRef } from './plugin-context.js';
import type { PluginState } from './plugin-state.js';

export interface NominationEvent {
  readonly nominator: PlayerRef;
  readonly nominee: PlayerRef;
}

/**
 * `onNomination` 的返回值：插件要求宿主打断这次提名。
 *
 * `immediateExecution` 表示"立刻处决该玩家，跳过投票并关闭当日提名"
 * （贞洁者）；白天仍由说书人的 `endDay` 收尾。
 * 插件只表达规则，不自己 `kill`：处决结算、`execution` 事件、公开死亡公告
 * 与胜负检查都由宿主按标准处决流程完成。拥有者醉/毒时总线会丢弃该请求
 * （静默能力不生效），插件仍然完成了"首次已发生"的记账。
 */
export interface NominationResponse {
  readonly immediateExecution?: PlayerRef;
}

export interface ExecutionEvent {
  readonly player: PlayerRef;
}

/**
 * 一张定格在账的票。`votes` 是这张票对总票数的贡献，默认 1；
 * `passive.voteSettlement` 可以在结算时直接改写它（管家 0、负数票 -1）。
 */
export interface VoteBallot {
  readonly voter: PlayerRef;
  votes: number;
}

/**
 * 结算阶段的计票草稿：插件直接读写每张票的 `votes`，引擎在结算结束后
 * 按改后的值重新求和。`ballots` 只收指针定格在账的票，按指针顺序。
 */
export interface VoteDraft {
  readonly nominator: PlayerRef;
  readonly nominee: PlayerRef;
  readonly ballots: readonly VoteBallot[];
}

/**
 * 结算后的一张票，只读副本：`onVoteResult` 观察结论，不再改票。
 * 改票只发生在 `passive.voteSettlement` 的 `VoteDraft` 上。
 */
export interface VoteBallotView {
  readonly voter: PlayerRef;
  readonly votes: number;
}

/**
 * 一项提名计票完成的最终结论。
 *
 * `ballots` 是指针扫完一圈后定格在账的赞成票（按指针顺序），`votes` 是
 * 各票 `votes` 之和。插件要判断"谁投了"（卖花女孩、军团式"只有邪恶玩家
 * 投票"）直接读 `ballots`，不必自己逐票记录。
 */
export interface VoteTally {
  readonly nominator: PlayerRef;
  readonly nominee: PlayerRef;
  readonly ballots: readonly VoteBallotView[];
  readonly votes: number;
  readonly threshold: number;
  readonly result: 'passed' | 'rejected';
  readonly tied: boolean;
}

/**
 * 计票最终结论：在最终结算上补一个"整项提名是否被插件判无效"。
 *
 * 这是 `onVoteResult` 看到的事件。被判无效时 `votes` 归零、`result` 记为
 * `rejected`、`tied` 为 false；`ballots` 仍是各票结算后的只读快照，方便插件
 * 复盘。
 */
export interface VoteResultEvent extends VoteTally {
  readonly invalidated: boolean;
}

export type PublicClaim =
  | { readonly type: 'statement'; readonly text: string } // 仅文字陈述，然后将该陈述公开给所有人
  | { // 猜测场上玩家对应的角色，比如猎手开枪、爪牙猜落难少女、杂耍艺人
      readonly type: 'roleGuess';
      readonly guesses: readonly { readonly target: PlayerRef; readonly role: RoleId }[];
    }
  | { readonly type: 'custom'; readonly tag: string; readonly text?: string }; // 自定义 tag，比如哥布林在自己的 onPublicClaim 中设定当天被处决时直接胜利

export interface PublicClaimEvent {
  readonly player: PlayerRef;
  readonly claim: PublicClaim;
}

/**
 * 宿主分发 `onDawn` / `onDusk` 时带的事件。现在什么都不装 —— 第几天、
 * 夜里死了谁这类字段等真有角色要用再加，别提前占坑。
 */
export interface DawnEvent {}

/** `onDusk` 的事件载荷，同 `DawnEvent`。 */
export interface DuskEvent {}

/**
 * 插件能看到的死亡通知。
 *
 * `sourceSeat` 是发起这次死亡的能力主人；引擎/说书人直接下刀（含处决）
 * 为 null。只给座位，不给角色/阵营 —— 那些走 `query.truePerceive`。
 *
 * `phase` 是死亡发生时的阶段，供"如果你在夜晚死亡"一类能力区分场景
 * （守鸦人、贤者）；处决与白天说书人下刀都不会记成夜晚。
 */
export interface DeathEvent {
  readonly player: PlayerRef;
  readonly tags: readonly DeathTag[];
  readonly sourceSeat: number | null;
  readonly phase: Phase;
}

/**
 * 转到"被查玩家自己的角色插件"手上的状态查询。
 *
 * 真实状态是宿主自己算好再交给应答者的：第一方插件代码是可信的，可以看真相
 * （Architecture.md §8）。而发起查询的那个能力看到的，是这个应答者返回的
 * 结果 —— 不是真相。
 */
export interface StatusQueryEvent {
  /**
   * 是谁问的。宿主自己问（开局配置、投影之类）时是 null。
   *
   * 故意只给座位号：应答者可以区别对待不同的询问者，但没法顺着它读出
   * 询问者的角色。
   */
  readonly askerSeat: number | null;

  /** 被查玩家的真实状态，直接从游戏状态里取。 */
  readonly truth: PlayerStatus;
}

/**
 * 回答"关于我自己的状态查询" —— 别人来问，自己来问（`query.status(ctx.self)`
 * 也走这条路；真相通道 `query.trueStatus` 不走）。
 *
 * 跑的时候用的是被查玩家自己的上下文（`ctx.self` 就是本人，插件状态按座位
 * 一份，Architecture.md §11-2），由引擎像建夜晚上下文那样建出来。
 *
 * 这个钩子可以不写：不写就原样返回真相。
 *
 * 被问玩家自己醉/毒时宿主不会调用它，而是直接把真相当答案 —— 登记能力
 * 不生效（醉僵王不再登记成活人）。连上下文都不建，免得失效的应答者去开
 * 决策点（Architecture.md §7）。
 *
 * 返回值是整体替换，不是打补丁 —— 像僵王那种登记，死了也要回答
 * `{ ...truth, alive: true }`，而不是只改 alive 一个字段。
 */
export type StatusQueryResponder = (
  ctx: PluginContext,
  event: StatusQueryEvent,
) => PlayerStatus | Promise<PlayerStatus>;

/**
 * 转到"被查玩家自己的角色插件"手上的角色/阵营查询。
 *
 * 与 `StatusQueryEvent` 对称：宿主先把真相算好交进来，插件决定这次查询
 * 看到什么。需要说书人裁定时，插件自己经 `ctx.storyteller.decide` 开
 * `RegisterPlayerQuestion`，再把答案补成完整快照返回。
 */
export interface PerceiveQueryEvent {
  /**
   * 是谁问的；宿主自己问（投影、初始化之类）时是 null。
   * 只给座位：要按询问者的角色分支，插件可以自己经 `truePerceive` 查。
   */
  readonly askerSeat: number | null;

  /**
   * 这次查询读的是哪一面：`role`（角色/队伍）或 `alignment`（阵营）。
   *
   * 应答者只应决定这一面，另一面保持 `truth`。间谍/陌客的文案就是按面
   * 分开裁定的——查阵营时只问"善良还是邪恶"，查角色时只问"陌客/某爪牙/
   * 某恶魔"，同一次能力里两面互不牵连。
   */
  readonly reading: PerceiveReading;

  /** 被查玩家的权威真相，直接从游戏状态与注册表里取。 */
  readonly truth: TruePlayer;
}

/**
 * 回答"别人查我方看起来是什么角色/阵营"。
 *
 * 返回值是整体替换，不是打补丁。但 `event.reading` 只指向本次要读的一面：
 * 读 `role` 时决定角色与队伍，读 `alignment` 时决定阵营；另一面应保持
 * `truth`。消费方直接读对应字段，不要从 `role` 反推队伍。
 *
 * 这个钩子可以不写：不写就原样透传真相。被查玩家自己醉/毒时宿主不会
 * 调用它，直接返回真相（登记能力不生效，Architecture.md §7）；死了照常
 * 调用——间谍/陌客死后仍可能被当作别的角色。
 */
export type PerceiveQueryResponder = (
  ctx: PluginContext,
  event: PerceiveQueryEvent,
) => PerceivedPlayer | Promise<PerceivedPlayer>;

export type NightAction = (ctx: NightContext) => Promise<void>;

/**
 * 夜晚排期视图：宿主在当晚动作开跑前交给"排期钩子"的那份快照。
 *
 * 排期不是能力效果，**不经过状态修饰层**——酒鬼即使永久醉酒，也要每夜按
 * 伪装角色被排进夜晚表。视图只够决定"补插什么行动、排在哪个时段"，不提供
 * `learn` / `kill` 一类能力动词；补出来的行动仍以排期者自己的身份运行，
 * 照常套状态层（吐给玩家的信息仍是假话）。
 */
export interface NightScheduleView {
  readonly self: SelfPlayerRef;
  readonly players: readonly PlayerRef[];
  readonly state: PluginState;
  readonly nightNumber: number;
}

/** 排期钩子要求宿主补插的一条行动；运行上下文是排期者自己的身份。 */
export interface NightSchedulePlan {
  readonly action: NightAction;
  readonly order: number;
}

export type NightSchedulePlanner = (
  view: NightScheduleView,
) => readonly NightSchedulePlan[] | void;

export type DayListener<TEvent> = (
  ctx: PluginContext,
  event: TEvent,
) => Promise<void>;

/**
 * "我即将死亡"的钩子：死亡已通过阶段 1/2、就要落实时，只问**死者自己的**
 * 角色插件。返回 true 表示这次死亡由它处理掉了（通常经 `ctx.kill` 提交替死
 * 意图），返回 false 则照常死亡。
 *
 * 与 `passive.deathImmunity` 的分工：后者是纯判词（阶段 1 询问所有存活
 * 玩家，不得有副作用）；带副作用的代死/转嫁走这里，因此保护天然优先——
 * 已有保护时它不会被询问。`pierce` 意图也不会被询问（"即使有任何原因不死
 * 也照样死"）。拥有者醉/毒时不询问，且只允许开说书人决策：它只有说书人
 * 可见，跳过不得成为玩家可观察的泄漏通道。
 */
export type WillDeathTrigger = (
  ctx: PluginContext,
  intent: DeathIntent,
  phase: Phase,
) => boolean | Promise<boolean>;

/** 插件拥有者自己死的时候跑。 */
export type DeathTrigger = (
  ctx: PluginContext,
  event: DeathEvent,
) => Promise<void>;

/** 别人死的时候跑。 */
export type DeathListener = (
  ctx: PluginContext,
  event: DeathEvent,
) => Promise<void>;

/**
 * 能力失效的原因。
 *
 * - `death`：本人死亡，死亡管道在 `onDeath` 之后自动调用；
 * - `roleChange`：旧角色让位给新角色，宿主在改写 `Player.role` 之前调用。
 */
export type AbilityLostReason = 'death' | 'roleChange';

/**
 * `onAbilityLost` 的事件载荷。
 *
 * 故意不带新角色：这个钩子只负责收尾，新角色是谁由宿主改完角色后经
 * `ctx.self.role` 自然接管。
 */
export interface AbilityLostEvent {
  readonly reason: AbilityLostReason;
}

/** 角色能力失效时跑（本人死亡或换角色）。 */
export type AbilityLostTrigger = (
  ctx: PluginContext,
  event: AbilityLostEvent,
) => Promise<void>;

/**
 * 发牌时跑一次：开局建好状态之后、首夜调度之前，宿主按座位序调用。
 *
 * 返回该玩家自己应当看到的身份；不返回则使用真实角色与阵营。认知覆盖
 * 角色（酒鬼等）在这里定下伪装，送达方拿到的就是玩家自己的认知身份，
 * 而不是真相。这里也可以开说书人决策 —— 伪装人选本来就不由玩家决定。
 *
 * 发牌时还没有当晚调度表，`ctx.night` 是空操作；需要按身份安排夜间行动的，
 * 写在 `onNightSchedule` 里，由宿主在每夜开跑前询问。
 */
export type SetupTrigger = (
  ctx: PluginContext,
) => PlayerKnownIdentity | void | Promise<PlayerKnownIdentity | void>;

/**
 * 胜负判定的触发时机。只描述"这次判定由哪类事实触发"；具体是谁死了、谁被
 * 处决，由插件在对应事件钩子里记进 `ctx.state`，判定时自己读。
 *
 * 取值与 Architecture.md §10「胜负判定的询问时机」的检查点表一一对应。
 * 说书人强制结束（`forceEnd`）不跑判定链，不在其中。
 */
export type WinCheckTrigger =
  | 'death'
  | 'execution'
  | 'publicClaim'
  | 'dawn'
  | 'dusk'
  | 'ability';

/**
 * 一条胜负结论。`reason` 是稳定原因码（不是 UI 文案），由投影层翻译；
 * 插件可以自定。
 */
export interface GameVerdict {
  readonly winner: Alignment;
  readonly reason: string;
}

export interface WinCheckEvent {
  readonly trigger: WinCheckTrigger;
  /** 链上此刻的结论：基础规则先给初值，前面的插件可以改写。 */
  readonly current: GameVerdict | null;
}

/**
 * 对当前局面给出胜负结论（Architecture.md §10 游戏结束检查）。
 *
 * 返回值：
 * - `null`：没有意见，保持当前结论；
 * - `GameVerdict`：改写当前结论（异端对调、圣徒被处决一类）；
 * - `'defer'`：本次不结束游戏（主谋），立即终止本次判定、后续座位不再询问；
 *   声明方负责在下次判定时给出结论。
 *
 * 宿主按座位序询问**所有**已注册角色，含死者 —— 胜负条件常常正是"我死了"
 * 触发的，死者的插件要靠自己的 `ctx.state` 判断是否成立。拥有者醉/毒时不
 * 询问（判词类静默能力不生效，Architecture.md §7）。
 */
export type WinConditionEvaluator = (
  ctx: PluginContext,
  event: WinCheckEvent,
) => GameVerdict | 'defer' | null | Promise<GameVerdict | 'defer' | null>;

export interface PassiveModifier {
  /**
   * 返回 true，就是"这次杀不掉他"。
   *
   * `phase` 是死亡发生时的阶段，供"只在夜晚生效"一类能力区分场景；白天的
   * 处决与公开能力死亡不会记成夜晚。
   *
   * 这是**纯判词，不得有副作用**：阶段 1 会询问所有存活玩家，且穿透意图也
   * 照常询问。带副作用的代死/转嫁（如镇长）写 `hooks.onWillDeath`——它在
   * 仲裁之后、只对死者本人询问，保护因此天然优先。
   *
   * 拥有者醉/毒时宿主不会询问，视为没有这条被动 —— 这是不需要玩家选择的
   * 静默能力，按规则直接不生效（茶艺师不保护、僧侣/旅店老板的保护也不
   * 生效，Architecture.md §7）。不询问也不建上下文。
   */
  deathImmunity?(
    ctx: PluginContext,
    intent: DeathIntent,
    phase: Phase,
  ): boolean | Promise<boolean>;

  /**
   * 计票结算：直接读改 `draft.ballots` 里每张票的 `votes`（默认 1）。
   *
   * 管家把主人没投时自己的票改成 0；"投票算作负数"的技能把目标改成 -1。
   * 返回 true 表示整项提名无效（军团式"只有邪恶玩家投票"），引擎会把
   * 总票数归零、结论记 `rejected`。与 `deathImmunity` 同属静默判词：宿主
   * 按座位序串行询问还活着的角色，拥有者醉/毒时直接跳过、不建上下文；
   * 先被问的插件改过的票数，后被问的插件读到的是改后的值
   * （Architecture.md §5 / §7）。
   */
  voteSettlement?(
    ctx: PluginContext,
    draft: VoteDraft,
  ): boolean | Promise<boolean>;
}

export interface CharacterHooks {
  /** 发牌时跑一次，在首夜调度之前；返回值就是该座位送达的认知身份。 */
  readonly onSetup?: SetupTrigger;
  readonly onFirstNight?: NightAction;
  readonly onNight?: NightAction;
  /**
   * 每夜开跑前由宿主询问一次：返回本夜要额外补插的行动（可以没有）。
   *
   * 运行在状态修饰层之外，因为它回答的是"谁本夜该被唤醒"而不是能力效果；
   * 补插的行动本身仍以排期者身份、照常套状态层运行。酒鬼靠它每夜按伪装
   * 角色的行动值补插 `onFirstNight` / `onNight`。
   */
  readonly onNightSchedule?: NightSchedulePlanner;
  /**
   * 死亡已通过阻止与仲裁、即将落实时由宿主询问死者自己（不是全场存活
   * 玩家）。返回 true 表示死亡已被替代/处理掉，`ctx.kill` 提交的替死意图
   * 会作为本次结算的连锁记录。醉/毒拥有者不询问，`pierce` 意图不询问。
   *
   * 纯保护的判词不要写在这里：那种走 `passive.deathImmunity`，由阶段 1
   * 询问所有存活玩家且不得有副作用——保护因此先于本钩子生效。
   */
  readonly onWillDeath?: WillDeathTrigger;
  readonly onDeath?: DeathTrigger;
  /**
   * 角色能力失效时跑：本人死亡，或换角色后旧角色让位。
   *
   * 能力留下的、需要由能力自己结束的东西（病层、保护、登记……）在这里清理。
   * 换角色不跑 `onDeath`（人没死），所以清理不能只写在 `onDeath` 里。
   *
   * 死亡时的顺序是 `onDeath` → `onAbilityLost` → 其他玩家的 `onOtherDeath`。
   * 两种入口都可能重复到达同一个角色（换角后又死亡），清理应当幂等。
   */
  readonly onAbilityLost?: AbilityLostTrigger;
  readonly onOtherDeath?: DeathListener;
  /**
   * 提名事件。可以返回 `immediateExecution` 要求宿主立刻处决某人并关闭
   * 当日提名（贞洁者）；不返回就按普通提名继续投票。处决后的白天仍由
   * 说书人 `endDay` 收尾。
   *
   * 这是唯一允许中断流程的观察钩子：总线拿到请求后不再询问后续座位，
   * 提名直接以"被立即处决打断"收场（没有投票、没有 `voteResult`）。
   */
  readonly onNomination?: (
    ctx: PluginContext,
    event: NominationEvent,
  ) => Promise<NominationResponse | void>;
  readonly onExecution?: DayListener<ExecutionEvent>;
  readonly onPublicClaim?: DayListener<PublicClaimEvent>;

  /**
   * 一项提名计票结束时跑，拿到最终结论（含被插件判无效）。
   *
   * 这是"计票之后还能不能做点什么"的观察挂点：记账（卖花女孩记今天谁投过
   * 票）、播报、读取最终票数。它不负责改票或判无效 —— 那些是
   * `passive.voteSettlement` 的静默判词，在最终结论出来之前结算；
   * `event.ballots` 只是结算后的只读快照，按指针顺序。
   *
   * 此时 `dayState.nominations` / `pendingExecution` 还没有落定（归
   * `nomination.ts`），钩子不得依赖它们；提名短路与"计票后立即处决"也不在
   * 本钩子的支持范围内（TaskLog 2026-11-02 刻意不做）。
   */
  readonly onVoteResult?: DayListener<VoteResultEvent>;

  /**
   * 进入白天的时候跑。宿主分发，只对还活着的角色调 —— 死人没有要摘的层
   * （他死时已经在 `onAbilityLost` 里清理过了；永久性病层例外，死亡时保留）。"我的病活到黎明"这类时限
   * 就在这里摘层。
   */
  readonly onDawn?: DayListener<DawnEvent>;

  /**
   * 进入夜晚的时候跑。白天的顺序是处决结算完才入夜，所以它在处决之后、
   * 夜晚调度之前。分发规则同 `onDawn`：只对活着的角色。
   */
  readonly onDusk?: DayListener<DuskEvent>;

  /**
   * 回答别人对我方状态发起的查询；不写就是"真相直通"。
   *
   * 这是登记层在状态上的对应物（Architecture.md §8）：别人读到的是这个插件
   * 给出的答案，而不是记录里存的真相。
   */
  readonly onStatusQuery?: StatusQueryResponder;

  /**
   * 回答别人对我方角色/阵营发起的查询；不写就是"真相直通"。
   *
   * 这是登记层在角色/阵营上的出口（Architecture.md §8）：间谍/陌客
   * 一类的"可能被当作"由被查者自己的插件决定，需要裁定就问说书人。
   */
  readonly onPerceiveQuery?: PerceiveQueryResponder;

  /** 胜负判定：基础规则先给结论，这里可以确认、改写或推迟（见上方类型注释）。 */
  readonly winCondition?: WinConditionEvaluator;

  readonly passive?: PassiveModifier;
}
