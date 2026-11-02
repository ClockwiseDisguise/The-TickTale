import type { PlayerRef } from '../perception/player-ref.js';
import type { NightAction } from '../plugin/hooks.js';

export interface NightInsertOptions {
  /** 插进来的动作排在今晚哪个时段跑。 */
  readonly order: number;
}

/**
 * 给插件用的"今晚调度表遥控器"。
 * 这些操作都只管今晚，不会留到明晚。
 *
 * 拥有者醉/毒时拿到的是空操作版本：三个方法都静默成功、什么都不做 ——
 * 调度的增删补是能力效果，能力不生效就不能改表（Architecture.md §7）。
 */
export interface NightControl {
  /**
   * 额外安排一个动作，让它在今晚稍后跑。
   *
   * 它用的是插入者自己的上下文 —— 要是换成别人的上下文，`ctx.self`
   * 就把那个人的真实角色漏出去了。
   *
   * 想插到一个已经过去的时段？宿主会直接拒绝。
   *
   * 发起者在时段到达前死亡、且角色没声明 `actsWhileDead` 时，这段行动
   * 不会执行（Architecture.md §4）。发起者中途换了角色时同理：这条条目
   * 随旧角色的能力一起作废，新角色不受影响。
   */
  insert(action: NightAction, options: NightInsertOptions): void;

  /**
   * 把目标玩家今晚还没跑的那条"角色动作"从表里删掉。
   *
   * 只删这一次，删完就两清：之后他要是换了角色，新角色的动作照常能排进去
   * （被选中的玩家也可能被别的能力再次叫醒）。通过 `insert` 加进来的动作
   * 不算在内。
   *
   * 调用时会现场查一遍表：要是压根找不到还没跑的条目（他已经动过了，
   * 或者条目已经没了），这次调用就什么都不做。
   *
   * 为什么不用传角色？因为没必要：一个座位今晚最多只有一条待跑的角色条目
   * —— 表是照当前角色重建的，半夜换角色时会先把旧条目摘掉再插新的。
   * 至于"如果是恶魔"这类角色文案条件，由调用方插件自己判断，依据是它用
   * `query.truePerceive` 看到的真相；判断过了，就把当前待跑的那条压掉。
   */
  suppress(target: PlayerRef): void;

  /**
   * 目标重新变成存活状态后（复活），按他现在的角色把今晚还没到的
   * 角色动作补回表里。
   *
   * 和 `suppress` 相反：一个是删，一个是补。时段已经过去、表已封、
   * 目标其实还死着、角色今晚没有动作，或者表里已经有一条该座位的
   * 待跑角色动作，都当没调用。
   */
  awaken(target: PlayerRef): void;
}
