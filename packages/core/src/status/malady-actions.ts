import { findPlayer } from '../domain/game-state.js';
import type { GameState } from '../domain/game-state.js';
import type { PlayerRef } from '../perception/player-ref.js';
import type { SelfPlayerRef } from '../plugin/plugin-context.js';
import type { Malady, MaladyLayer } from '../domain/status.js';
import { applyMalady, clearMaladies, removeMalady } from '../domain/status.js';
import { StatusQueryError } from './status-resolver.js';

/** 解除不属于自己下的层时抛出。 */
export class MaladyReleaseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MaladyReleaseError';
  }
}

/**
 * 插件面对"病"（醉酒/中毒）的操作面，宿主拼 `PluginContext` 时用
 * `createMaladyActions` 接上。
 */
export interface MaladyActions {
  /**
   * 给目标下一层病：好人下的是醉酒，坏人下的是中毒，病名从下手那一刻的
   * 阵营推出来。返回的层就是解除时的 handle —— 连同 target 一起记进插件
   * 自己的状态，之后解除全靠这份记录。
   */
  applyMalady(target: PlayerRef): Promise<MaladyLayer>;

  /**
   * 摘掉自己下的某一层。摘到别人下的层（applierSeat 对不上）抛
   * `MaladyReleaseError`；自己的层已经不在了（重复解除、目标对不上）
   * 就当没动。
   */
  releaseMalady(target: PlayerRef, handle: MaladyLayer): Promise<void>;

  /**
   * 净化：清掉目标身上这种病的所有层，谁下的都算；不带病名就整个清空。
   * 净化类能力清的是别人的手笔，所以不设归属门槛。
   */
  purify(target: PlayerRef, malady?: Malady): Promise<void>;
}

/**
 * 拼出某个玩家（插件视角的 `self`）对病状态的操作。
 *
 * 归属规则是"谁下谁摘"：插件下的层一律记自己的座位和施加那一刻的阵营
 * 快照；下给了谁也由插件自己记（`ctx.state` 里存下 target + handle），
 * 时间型时限在自己钩子里摘、能力失效时在自己的 `onAbilityLost` 里逐个摘
 * 干净 —— 死亡由死亡管道自动调用，换角色由 `changePlayerRole` 在让位前
 * 调用，core 不替插件全场扫描。`applierSeat: null` 是说书人代施的宿主专用
 * 路径 —— 插件想下"施加者死了还得接着生效"的病（心上人被杀那一类），
 * 让宿主去下，时长也归宿主管，不然死了的插件再没机会摘它。
 *
 * 信任模型和 `kill` 一致：第一方插件代码是可信的（Architecture.md §8），
 * 动作本身不做能力资格审查。
 */
export function createMaladyActions(
  state: GameState,
  self: SelfPlayerRef,
): MaladyActions {
  function findOccupied(target: PlayerRef) {
    const player = findPlayer(state, target.seat);
    if (!player) {
      throw new StatusQueryError(`no player occupies seat ${target.seat}`);
    }
    return player;
  }

  return {
    async applyMalady(target) {
      const player = findOccupied(target);
      return applyMalady(player, {
        applierSeat: self.seat,
        applierAlignment: self.alignment,
      });
    },

    async releaseMalady(target, handle) {
      if (handle.applierSeat !== self.seat) {
        throw new MaladyReleaseError(
          `malady layer was applied by seat ${String(handle.applierSeat)}, not ${self.seat}`,
        );
      }
      removeMalady(findOccupied(target), handle);
    },

    async purify(target, malady) {
      clearMaladies(findOccupied(target), malady);
    },
  };
}
