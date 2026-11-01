import type { DeathOutcome } from '../death/death-outcome.js';
import type { DeathTag } from '../death/death-intent.js';
import type { Alignment, Team } from '../domain/alignment.js';
import type { JsonValue } from '../domain/json.js';
import type { Malady, MaladyLayer } from '../domain/status.js';
import type { Role, RoleId } from '../domain/role.js';
import type { NightControl } from '../night/night-control.js';
import type { PlayerRef } from '../perception/player-ref.js';
import type { QueryContext } from '../perception/query-context.js';
import type { RandomSource } from '../ports/random-source.js';
import type { Storyteller } from '../ports/storyteller.js';
import type { FreeformQuestion } from '../storyteller/decision-point.js';
import type { PluginState } from './plugin-state.js';

/**
 * 唯一一个带着插件自己真实角色的引用。
 *
 * 这里故意不带"醉酒/中毒"状态：自己醉没醉、中没中毒，只能从能力叙述和
 * §7 状态层对认知的改写里体会，绝不会走什么特权查询通道 ——
 * `query.status(ctx.self)` 走的才是"经由拥有者自己的应答者"的那份登记视图。
 */
export type SelfPlayerRef = PlayerRef & {
  readonly role: RoleId;
  readonly team: Team;
  readonly alignment: Alignment;
};

/**
 * 插件要告诉玩家的那条信息。
 *
 * 里面装什么由声明它的角色决定；核心层故意不管内容，
 * 这样加新角色就不用改引擎。但内容必须是 JSON 值：`learn` 会原样落进
 * 对局日志，而日志载荷要过协议的 `z.json()`（见 `domain/json.ts`）。
 */
export interface LearnQuery {
  readonly type: string;
  readonly [key: string]: JsonValue;
}

/** 信息出口的可选裁定；状态层在同一出口换成假信息问题。 */
export interface LearnOptions {
  readonly question?: FreeformQuestion<LearnQuery>;
  readonly deception?: {
    readonly type: 'pairInformation';
    readonly team: Team;
    readonly noneType: string;
    readonly exclude: readonly number[];
  };
}

export interface ChoosePlayerOptions {
  readonly prompt: string;
  readonly candidates: readonly PlayerRef[];
}

export interface ChoosePlayersOptions extends ChoosePlayerOptions {
  readonly count: number;
}

export interface ChooseRoleOptions {
  readonly prompt: string;
  readonly candidates: readonly Role[];
}

/**
 * 玩家做能力选择的操作面。
 *
 * 醉/毒不拦这一层：拥有者仍会做完看似正常的选择（侍女照样选两名玩家），
 * 只是能力随后不生效（Architecture.md §7）。玩家不会从"没被要求选择"
 * 察觉自己病了。
 */
export interface ChooseContext {
  player(
    options: ChoosePlayerOptions & { readonly optional: true },
  ): Promise<PlayerRef | undefined>;
  player(options: ChoosePlayerOptions): Promise<PlayerRef>;
  players(
    options: ChoosePlayersOptions & { readonly optional: true },
  ): Promise<readonly PlayerRef[] | undefined>;
  players(options: ChoosePlayersOptions): Promise<readonly PlayerRef[]>;
  role(
    options: ChooseRoleOptions & { readonly optional: true },
  ): Promise<Role | undefined>;
  role(options: ChooseRoleOptions): Promise<Role>;
}

export interface KillOptions {
  /**
   * 额外的死亡标签。是谁动的手，宿主默认标成提交者自己。
   * 比如处决致死，就这样请求：`kill(target, { tags: ['execution'] })`。
   */
  readonly tags?: readonly DeathTag[];

  /**
   * 覆盖这次死亡的来源座位。默认由宿主填 `ctx.self.seat`；
   * 代死/转嫁类能力（镇长）要把死亡仍归因于原来源时，显式传原意图的
   * `sourceSeat`。不给 null 的入口——「没有玩家来源」只属于引擎/说书人
   * 直接下刀那条路。
   */
  readonly sourceSeat?: number;
}

/**
 * 插件往对局行动日志写入时的可见范围（Logging.md §2.4）。默认 'self'——
 * 宿主映射为 `{ scope: 'player', seat: ctx.self.seat }`；要公开必须显式
 * 声明，公开载荷不得携带超出桌面公共信息的内容。
 */
export type PluginLogScope = 'self' | 'public' | 'storyteller';

/**
 * `ctx.log` 的载荷：判别符 + JSON 值字段表，整条原样落进日志的 `data`。
 * `type` 须匹配 `LOG_TYPE_PATTERN`（与 protocol 的 `gameLogTypeSchema` 同一
 * 字符集），否则 `appendLogEntry` 在写入处抛 `LogEntryError`。
 */
export type PluginLogPayload = { readonly type: string; readonly [key: string]: JsonValue };

export interface PluginContext {
  readonly self: SelfPlayerRef;
  /**
   * 所有玩家，按座位排，死人也算在内。`alive` 是权威生死，不套登记谎
   * （僵王式"登记成死"只走 `query.status`）；状态修饰层的假动词靠它判断
   * 座位是否存在、目标是否已死。
   */
  readonly players: readonly PlayerRef[];
  readonly query: QueryContext;
  /** 说书人服务（ports/storyteller.ts）：插件经 decide() 显式让出裁定权。 */
  readonly storyteller: Storyteller;
  readonly random: RandomSource;
  readonly state: PluginState;
  /**
   * 房间层在开局前定下的本座准备期选择（`setup.requirements` 的值）。
   * 只读本座；没有预选时为空对象，由 `onSetup` 回退到说书人现场提问。
   */
  readonly setup: {
    readonly choices: Readonly<Record<string, RoleId>>;
  };
  readonly choose: ChooseContext;
  /**
   * 今晚调度表的实时遥控器：能插动作，也能压掉还没跑的动作。
   *
   * 醉/毒时三个操作都是空操作：调度的增删补同样是能力效果，能力不生效
   * 就不能让别人的行动被压掉或补回来（Architecture.md §7）。
   */
  readonly night: NightControl;

  learn(info: LearnQuery, options?: LearnOptions): Promise<void>;
  /** 开局认知/互认通知，按目标私密送达；不属于会被醉毒篡改的能力输出。 */
  tell(target: PlayerRef, info: LearnQuery): Promise<void>;
  /**
   * 往对局行动日志写一条（Logging.md §2.4）。默认只有本人（和说书人）
   * 看得到；要公开必须显式声明，公开载荷不得携带超出桌面公共信息的内容。
   *
   * 插件不能指定别人的座位：API 形状上就不给越权入口，记录一律以行动者
   * 本人身份落账。信任模型与 `kill` 一致（第一方插件可信），但约束写进
   * 形状而不是口头约定。`Promise<void>` 与上下文其他动词一致；追加是内存
   * 操作，返回即刻已落账。醉酒/中毒的状态修饰层不拦截 `log`——`log` 不是
   * 能力输出，是行动记录：玩家"以为自己做了"，日志记下的恰是行动者视角
   * 的事实；没发生的副作用（静默失败的 `kill`）自然不会有结果条目。
   *
   * 载荷字段必须是 JSON 值（`PluginLogPayload`）：条目会随投影离开服务端，
   * protocol 按 `z.json()` 校验。
   */
  log(payload: PluginLogPayload, scope?: PluginLogScope): Promise<void>;

  kill(target: PlayerRef, options?: KillOptions): Promise<DeathOutcome>;

  /**
   * 把一名已死亡的玩家复活。目标本来就活着时当无事发生。
   *
   * 夜晚里复活后，宿主会经 `ctx.night.awaken` 把目标今晚还没到的角色
   * 动作补回行动表；时段已经过去就当晚不补，从下一晚起正常行动。
   */
  revive(target: PlayerRef): Promise<void>;

  /**
   * 把一名玩家换成另一个角色（Architecture.md §4「换角色的宿主入口」）。
   *
   * 宿主经 `changePlayerRole` 落实：先用旧角色的上下文跑旧插件的
   * `onAbilityLost`（`reason: 'roleChange'`），再改写 `Player.role`，
   * 最后在夜晚里按新角色补排今晚还没到的行动。按座位一份的插件状态
   * 沿用，不随角色重开（Architecture.md §11-2）。
   *
   * 谁有资格换、换成什么由调用方插件自己判断（信任模型与 `kill` 一致）。
   * 空座位与未注册的角色照常抛 `RoleChangeError`；醉/毒拥有者的这次换角
   * 由状态修饰层静默吞掉，机械失败仍上抛。
   */
  changeRole(target: PlayerRef, role: RoleId): Promise<void>;

  /**
   * 给目标下一层病（醉酒/中毒）。病名从下手那一刻自己的阵营推出来
   * （好人下的是醉酒，坏人下的是中毒），层上记的也是自己的座位 ——
   * "谁下谁摘"。返回的层就是解除时的 handle：连同 target 一起记进
   * 自己的 `state`，之后解除全靠这份记录。
   *
   * 醉/毒时由状态修饰层静默吞掉：返回的假层形状合法但不在任何人的
   * 层栈里，插件不需要自己判断（Architecture.md §7）。
   */
  applyMalady(target: PlayerRef): Promise<MaladyLayer>;

  /**
   * 摘掉自己下的某一层。摘到别人下的层抛 `MaladyReleaseError`；
   * 自己的层已经不在了（重复解除、目标对不上）就当没动。
   * 死亡时的清理契约：谁下了病，谁就在自己的 `onDeath` 里把记下的
   * (target, handle) 逐个摘干净 —— 层不会自己消失，core 也不替你扫场。
   * 永久性病层是例外（酒鬼的醉属于身份，只在换角色时解除）。
   *
   * 这条不受醉/毒影响：它是层的时长与清理记账，不是能力效果 —— 拦掉它，
   * 醉着死掉的施加者就永远摘不掉自己的层（Architecture.md §7）。
   */
  releaseMalady(target: PlayerRef, handle: MaladyLayer): Promise<void>;

  /**
   * 净化：清掉目标身上这种病的所有层，谁下的都算；不带病名就整个清空。
   * 净化类保护技能用 —— 清的是别人的手笔，不设归属门槛。
   *
   * 醉/毒时由状态修饰层静默吞掉：净化的能力没生效，层原样留着。
   */
  purify(target: PlayerRef, malady?: Malady): Promise<void>;
}
