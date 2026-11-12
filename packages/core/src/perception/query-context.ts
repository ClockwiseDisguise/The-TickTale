import type { Alignment, Team } from '../domain/alignment.js';
import type { RoleId } from '../domain/role.js';
import type { PlayerStatus } from '../domain/status.js';
import type { PerceivedPlayer, PlayerRef, TruePlayer } from './player-ref.js';

export interface CandidateFilter {
  readonly team?: Team;
  readonly alignment?: Alignment;
  readonly role?: RoleId;
  readonly exclude?: readonly number[];
  readonly includeDead?: boolean;
}

/** 说书人能给某个玩家挑的一种登记结果；字段都可选且相互独立。 */
export interface RegistrationOption {
  readonly role?: RoleId;
  readonly team?: Team;
  readonly alignment?: Alignment;
}

/**
 * 这次查询要读登记快照的哪一面。
 *
 * - `role`：角色/队伍（"他是什么角色"、"他是不是爪牙/恶魔"）。
 * - `alignment`：阵营（"他是不是邪恶"）。
 *
 * 两者分开，是因为间谍/陌客这类"可能被当作"的能力按面独立裁定：
 * 一次查询只该决定它要读的那一面，另一种维度保持真相。否则说书人在
 * 阵营查询里顺手挑了个角色，或在角色查询里顺手改了阵营，结果都会与
 * 本次查询无关地漂移。
 */
export type PerceiveReading = 'role' | 'alignment';

export interface QueryContext {
  /**
   * 当前剧本里某队伍的角色 id，按注册表顺序。只含已注册角色。
   *
   * 这是公开的剧本信息，不走登记应答链，也不暴露任何座位真相；给
   * "被当作某类角色"的裁定构造候选（例如间谍被当作镇民/外来者、
   * 陌客被当作爪牙/恶魔时，要从中点名一个具体角色）。
   */
  roles(team: Team): Promise<readonly RoleId[]>;
  /**
   * 登记结果：可能被当作其他角色/阵营。宿主把真相与这次要读的面交给被查
   * 玩家自己的角色插件（`hooks.onPerceiveQuery`），由它返回这次查询看到的
   * 快照；需要裁定就由插件问说书人。不写应答者则透传真相。
   *
   * `reading` 是"这次查询读哪一面"：`role` 查角色/队伍，`alignment` 查阵营。
   * 应答者只应改写被读的那一面——陌客/间谍的阵营与角色是两次独立裁定。
   */
  perceive(player: PlayerRef, reading: PerceiveReading): Promise<PerceivedPlayer>;
  /**
   * 座位背后的真实记录，什么登记规则都不套 —— 也就是 `perceive` 的"真相版"。
   *
   * 角色文案里的条件（比如"如果是恶魔"）由调用方插件拿它来判断。
   * 普通醉/毒不拦这条真值通道——糊弄只发生在对玩家的出口（Architecture.md
   * §8 已拍板）；拦截能力留给认知覆盖（酒鬼的妄想由修饰层维持）。
   */
  truePerceive(player: PlayerRef): Promise<TruePlayer>;
  /**
   * 某个能力眼里这个座位是什么状态：活着 / 醉 / 中毒，取的是"登记后"的结果，
   * 不一定等于记录里存的 —— 宿主会把查询转给被查玩家自己的角色插件
   * （hooks.onStatusQuery），由它来回答，而不是直接给真相。
   *
   * 这是面向提问者的信息出口：询问者自己醉了或中了毒，最终答案会被装饰器
   * 整个换成说书人生成的假值（Architecture.md §8 第 5 条，已拍板）——
   * 应答链照常运转，其结果只作说书人的参照。包括查自己：醉玩家查自己也该
   * 查出"没醉"，认知自洽由此而来。
   *
   * 查自己走的也是这条路：拿到的是"经由自己应答者"的登记视图，绝不是什么
   * 特权真相 —— 故意不单开一个"查自己"的通道。
   */
  status(player: PlayerRef): Promise<PlayerStatus>;
  /**
   * 座位背后的真实状态，什么登记规则都不套 —— 也就是 `status` 的"真相版"，
   * 跟说书人视图投影用的是同一个来源（`statusOf`）。
   *
   * 给那些确实需要真相的第一方插件用。普通醉/毒不拦它——糊弄发生在对玩家
   * 的出口（Architecture.md §8 已拍板），拦截能力留给认知覆盖。
   * 至于"自己的真相"，不提供：`ctx.self` 故意不带病状态
   * （Architecture.md §7，三种受众）。
   */
  trueStatus(player: PlayerRef): Promise<PlayerStatus>;
  candidates(filter?: CandidateFilter): Promise<readonly PlayerRef[]>;
}
