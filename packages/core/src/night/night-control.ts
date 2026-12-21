import type { PlayerRef } from '../domain/player-ref.js';
import type { NightAction, NightSchedulePlan } from '../plugin/hooks.js';

export interface NightInsertOptions {
  /** 插进来的动作排在今晚哪个时段跑。 */
  readonly order: number;
  /** Death reactions may be scheduled after their usual slot has passed. */
  readonly ifPassed?: 'immediate';
  /** 首夜信息步骤的说书人队列标记；不会投影给玩家。 */
  readonly setup?: {
    readonly kind: 'minionRecognition' | 'demonRecognition' | 'demonBluffs';
    readonly recipientSeats: readonly number[];
  };
}

/**
 * 给插件用的"今晚调度表遥控器"。
 * 这些操作都只管今晚，不会留到明晚。
 *
 * 始终提供真实调度操作；拥有者醉/毒时是否调用，由可信角色插件自己判断。
 */
export interface NightControl {
  /**
   * 额外安排一个动作，让它在今晚稍后跑。
   *
   * 它使用插入者自己的上下文，保持行动归属、私有记账与能力来源一致。
   *
   * 想插到一个已经过去的时段？宿主会直接拒绝。
   *
   * 发起者在时段到达前死亡、且角色没声明 `actsWhileDead` 时，这段行动
   * 不会执行（Architecture.md §4）。发起者中途换了角色时同理：这条条目
   * 随旧角色的能力一起作废，新角色不受影响。
   */
  insert(action: NightAction, options: NightInsertOptions): void;


  suppress(target: PlayerRef): void;

  /** Skip the target's pending own-role wake, retaining its delayed resolution. */
  suppressWake(target: PlayerRef, onlyRole?: string): void;

  /**
   * 目标重新变成存活状态后（复活），按他现在的角色把今晚还没到的
   * 角色动作补回表里。
   *
   * 和 `suppress` 相反：一个是删，一个是补。时段已经过去、表已封、
   * 目标其实还死着、角色今晚没有动作，或者表里已经有一条该座位的
   * 待跑角色动作，都当没调用。
   */
  awaken(target: PlayerRef, options?: { readonly revived?: boolean; readonly plans?: readonly NightSchedulePlan[] }): void;
}
