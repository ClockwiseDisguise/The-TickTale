import type { Alignment, Team } from '../domain/alignment.js';
import type { RoleId } from '../domain/role.js';

/**
 * 交给插件和白天事件用的"不带真相"的引用。
 *
 * 座位号就是局内身份：开局定死、永不重排
 * （ProjectStructure.md §15 约束 9），所以整局游戏里这些引用一直好使。
 * 座位背后坐的是谁，归房间层的账号↔座位绑定管，永远不进核心层。
 */
export interface PlayerRef {
  readonly seat: number;
  readonly alive: boolean;
}

/**
 * 某个能力"看到"的登记结果。
 * 角色、队伍、阵营都可能跟真相不一样（隐士、间谍、红鲱鱼……这些本来就是
 * 规则的一部分）。三个维度相互独立：消费方直接读对应字段，不要从 `role`
 * 反推队伍。
 */
export interface PerceivedPlayer {
  readonly seat: number;
  readonly role: RoleId;
  readonly team: Team;
  readonly alignment: Alignment;
}

/**
 * 座位背后的真实记录 —— 角色、队伍、阵营跟状态和注册表里一模一样，
 * 什么登记规则都不套。
 *
 * 它是 `PerceivedPlayer` 的"真相版"：官方插件自己判断角色文案
 * （比如"如果是恶魔"）时读它；而 `perceive` 那条路照旧会说谎，
 * 因为那些谎本身就是规则的一部分。
 */
export interface TruePlayer {
  readonly seat: number;
  readonly role: RoleId;
  readonly team: Team;
  readonly alignment: Alignment;
}
