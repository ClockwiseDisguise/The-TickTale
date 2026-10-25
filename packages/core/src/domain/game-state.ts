import type { GameId } from './ids.js';
import type { Phase } from './phase.js';
import type { Player } from './player.js';
import type { GameLog } from '../log/game-log.js';

/**
 * 一局游戏的"真账本"，只有服务端拿着。
 *
 * 这里写的都是真的。任何要离开服务端、或者要交给插件的东西，都不能直接
 * 从这里拿，得先过一道视图投影或感知层（Architecture.md §8），免得把
 * 真角色漏出去。
 *
 * 引擎改它的时候走的是房间那条串行命令队列，同一局永远只有一个写入者
 * （ProjectStructure.md §15），所以不用操心并发。
 */
export interface GameState {
  readonly gameId: GameId;
  /** 所有入座的玩家，按座位排好，死人也留在里面。 */
  readonly players: Player[];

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
   * 对局行动日志（Logging.md §2）：游戏里"谁做了什么、谁得知了什么"的
   * 叙事，由引擎与角色插件主动写入，按查看者裁剪后才经投影离开服务端。
   * 追加是唯一合法写法（`appendLogEntry` 唯一入口）；对局结束封卷
   * （`sealLog`）后对一切查看者放行全部条目。
   */
  readonly log: GameLog;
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
