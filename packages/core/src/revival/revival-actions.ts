import { findPlayer } from '../domain/game-state.js';
import type { GameState } from '../domain/game-state.js';
import { recordGameEvent } from '../journal/index.js';
import type { PlayerRef } from '../domain/player-ref.js';
import { applyRevival } from './apply-revival.js';

/** 对没人坐的座位提交复活时抛出。 */
export class RevivalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RevivalError';
  }
}

export interface RevivalActionOptions {
  readonly getActionId?: () => string | undefined;
  /**
   * 真正完成复活后回调，参数是座位号；目标本来就活着时不回调。
   *
   * 夜晚里宿主把它接到 `NightControl.awaken`，让复活的玩家还能赶上
   * 今晚尚未到达的行动时段 —— 已经过去的时段不补，从下一晚起正常行动。
   */
  readonly onRevived?: (seat: number) => void | Promise<void>;
}

/**
 * 插件面对"复活"的操作面，宿主拼 `PluginContext` 时用
 * `createRevivalActions` 接上 `ctx.revive`。
 */
export interface RevivalActions {
  /**
   * 把一名已死亡的玩家复活。目标本来就活着就当没动 —— 和 `kill`
   * 对已死者的空操作对称。
   *
   * 按座位号现读权威记录，`PlayerRef` 上的 `alive` 快照不参与判断。
   */
  revive(target: PlayerRef): Promise<void>;
}

/**
 * 复活没有可阻止的中间阶段，也没有连锁：一次调用就是一次权威翻面，
 * 翻完记一条说书人日志（与死亡落实同一套叙事记录）。谁有资格复活、
 * 目标是不是镇民这类条件由调用方插件自己判断（信任模型与 `kill` 一致）。
 */
export function createRevivalActions(
  state: GameState,
  options: RevivalActionOptions = {},
): RevivalActions {
  return {
    async revive(target) {
      const player = findPlayer(state, target.seat);
      if (!player) {
        throw new RevivalError(`no player occupies seat ${target.seat}`);
      }
      const wasSecret = player.registeredAlive;
      if (!applyRevival(player)) {
        return;
      }
      const actionId = options.getActionId?.();
      recordGameEvent(state, { ...(actionId ? {actionId} : {}), audience: {kind:'truth'}, event: {type:'life.changed',seat:player.seat,alive:true} });
      // Secretly dead players kept their wake slots and per-game expenditure.
      // Do not initialize the ability again, including role-specific counters.
      if (!wasSecret) await options.onRevived?.(player.seat);
    },
  };
}
