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

/** 说书人能给某个玩家挑的一种登记结果。 */
export interface RegistrationOption {
  readonly role?: RoleId;
  readonly team?: Team;
  readonly alignment?: Alignment;
}

export interface QueryContext {
  perceive(player: PlayerRef): Promise<PerceivedPlayer>;
  /**
   * 座位背后的真实记录，什么登记规则都不套 —— 也就是 `perceive` 的"真相版"。
   *
   * 角色文案里的条件（比如"如果是恶魔"）由调用方插件拿它来判断；
   * 不过醉酒/中毒那层包装（Architecture.md §7）照样可能把它拦住。
   */
  truePerceive(player: PlayerRef): Promise<TruePlayer>;
  /**
   * 某个能力眼里这个座位是什么状态：活着 / 醉 / 中毒，取的是"登记后"的结果，
   * 不一定等于记录里存的 —— 宿主会把查询转给被查玩家自己的角色插件
   * （hooks.onStatusQuery），由它来回答，而不是直接给真相。
   *
   * 询问者自己醉了或中了毒，看到的结果还会不会被再糊一层，那是状态包装层
   * 的事（Architecture.md §7）。
   *
   * 查自己走的也是这条路：拿到的是"经由自己应答者"的登记视图，绝不是什么
   * 特权真相 —— 故意不单开一个"查自己"的通道。
   */
  status(player: PlayerRef): Promise<PlayerStatus>;
  /**
   * 座位背后的真实状态，什么登记规则都不套 —— 也就是 `status` 的"真相版"，
   * 跟说书人视图投影用的是同一个来源（`statusOf`）。
   *
   * 给那些确实需要真相的第一方插件用；不过醉酒/中毒那层包装照样可能把它
   * 拦住。至于"自己的真相"，不提供：`ctx.self` 故意不带病状态
   * （Architecture.md §7，三种受众）。
   */
  trueStatus(player: PlayerRef): Promise<PlayerStatus>;
  candidates(filter?: CandidateFilter): Promise<readonly PlayerRef[]>;
}
