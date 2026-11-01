import type { GameId, RoomId } from '../domain/ids.js';

/**
 * Id 都是外面注入进来的，绝不从环境随机数或时钟里取 —— 核心层必须可复现、
 * 可重放（ProjectStructure.md §1、§15-8）。组合根绑定真实实现：游戏 id 可以是
 * UUID 一类随机串，房号必须产出 100000–999999 的六位数字（房间层会校验）；
 * 测试里绑的是 `@ticktale/core/testing` 那个顺序桩。
 *
 * 实现发出去的每个 id 都会在实体创建事件里记一次；之后重放直接复用这些值，
 * 绝不会重新生成。
 *
 * 故意不提供 `playerId()`：局内身份就是座位号，压根不用生成
 * （ProjectStructure.md §15 约束 9）；账号 id 则诞生在
 * `packages/accounts`，核心层从不拿它们推游戏真相。
 */
export interface IdGenerator {
  /** 建游戏时调用；记在"游戏开始"事件里。 */
  gameId(): GameId;
  /** 房间层建房间时调用。 */
  roomId(): RoomId;
}
