import type { RoleId } from '../domain/role.js';
import type { PlayerRef } from '../domain/player-ref.js';
import type { NightAction, NightResolveTrigger } from '../plugin/hooks.js';
import type { NightInsertOptions } from './night-control.js';

/**
 * 今晚调度表里的一条。
 *
 * 每晚宿主都会照着玩家当前的角色把表重铺一遍，再把 `NightControl.insert`
 * 加进来的条目并进去、把 `NightControl.suppress` 删掉的条目去掉。
 * 执行时按 `order` 从小到大跑；`order` 一样的，谁先插进来谁先跑。
 */
export interface ScheduledAction extends NightInsertOptions {
  /** Assigned by the scheduler; identical to the corresponding NightProgress id. */
  readonly id?: string;
  /** 角色自己钩子派生的条目是 `role`；`NightControl.insert` 加进来的是 `inserted`。 */
  readonly kind: 'role' | 'inserted' | 'system';
  /** 这条动作排在今晚哪个时段跑（行动值，小的先跑）。 */
  readonly order: number;
  /** 跑这个动作时，用的是谁的上下文。 */
  readonly owner: PlayerRef;
  /** 这个动作属于哪个角色。宿主按 (拥有者, 角色) 来区分插件状态。 */
  readonly role: RoleId;
  /** When present, this scheduled entry belongs to a decoupled GrantedAbility (may be seat 0). */
  readonly granted?: import('../plugin/granted-ability.js').GrantedAbility;
  /** Wake hook; absent for a role that only settles delayed effects. */
  readonly run?: NightAction;
  readonly runSystem?: (groupId: string) => Promise<void>;
  /** Own-role settlement runs at the same slot, after waking (if any). */
  readonly resolve?: NightResolveTrigger;
  /** Waking can be suppressed independently of settlement. */
  readonly wakeSuppressed?: true;
}
