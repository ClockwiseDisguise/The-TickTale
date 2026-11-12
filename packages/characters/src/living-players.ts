import type { PluginContext } from '@ticktale/core';

/**
 * 官方规则口径的存活玩家数：旅行者不占人头（fabled 本就不入座，一并排除，
 * 免得以后把外挂角色错放进座位表）。镇长的三人胜利与红唇女郎的五人门槛
 * 都按这个数计。
 *
 * 角色真相走 `truePerceive` —— 人数统计看的是座位上的真人，登记结果不参与：
 * 被当成镇民的间谍仍然是爪牙，照样算一个人。
 */
export async function countLivingPlayers(ctx: PluginContext): Promise<number> {
  let count = 0;
  for (const player of ctx.players) {
    if (!player.alive) continue;
    const truth = await ctx.query.truePerceive(player);
    if (truth.team === 'traveler' || truth.team === 'fabled') continue;
    count += 1;
  }
  return count;
}
