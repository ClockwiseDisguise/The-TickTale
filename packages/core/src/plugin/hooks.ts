import type { DeathIntent, DeathTag } from '../death/death-intent.js';
import type { Alignment, Team } from '../domain/alignment.js';
import type { Phase } from '../domain/phase.js';
import type { RoleId } from '../domain/role.js';
import type { PlayerStatus } from '../domain/status.js';
import type { NightContext } from '../night/night-context.js';
import type { NightInsertOptions } from '../night/night-control.js';
import type { PlayerRef } from '../domain/player-ref.js';
import type { IdentityReading, RegisteredIdentity, RegistrationQuery } from '../registration/registration-context.js';
import type { PlayerKnownIdentity } from '../view/player-view.js';
import type { PluginAbility, PluginContext, PluginPlayer, SelfPlayerRef } from './plugin-context.js';
import type { DeepReadonly, PluginState } from './plugin-state.js';
import type { EffectId, EffectIntent } from '../status/status-effects.js';
import type {RoleMutation} from '../rules/role-change.js';

/** Virtual setup abilities map a requested role before any old ability is closed. */
export interface VirtualRoleMutationPlan {
  readonly replacementRole:RoleId;
  /** Runs only after the complete mapped batch has validated and committed. */
  readonly afterCommit?:()=>void|Promise<void>;
}

export interface AbilityTriggeredEvent {
  readonly kind: string;
  readonly source: PlayerRef;
  /** The dispatcher sets this to the requested ability for provider forwarding. */
  readonly role?: RoleId;
  readonly target?: PlayerRef;
  readonly data?: import('../domain/json.js').JsonValue;
}

export interface RoleChangeEvent {
  readonly player: PlayerRef;
  readonly before: RoleId;
  readonly after: RoleId;
}

export interface StatusChangedEvent {
  readonly player: PlayerRef;
  readonly before: PlayerStatus;
  readonly after: PlayerStatus;
  /** Includes provenance changes that leave the aggregate status unchanged. */
  readonly changedEffects: readonly EffectId[];
}

export type StatusChangedTrigger = (ctx: PluginContext, event: StatusChangedEvent) => void | Promise<void>;

export interface NightResolveEvent {
  readonly nightNumber: number;
  readonly wake: 'completed' | 'suppressed' | 'none';
}

export type NightResolveTrigger = (ctx: NightContext, event: NightResolveEvent) => void | Promise<void>;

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
 * 与胜负检查都由宿主按标准处决流程完成。可信插件自行检查醉毒与模拟模式，
 * 并在能力失效时完成"首次已发生"的记账。
 */
export interface NominationResponse {
  readonly immediateExecution?: PlayerRef;
  /** 连续提名中已完成选人。为最后的发起者开启说书人投票，不再向上一目标开票。 */
  readonly storytellerVoteBy?: number;
}

export interface ExecutionCommittedEvent {
  readonly player: PlayerRef;
  readonly nominator?: PlayerRef;
}

export interface ExecutionEvent extends ExecutionCommittedEvent {
  /** Present on settled executions. Legacy/manual event fixtures may omit it. */
  readonly died?: boolean;
  readonly deceasedIdentity?: { readonly role: RoleId; readonly team: Team; readonly alignment: Alignment };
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
  /** A ruling may force an immediate execution when this ballot finishes. */
  immediateExecution?: PlayerRef;
  /** Populated by the engine before settlement rules can adjust signed weights. */
  readonly visibility?: import('../day/policy.js').VoteVisibility;
  readonly rawBallots?: readonly VoteBallotView[];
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
  /** Omitted on ordinary public ballots and legacy receipts. */
  readonly visibility?: import('../day/policy.js').VoteVisibility;
  readonly tallyConcealed?: true;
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

export interface PostVoteEvent extends VoteResultEvent {
  readonly immediateExecution?: PlayerRef;
  /** Every opened ballot in clockwise order, including a zero for a lowered hand. */
  readonly rawBallots: readonly VoteBallotView[];
}

export type PublicClaim =
  | { readonly type: 'teamGuess'; readonly guesses: readonly { readonly target: PlayerRef; readonly team: 'minion' | 'demon' }[] }
  | { readonly type: 'slayer'; readonly target: number; readonly intentId: string }
  | { readonly type: 'moonchild'; readonly target: number; readonly intentId: string }
  | { readonly type: 'statement'; readonly text: string } // 仅文字陈述，然后将该陈述公开给所有人
  | { // 猜测场上玩家对应的角色，比如猎手开枪、爪牙猜落难少女、杂耍艺人
      readonly type: 'roleGuess';
      readonly ability?: string;
      readonly guesses: readonly { readonly target: PlayerRef; readonly role: RoleId }[];
    }
  | { readonly type: 'custom'; readonly tag: string; readonly text?: string }; // 自定义 tag，比如哥布林在自己的 onPublicClaim 中设定当天被处决时直接胜利

export interface PublicClaimEvent {
  readonly statementTruth?: boolean;
  readonly player: PlayerRef;
  readonly claim: PublicClaim;
}

export interface PhraseTriggeredEvent {
  readonly player: PlayerRef;
  readonly phraseKey: string;
  readonly channel: 'public' | 'private';
  readonly count: number;
  readonly intentId: string;
}

export interface StorytellerActionEvent {
  readonly abilityId: string;
  readonly targets: readonly PlayerRef[];
  readonly intentId: string;
}

/**
 * 宿主分发 `onDawn` / `onDusk` 时带的事件。现在什么都不装 —— 第几天、
 * 夜里死了谁这类字段等真有角色要用再加，别提前占坑。
 */
export interface DawnEvent {}

/** `onDusk` 的事件载荷，同 `DawnEvent`。 */
export interface DuskEvent {}


export interface DeathEvent {
  /** Identity fixed before the deceased's own death reactions can change their role. */
  readonly deceasedIdentity?: {readonly role:RoleId;readonly team?:Team};
  readonly executionNominator?: PlayerRef;
  readonly player: PlayerRef;
  readonly tags: readonly DeathTag[];
  readonly sourceSeat: number | null;
  readonly sourceRole?: RoleId;
  readonly phase: Phase;
}

/**
 * 转到"被查玩家自己的角色插件"手上的状态查询。
 *
 * 真实状态是宿主自己算好再交给应答者的：第一方插件代码是可信的，可以看真相
 * （Architecture.md §8）。而发起查询的那个能力看到的，是这个应答者返回的
 * 登记结果；真实快照仍可从 ctx.self / ctx.players 读取。
 */
export interface StatusRegistrationEvent {
  /**
   * 是谁问的。宿主自己问（开局配置、投影之类）时是 null。
   *
   * 事件只携带座位号；可信应答者可从 ctx.players 读取询问者的真实身份。
   */
  readonly askerSeat: number | null;

  /** 被查玩家的真实状态，直接从游戏状态里取。 */
  readonly truth: PlayerStatus;
}


export type StatusRegistrationResponder = (
  ctx: PluginContext,
  event: StatusRegistrationEvent,
) => PlayerStatus | Promise<PlayerStatus>;

/**
 * 转到"被查玩家自己的角色插件"手上的角色/阵营查询。
 *
 * 与 `StatusRegistrationEvent` 对称：宿主先把真相算好交进来，插件决定这次查询
 * 看到什么。需要说书人裁定时，插件自己经 `ctx.storyteller.decide` 开
 * `RegisterPlayerQuestion`，再把答案补成完整快照返回。
 */
export interface IdentityRegistrationEvent {

  readonly query?: RegistrationQuery;

  readonly askerSeat: number | null;

  /**
   * 这次查询读的是哪一面：`role`（角色/队伍）或 `alignment`（阵营）。
   *
   * 应答者只应决定这一面，另一面保持 `truth`。间谍/陌客的文案就是按面
   * 分开裁定的——查阵营时只问"善良还是邪恶"，查角色时只问"陌客/某爪牙/
   * 某恶魔"，同一次能力里两面互不牵连。
   */
  readonly reading: IdentityReading;

  /** 被查玩家的权威真相，直接从游戏状态与注册表里取。 */
  readonly truth: RegisteredIdentity;
}

/**
 * 回答"别人查我方看起来是什么角色/阵营"。
 *
 * 返回值是整体替换，不是打补丁。但 `event.reading` 只指向本次要读的一面：
 * 读 `role` 时决定角色与队伍，读 `alignment` 时决定阵营；另一面应保持
 * `truth`。消费方直接读对应字段，不要从 `role` 反推队伍。
 *
 * 这个钩子可以不写：不写就透传真相。醉毒时也被询问，由角色判断是否登记。
 * 死者照常应答——间谍/陌客死后仍可能被当作别的角色。
 */
export type IdentityRegistrationResponder = (
  ctx: PluginContext,
  event: IdentityRegistrationEvent,
) => RegisteredIdentity | Promise<RegisteredIdentity>;

export type NightAction = (ctx: NightContext) => Promise<void>;

/**
 * 夜晚排期视图：宿主在当晚动作开跑前交给"排期钩子"的那份快照。
 *
 * 排期只决定补插什么行动与时段，不提供 learn / kill 等操作。
 * 补插行动仍归排期者；酒鬼以显式 simulated 模式转发伪装角色。
 */
export interface NightScheduleView {
  readonly scriptRoles?: PluginContext['scriptRoles'];
  readonly character?: (role: RoleId) => import('./character-plugin.js').CharacterPlugin | undefined;
  readonly revived?: boolean;
  readonly self: SelfPlayerRef;
  readonly players: readonly PluginPlayer[];
  readonly state: DeepReadonly<PluginState>;
  readonly ability: PluginAbility;
  readonly nightNumber: number;
}

/** 排期钩子要求宿主补插的一条行动；运行上下文是排期者自己的身份。 */
export interface NightSchedulePlan extends NightInsertOptions {
  readonly onRevival?: 'immediate';
  readonly action: NightAction;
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
 * 也照样死"）。醉毒时仍提供真实上下文，可信角色自行决定是否转嫁；需要
 * 裁定时由角色打开说书人决策。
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
 * 认知身份与能力初始化共用签名。初始座位的调用时机由 setup.initialization 指定。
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
  readonly playerVerdicts?: Readonly<Record<number, 'win' | 'lose'>>;
  readonly winner: Alignment;
  readonly reason: string;
}

export interface WinCheckEvent {
  readonly trigger: WinCheckTrigger;
  /** A character's independent victory claim has precedence over the base result. */
  readonly abilityClaim?: boolean;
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
 * 触发的，死者的插件要靠自己的 `ctx.state` 判断是否成立。醉毒时也询问，
 * 由可信角色自行决定是否给出判词（Architecture.md §7）。
 */
export type WinConditionEvaluator = (
  ctx: PluginContext,
  event: WinCheckEvent,
) => GameVerdict | 'defer' | null | Promise<GameVerdict | 'defer' | null>;

export interface PassiveModifier {
  readonly voteVisibility?: (ctx: PluginContext) => import('../day/policy.js').VoteVisibility;
  /** Pure external projection, also used for legal information candidates. */
  externalIdentityRegistration?(ctx: PluginContext, target: PlayerRef, event: IdentityRegistrationEvent, current: RegisteredIdentity): RegisteredIdentity | Promise<RegisteredIdentity>;
  /** Synchronous read-only preview. Must not query registration, write state or open decisions. */
  deathPreview?(ctx: PluginContext, intent: DeathIntent, phase: Phase): boolean | 'needsRuling';
  /** Pure restriction on the lethal effect itself; piercing immunity does not bypass it. */
  suppressDeath?(ctx: PluginContext, intent: DeathIntent, phase: Phase): boolean | Promise<boolean>;
  /** Observe another seat waking, without access to the action or its result. */
  observesNightWakes?(ctx: PluginContext): boolean;
  expectedNightWake?(ctx: PluginContext): boolean;
  abilitySpent?(ctx: PluginContext): boolean;
  informationPolicy?(ctx: PluginContext): { readonly falseTownsfolk: boolean } | undefined;
  dayPolicy?(ctx: PluginContext, target: PlayerRef): import('../day/policy.js').DayPolicy | undefined;
  /** Synchronous, side-effect-free protection against non-death harmful effects. */
  effectImmunity?(ctx: PluginContext, intent: EffectIntent): boolean;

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
   * 醉毒或模拟模式下仍提供真实上下文；角色自行决定保护是否生效。
   */
  deathImmunity?(
    ctx: PluginContext,
    intent: DeathIntent,
    phase: Phase,
  ): boolean | Promise<boolean>;
  /** Explicit rules that remain even while the ordinary ability is disabled. */
  persistentDeathImmunity?(
    ctx: PluginContext, intent: DeathIntent, phase: Phase,
  ): boolean | Promise<boolean>;

  /**
   * 计票结算：直接读改 `draft.ballots` 里每张票的 `votes`（默认 1）。
   *
   * 管家把主人没投时自己的票改成 0；"投票算作负数"的技能把目标改成 -1。
   * 返回 true 仍可直接判整项提名无效。依赖最终票权的判定放在 voteInvalidation。
   * 宿主按座位序串行询问还活着的角色，醉毒或模拟能力由角色自己判断；
   * 先被问的插件改过的票数，后被问的插件读到的是改后的值
   * （Architecture.md §5 / §7）。
   */
  voteSettlement?(
    ctx: PluginContext,
    draft: VoteDraft,
  ): boolean | Promise<boolean>;
  /** 所有改票完成后才读取最终票权。返回 true 使整轮提名无效，后续无需再裁定。 */
  voteInvalidation?(ctx: PluginContext, ballots: readonly VoteBallotView[]): boolean | Promise<boolean>;
}

/** Active demands on another player, for the storyteller's daytime rulings. */
export type MadnessTask =
  | { readonly target: number; readonly role: string }
  | { readonly target: number; readonly accused: number };

export interface CharacterHooks {
  /** Select the actual execution target before any execution event is delivered. */
  readonly onReplaceExecution?: (ctx: PluginContext, event: ExecutionCommittedEvent) => Promise<PlayerRef | undefined>;
  /** A living ability may offer another nomination after the first execution. */
  readonly onAfterExecution?: (ctx: PluginContext) => Promise<PlayerRef | undefined>;
  /** Called on each final target before an evil player's choice or effect takes hold. */
  readonly onEvilInfluence?: (ctx: PluginContext, event: { actor: number; kind: 'choice' | 'effect' }) => Promise<void>;
  /** Offered by a source ability at night, after the actor has committed a legal choice. */
  readonly onBeforeNightInfluence?: (ctx: PluginContext, event: {
    actor: number; targets: readonly PlayerRef[]; kind: 'choice' | 'effect';
  }) => Promise<boolean>;
  /** May only decide and record a pending status exception. The effect draft is still private. */
  readonly onBeforeStatus?: (ctx: PluginContext, intent: EffectIntent) => Promise<boolean>;
  readonly onExternalIdentityOption?: (ctx: PluginContext, target: PlayerRef) =>
    { identity: RegisteredIdentity; accept: () => Promise<boolean>; onCommitted?: () => Promise<void> } | undefined;
  readonly onRedirectChoice?: (ctx: PluginContext, event: { target: PlayerRef; chooser: PlayerRef }) => {
    readonly candidates: readonly PlayerRef[];
    readonly optional?: boolean;
    readonly accept?: () => Promise<void>;
  } | undefined;
  /** Only virtual declarations may plan; planning must not mutate game state. */
  readonly planRoleMutation?:(source:PluginContext,mutation:RoleMutation,targetBefore:PluginPlayer)=>VirtualRoleMutationPlan|Promise<VirtualRoleMutationPlan>;
  /** Execution is committed; the response only prevents its death, not the execution. */
  readonly onBeforeExecutionDeath?: (ctx: PluginContext, event: ExecutionCommittedEvent) => void | {readonly preventDeath: true} | Promise<void | {readonly preventDeath: true}>;
  readonly onAbilityTriggered?: (ctx: PluginContext, event: AbilityTriggeredEvent) => void | Promise<void>;
  readonly onPostVote?: (ctx: PluginContext, event: PostVoteEvent) => Promise<void | NominationResponse>;
  readonly winTransform?: (ctx: PluginContext, verdict: GameVerdict) => GameVerdict | Promise<GameVerdict>;
  readonly onFinalVerdict?: (ctx: PluginContext, verdict: GameVerdict) => GameVerdict | Promise<GameVerdict>;
  readonly onPhraseTriggered?: (ctx: PluginContext, event: PhraseTriggeredEvent) => Promise<void>;
  readonly onStorytellerAction?: (ctx: PluginContext, event: StorytellerActionEvent) => Promise<void>;
  readonly onRevived?: (ctx: PluginContext) => Promise<void>;
  readonly onAlignmentChanged?: (ctx: PluginContext, event: { readonly player: PlayerRef; readonly before: Alignment; readonly after: Alignment }) => Promise<void>;
  readonly onRoleChanged?: (ctx: PluginContext, event: RoleChangeEvent) => Promise<void>;
  readonly madnessTasks?: (ctx: PluginContext) => readonly MadnessTask[];
  readonly onMadness?: (ctx: PluginContext, event: { readonly player: PlayerRef; readonly evidence: string; /** False once today's execution or day has finished; direct ability consequences remain available. */ readonly executionAllowed?: boolean }) => Promise<NominationResponse | void>;
  /** A witnessed statement, rechecked after any wait for the storyteller. Never dispatched for ordinary madness reviews. */
  readonly onImmediateMadness?: (ctx: PluginContext, event: {
    readonly player: PlayerRef; readonly evidence: string; readonly current: () => boolean;
  }) => Promise<NominationResponse | void>;
  /** Shortlist unverified public speech for AI review, never for automatic punishment. */
  readonly suggestMadnessReview?: (text: string) => boolean;
  readonly onPrivateVisit?: (ctx: PluginContext, event: { readonly player: PlayerRef; readonly request: import('../day/ability-types.js').DayPrivateVisitRequest }) => Promise<void>;
  readonly onChosen?: (ctx: PluginContext, event: { readonly chooser: PlayerRef; readonly role: RoleId; readonly mode: 'actual' | 'simulated'; readonly targets: readonly PlayerRef[]; readonly nightNumber: number; readonly phase: Phase }) => Promise<void>;
  /** 有条件的说书人免死裁定，仅实际非穿透死亡运行；只读预览不调用。 */
  readonly onPreventDeath?: (ctx: PluginContext, intent: DeathIntent, phase: Phase) => boolean | Promise<boolean>;
  /** After ordinary saves, before a sacrifice. Piercing hits consume a first-hit prediction but cannot be saved. */
  readonly onFirstLethal?: (ctx: PluginContext, intent: DeathIntent, piercing: boolean) => Promise<boolean>;
  readonly onSubstituteDeath?: (ctx: PluginContext, intent: DeathIntent) => Promise<boolean>;
  readonly onConcealDeath?: (ctx: PluginContext, intent: DeathIntent) => boolean;
  /** Only the owner's expressly supported delayed or simulated wake. Never a second real death. */
  readonly onDeathRevealed?: (ctx: PluginContext, event: DeathEvent) => Promise<void>;
  readonly onStatusChanged?: StatusChangedTrigger;
  readonly onNightResolve?: NightResolveTrigger;
  /** 初始化能力。中途换角也经过此钩子。首夜自行初始化的角色在初始发牌时跳过它。 */
  readonly onSetup?: SetupTrigger;
  /** 仅处理发牌必须知道的认知身份，不能提前运行夜晚能力。 */
  readonly onDealIdentity?: SetupTrigger;
  readonly onPreSetup?: (ctx: PluginContext) => void | Promise<void>;
  readonly onFirstNight?: NightAction;
  readonly onNight?: NightAction;
  /**
   * 每夜开跑前由宿主询问一次：返回本夜要额外补插的行动（可以没有）。
   *
   * 它回答谁本夜该被唤醒。补插行动以排期者身份运行，酒鬼显式使用
   * simulated 模式，按伪装角色行动值转发 onFirstNight / onNight。
   */
  readonly onNightSchedule?: NightSchedulePlanner;
  /**
   * 死亡已通过阻止与仲裁、即将落实时由宿主询问死者自己（不是全场存活
   * 玩家）。返回 true 表示死亡已被替代/处理掉，`ctx.kill` 提交的替死意图
   * 会作为本次结算的连锁记录。醉毒或模拟能力由角色判断，`pierce` 意图不询问。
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
  /** Runs after the deceased and all ordinary death listeners. */
  readonly onAfterDeathReactions?: DeathListener;
  /** Snapshot an accepted nomination before another ability can interrupt it. */
  readonly onNominationAccepted?: DayListener<NominationEvent>;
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
  /** The execution is committed, before death prevention and death reactions run. */
  readonly onExecutionCommitted?: DayListener<ExecutionCommittedEvent>;
  readonly onPublicClaim?: DayListener<PublicClaimEvent>;

  /**
   * 一项提名计票结束时跑，拿到最终结论（含被插件判无效）。
   *
   * 这是"计票之后还能不能做点什么"的观察挂点：记账（卖花女孩记今天谁投过
   * 票）、播报、读取最终票数。它不负责改票或判无效 —— 那些是
   * `passive.voteSettlement` 和 `passive.voteInvalidation` 在汇总前完成的判定；
   * `event.ballots` 只是结算后的只读快照，按指针顺序。
   *
   * 此时 `dayState.nominations` / `pendingExecution` 还没有落定（归
   * `nomination.ts`），钩子不得依赖它们；提名短路与"计票后立即处决"也不在
   * 本钩子的支持范围内（TaskLog 2026-11-02 刻意不做）。
   */
  readonly onVoteResult?: DayListener<VoteResultEvent>;

  /**
   * 进入白天的时候跑。宿主默认只对还活着的角色调 —— 死人没有要摘的层
   * （他死时已经在 `onAbilityLost` 里清理过了；永久性病层例外，死亡时保留）。
   * "我的病活到黎明"这类时限就在这里摘层。声明了 `actsWhileDead` 的角色
   * 死后照常收到，用于"死亡后的第一个白天才能行动"一类能力（月之子）。
   * 同为 `actsWhileDead` 的死者也会收到公开声明（`onPublicClaim`），
   * 这样死者的公开选择才能送回它自己。
   */
  readonly onDawn?: DayListener<DawnEvent>;

  /**
   * 进入夜晚的时候跑。白天的顺序是处决结算完才入夜，所以它在处决之后、
   * 夜晚调度之前。分发规则同 `onDawn`：默认为活着的角色，`actsWhileDead`
   * 的死者同样收到。
   */
  readonly onDusk?: (ctx: PluginContext, event: DuskEvent) => Promise<void | { readonly storytellerVoteBy?: number; readonly verdict?: GameVerdict }>;

  /**
   * 回答别人对我方状态发起的查询；不写就是"真相直通"。
   *
   * 这是登记层在状态上的对应物（Architecture.md §8）：别人读到的是这个插件
   * 给出的答案，而不是记录里存的真相。
   */
  readonly onStatusRegistration?: StatusRegistrationResponder;

  /**
   * 回答别人对我方角色/阵营发起的查询；不写就是"真相直通"。
   *
   * 这是登记层在角色/阵营上的出口（Architecture.md §8）：间谍/陌客
   * 一类的"可能被当作"由被查者自己的插件决定，需要裁定就问说书人。
   */
  readonly onIdentityRegistration?: IdentityRegistrationResponder;
  /** Pure candidate enumeration; never opens decisions or mutates authority. */
  readonly onIdentityRegistrationOptions?: (ctx: PluginContext, event: IdentityRegistrationEvent) => readonly RegisteredIdentity[];

  /** 对聚合后的结论施加约束、变换或延后；独立的获胜条件使用 winClaim。 */
  readonly winCondition?: WinConditionEvaluator;
  /** Independent ability victory, aggregated before constraints; cannot defer the game. */
  readonly winClaim?: (ctx: PluginContext, event: WinCheckEvent) => GameVerdict | null | Promise<GameVerdict | null>;

  readonly passive?: PassiveModifier;
}
