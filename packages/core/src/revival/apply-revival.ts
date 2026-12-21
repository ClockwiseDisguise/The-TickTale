import { UNLIMITED_VOTES } from '../domain/player.js';
import type { Player } from '../domain/player.js';

/**
 * 复活真值和死亡真值一样落在 `Player.alive`：这里把它翻回 true。
 *
 * 返回 false 表示目标本来就活着 —— 活人不能再复活一次，后续的日志、
 * 补排与回调也都不该发生。和 `applyDeath` 对称，除生死与票数外一概不碰：
 * 角色、阵营、病层都保持原样。可用票数跟着翻回 `UNLIMITED_VOTES`（活人一侧，
 * Architecture.md §5"死人票"），死人票的授予仍只在死亡管道一处，复活者
 * 再次死亡时自然重新置 1。
 */
export function applyRevival(target: Player): boolean {
  if (target.alive) {
    return false;
  }
  target.alive = true;
  delete target.registeredAlive;
  delete target.registeredAliveBy;
  delete target.registeredDead;
  target.votes = UNLIMITED_VOTES;
  return true;
}
