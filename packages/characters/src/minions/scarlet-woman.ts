import type { DeathEvent, PlayerRef, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { countLivingPlayers } from '../ability/living-players.js';
import { impaired } from '../ability/ability.js';
/**
* 恶魔死前至少五名玩家存活，等价于恶魔死后至少还有四名 —— 死者不计入，
* 恶魔自己死了，红唇女郎仍在存活名单里；旅行者不占人头（官方口径）。
*/
const MIN_SURVIVORS_AFTER_DEMON_DEATH = 4;
function enoughSurvivors(ctx: PluginContext): boolean {
  return countLivingPlayers(ctx) >= MIN_SURVIVORS_AFTER_DEMON_DEATH;
}
/**
* 这名红唇女郎此刻是否会接班：自己活着、死的是真恶魔、死后存活人数达标，
* 且自己没有醉/毒。
*
* 小恶魔自杀时由它先问一遍：技能有效时接任是确定的，不能让说书人改挑别的
* 爪牙。这里从可信玩家快照读取真相与状态；红唇女郎自己的钩子也显式检查
* 醉毒与模拟模式（Architecture.md §7）。
*/
export function canInheritDemon(ctx: PluginContext, candidate: PlayerRef, dead: PlayerRef): boolean {
  if (!candidate.alive)
    return false;
  if (!ctx.interactions.allowsSuccession({ dying: dead, successor: candidate }))
    return false;
  const truth = ctx.players.find(player => player.seat === dead.seat);
  if (truth?.team !== 'demon' || !enoughSurvivors(ctx) || ctx.players.some(player => player.seat !== dead.seat && player.alive && player.team === 'demon'))
    return false;
  const status = ctx.players.find(player => player.seat === candidate.seat)!.status;
  return !status.drunk && !status.poisoned;
}
/**
* 判断恶魔身份走真相通道 —— 被登记成恶魔的陌客不能接班。
*/
async function inheritDemon(ctx: PluginContext, event: DeathEvent): Promise<void> {
  if (!ctx.self.alive || impaired(ctx))
    return;
  const dead = ctx.players.find(player => player.seat === event.player.seat);
  if (!ctx.interactions.allowsSuccession({ dying: event.player, successor: ctx.self, event }))
    return;
  if (dead?.team !== 'demon' || !enoughSurvivors(ctx) || ctx.players.some(player => player.seat !== dead.seat && player.alive && player.team === 'demon'))
    return;
  await ctx.action.run('takeover', async () => {
    await ctx.changeRole(ctx.self, dead.role);
    await ctx.informPlayer(ctx.self, {
      type: 'identity', role: dead.role, alignment: ctx.self.alignment
    });
    ctx.action.resolve({
      outcome: 'effective', targetSeat: ctx.self.seat
    });
  });
}
/** 红唇女郎：恶魔死前至少有五名玩家存活时恶魔死亡，你变成这个恶魔。 */
export const scarletWoman = defineCharacter('scarlet-woman', '红唇女郎', {
  team: 'minion',
  order: 138,
  hooks: {
    onOtherDeath: inheritDemon,
  },
});
