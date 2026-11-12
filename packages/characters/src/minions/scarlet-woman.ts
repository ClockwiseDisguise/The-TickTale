import type { DeathEvent, PlayerRef, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { countLivingPlayers } from '../living-players.js';

/**
 * 恶魔死前至少五名玩家存活，等价于恶魔死后至少还有四名 —— 死者不计入，
 * 恶魔自己死了，红唇女郎仍在存活名单里；旅行者不占人头（官方口径）。
 */
const MIN_SURVIVORS_AFTER_DEMON_DEATH = 4;

async function enoughSurvivors(ctx: PluginContext): Promise<boolean> {
  return (await countLivingPlayers(ctx)) >= MIN_SURVIVORS_AFTER_DEMON_DEATH;
}

/**
 * 这名红唇女郎此刻是否会接班：自己活着、死的是真恶魔、死后存活人数达标，
 * 且自己没有醉/毒。
 *
 * 小恶魔自杀时由它先问一遍：技能有效时接任是确定的，不能让说书人改挑别的
 * 爪牙。这里查的是第三方真相通道；红唇女郎自己的钩子不查自己，它的失效由
 * 状态修饰层静默吞掉（Architecture.md §7）。
 */
export async function canInheritDemon(
  ctx: PluginContext,
  candidate: PlayerRef,
  dead: PlayerRef,
): Promise<boolean> {
  if (!candidate.alive) return false;
  const truth = await ctx.query.truePerceive(dead);
  if (truth.team !== 'demon' || !(await enoughSurvivors(ctx))) return false;
  const status = await ctx.query.trueStatus(candidate);
  return !status.drunk && !status.poisoned;
}

/**
 * 判断恶魔身份走真相通道 —— 被登记成恶魔的陌客不能接班。
 */
async function inheritDemon(
  ctx: PluginContext,
  event: DeathEvent,
): Promise<void> {
  if (!ctx.self.alive) return;

  const dead = await ctx.query.truePerceive(event.player);
  if (dead.team !== 'demon' || !(await enoughSurvivors(ctx))) return;

  await ctx.changeRole(ctx.self, dead.role);
}

/** 红唇女郎：恶魔死前至少有五名玩家存活时恶魔死亡，你变成这个恶魔。 */
export const scarletWoman = defineCharacter('scarlet-woman', '红唇女郎', {
  team: 'minion',
  order: 138,
  hooks: {
    onOtherDeath: inheritDemon,
  },
});
