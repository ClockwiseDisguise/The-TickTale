import {recordGameEvent} from '../journal/index.js';
import { findPlayer } from '../domain/game-state.js';
import type { GameState } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import type { RoleId } from '../domain/role.js';
import type { PluginContext } from '../plugin/plugin-context.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import { advanceAbilityInstance } from '../status/effect-runtime.js';

/** 对没人坐的座位换角色时抛出。 */
export class RoleChangeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RoleChangeError';
  }
}

export interface RoleChangeDeps {
  readonly registry: CharacterRegistry;
  /**
   * 为一名玩家建出完整的 `PluginContext`，与夜晚 / 白天 / 死亡结算的构建器
   * 同型。旧角色的 `onAbilityLost` 必须在角色改掉之前跑，所以这里读到的
   * `player.role` 仍是旧角色 —— 只有构建器按当前记录拼上下文，旧插件才能
   * 拿到自己的角色与按座位一份的插件状态（Architecture.md §11-2，换角沿用
   * 同一个容器）。
   *
   * 交付真实上下文；保留旧能力 identity，让失效钩子按来源结束旧效果。
   */
  readonly buildContext: (player: Player) => PluginContext | Promise<PluginContext>;
}

export interface RoleChangeOptions {
  readonly getActionId?: () => string | undefined;
  /**
   * 新角色写进 `Player.role` 之后回调。夜晚里宿主把它接到
   * `NightScheduler.rescheduleAfterRoleChange`：旧角色那条待跑的动作此时
   * 已经对不上这个人了，新角色的时段还没过的话要补一条。
   */
  readonly onRoleChanged?: (seat: number, previousRole: RoleId, nextRole: RoleId) => void;
}

/**
 * 局中换角色的唯一宿主入口（Architecture.md §4）。
 *
 * 顺序是刻意的：
 * 1. 用**旧角色**的上下文调用旧插件的 `onAbilityLost`（`reason: 'roleChange'`）。
 *    旧角色马上就不再被调度、不再收白天事件 / 死亡触发、也不再回答被动状态
 *    询问，留在场上的病层、保护、登记只能在这里自己收掉。
 * 2. 改写 `Player.role`。之后所有按当前角色查表的分发自动落到新角色，
 *    不需要再动任何订阅表。
 * 3. 回调宿主，夜晚里据此重排这个座位的行动。
 *
 * 直接给 `Player.role` 赋值会跳过第 1 步 —— 宿主必须经这个入口换角色。
 * 同一个角色重复写入不是"换角色"：不触发失效钩子，也不回调。
 *
 * 钩子清理应当幂等：死者已经经死亡管道跑过一次 `onAbilityLost`，之后若
 * 角色再被换掉，这个入口仍会再调一次。
 */
export async function changePlayerRole(
  state: GameState,
  deps: RoleChangeDeps,
  seat: number,
  nextRole: RoleId,
  options: RoleChangeOptions = {},
): Promise<void> {
  const player = findPlayer(state, seat);
  if (!player) {
    throw new RoleChangeError(`no player occupies seat ${seat}`);
  }

  const previousRole = player.role;
  if (previousRole === nextRole) {
    return;
  }

  const lost = deps.registry.get(previousRole)?.hooks.onAbilityLost;
  if (lost) {
    await lost(
      await deps.buildContext(player),
      { reason: 'roleChange' },
    );
  }

  player.role = nextRole;
  const actionId = options.getActionId?.();
      recordGameEvent(state,{...(actionId ? {actionId} : {}),audience:{kind:'truth'},event:{type:'identity.changed',seat,before:previousRole,after:nextRole}});
  advanceAbilityInstance(player);
  options.onRoleChanged?.(player.seat, previousRole, nextRole);
}
