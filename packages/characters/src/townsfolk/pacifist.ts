import type { DeathIntent, PluginContext } from '@ticktale/core';
import { impaired, playerRef } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';

async function preventExecutionDeath(ctx: PluginContext, intent: DeathIntent): Promise<boolean> {
  if (!ctx.self.alive || !Boolean(ctx.ability.active ?? true) || impaired(ctx) || !intent.tags.includes('execution')) return false;
  const target = ctx.players.find(player => player.seat === intent.target.seat);
  if (!target?.alive) return false;
  const identity = await ctx.registration.identity(target, 'alignment');
  if (identity.alignment !== 'good' || impaired(ctx) || !ctx.self.alive || !Boolean(ctx.ability.active ?? true)) return false;
  return ctx.action.run('preventExecutionDeath', async () => {
    const selected = await ctx.storyteller.decide({
      type: 'choosePlayer',
      prompt: '和平主义者：可以选择这名被处决的善良玩家使其免死，也可以不选，让处决正常结算',
      candidates: [playerRef(target)],
      count: { min: 0, max: 1 },
    });
    const protectedTarget = selected.length === 1 && !impaired(ctx) && ctx.self.alive && Boolean(ctx.ability.active ?? true);
    ctx.action.resolve({ outcome: protectedTarget ? 'effective' : 'noChange', targetSeat: target.seat });
    return protectedTarget;
  });
}

/** 只在真正的处决死亡结算时裁定，预览与穿透死亡由宿主跳过本钩子。 */
export const pacifist = defineCharacter('pacifist', '和平主义者', {
  team: 'townsfolk',
  hooks: { onPreventDeath: preventExecutionDeath },
});
