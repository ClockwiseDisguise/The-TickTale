import type { PluginContext } from '../plugin/plugin-context.js';

/**
 * 夜晚动作跑起来时拿到的上下文：插件自己的 `PluginContext`，再补上"今晚"这件事。
 * 补的这部分，是宿主在建这条调度时照着真实状态算出来的。
 *
 * 宿主会给每个调度项（`ScheduledAction.run`）单独建一个 `NightContext`，
 * 绑在这个项的拥有者和角色上。所以玩家半夜换了角色，会用新角色再建一个
 * 上下文动一次；插件状态仍是同一份按座位的容器，只是 `ctx.self` 换成新角色
 * （Architecture.md §11-2）。
 *
 * 通过 `NightControl.insert` 加进来的动作，用的是插入者自己的
 * `NightContext`，保持私有状态、行动归属与真实能力来源一致。
 *
 * 上下文向可信角色插件提供真实状态和真实操作。角色自行读取 impairment 与
 * `ability.mode`，决定是否产生效果、如何提供信息；宿主不会伪造操作结果。
 */
export interface NightContext extends PluginContext {
  /**
   * 这是第几夜，从 1 开始数：首夜是 1，下一夜是 2，以此类推。
   * 宿主照着真实时钟算出来（夜晚时 `dayNumber` 从 0 开始数）。
   *
   * 判断首夜就看 `nightNumber === 1`。宿主也是用同一个条件来决定：
   * 派发 `onFirstNight` 还是 `onNight`、读 `firstNightOrder` 还是 `order`。
   * 但通过 `NightControl.insert` 插进来的动作没这个区分，只能自己读这个字段。
   *
   * 像"每三个夜晚一次"这种能力文案，直接拿它算就行。
   */
  readonly nightNumber: number;
}
