import type { DeathOutcome } from '../death/death-outcome.js';
import type { DeathTag } from '../death/death-intent.js';
import type { Alignment, Team } from '../domain/alignment.js';
import type { JsonValue } from '../domain/json.js';
import type { PlayerStatus } from '../domain/status.js';
import type { Role, RoleId } from '../domain/role.js';
import type { NightControl } from '../night/night-control.js';
import type { PlayerRef } from '../domain/player-ref.js';
import type { RegistrationContext } from '../registration/registration-context.js';
import type { RandomSource } from '../ports/random-source.js';
import type { Storyteller } from '../ports/storyteller.js';
import type { DeepReadonly, PluginState } from './plugin-state.js';
import type { AbilityInstanceId, EffectReader, PluginUpdateDraft } from '../status/status-effects.js';

/** Trusted code reads the owner's true identity and status, never player perception. */
export type SelfPlayerRef = PlayerRef & {
  readonly role: RoleId;
  readonly team: Team;
  readonly alignment: Alignment;
  readonly status: PlayerStatus;
};

/** Immutable truthful snapshot for trusted character code, never a player DTO. */
export type PluginPlayer = SelfPlayerRef;

export interface PluginAbility {
  readonly instanceId: AbilityInstanceId;
  readonly role: RoleId;
  readonly mode: 'actual' | 'simulated';
}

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
 * 宿主照常提供选择操作；角色根据真实状态决定是否要求选择，以及如何处理
 * 醉酒、中毒或模拟能力的后续效果。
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

export interface PluginContext<S extends PluginState = PluginState> {
  readonly self: SelfPlayerRef;
  /** Fresh immutable truthful snapshots, including dead players, in seat order. */
  readonly players: readonly PluginPlayer[];
  readonly ability: PluginAbility;
  /** Rebind real operations to a simulated ability and nested private memory. */
  simulate(role: RoleId, statePath: readonly string[]): PluginContext;
  readonly effects: EffectReader;
  /** Read-only passive protection assessment; redirects and final outcomes remain pending. */
  readonly preview: {
    effect(target: PlayerRef, kind: 'drunk' | 'poisoned'): { readonly protected: boolean };
    death(target: PlayerRef, options?: KillOptions): Promise<{ readonly protected: boolean }>;
  };
  readonly scriptRoles: readonly { readonly id: RoleId; readonly team: Team }[];
  /**
   * Commit private memory and effects atomically with a synchronous callback.
   * The outermost update waits for reactions. Within a status reaction, a nested
   * update commits immediately and its notifications queue until the observer returns.
   * Harmful effects retain trusted ability provenance and are checked against
   * synchronous passive protection before activation and after the edit.
   */
  update(edit: (draft: PluginUpdateDraft<S>) => void): Promise<void>;
  /** Explicit registration queries; truthful reads use self and players. */
  readonly registration: RegistrationContext;
  /** 说书人服务（ports/storyteller.ts）：插件经 decide() 显式让出裁定权。 */
  readonly storyteller: Storyteller;
  readonly random: RandomSource;
  readonly state: DeepReadonly<S>;
  /**
   * 房间层在开局前定下的本座准备期选择（`setup.requirements` 的值）。
   * 只读本座；没有预选时为空对象，由 `onSetup` 回退到说书人现场提问。
   */
  readonly setup: {
    readonly choices: Readonly<Record<string, RoleId>>;
  };
  readonly choose: ChooseContext;
  /** Real night scheduling operations; characters explicitly enforce impairment. */
  readonly night: NightControl;

  learn(info: LearnQuery): Promise<void>;
  /** 开局认知/互认通知，按目标私密送达；不属于会被醉毒篡改的能力输出。 */
  tell(target: PlayerRef, info: LearnQuery): Promise<void>;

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
   * 空座位与未注册的角色照常抛 `RoleChangeError`；插件自己判断能力是否生效。
   */
  changeRole(target: PlayerRef, role: RoleId): Promise<void>;

}
