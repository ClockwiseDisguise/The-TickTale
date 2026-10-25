import type { Player } from '../domain/player.js';

/**
 * 复活真值和死亡真值一样落在 `Player.alive`：这里把它翻回 true。
 *
 * 返回 false 表示目标本来就活着 —— 活人不能再复活一次，后续的日志、
 * 补排与回调也都不该发生。和 `applyDeath` 对称，除生死外一概不碰：
 * 角色、阵营、病层都保持原样。
 */
export function applyRevival(target: Player): boolean {
  if (target.alive) {
    return false;
  }
  target.alive = true;
  return true;
}
