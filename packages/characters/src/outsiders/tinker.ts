import type { NightContext } from '@ticktale/core';
import { impaired, playerRef } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';

/**
* 修补匠没有玩家自己的选择：说书人随时可以让他死亡。夜间槽位给说书人
* 一个固定的确认入口；白天/任意时刻仍可用说书人的直接击杀命令。
*/
async function maybeDie(ctx: NightContext): Promise<void> {
  if (!ctx.self.alive || impaired(ctx))
    return;
  return ctx.action.run('death', async () => {
    const [target] = await ctx.storyteller.decide({
      type: 'choosePlayer',
      prompt: '修补匠：是否让修补匠死亡？选择他执行死亡，或留空不执行',
      candidates: [playerRef(ctx.self)],
      count: {
        min: 0, max: 1
      },
    });
    if (!target) {
      ctx.action.resolve({
        outcome: 'noChange', targetSeat: ctx.self.seat
      });
      return;
    }
    const result = await ctx.kill(playerRef(ctx.self));
    ctx.action.resolve({
      outcome: result.actuallyDied.some(player => player.seat === ctx.self.seat) ? 'effective' : 'noChange',
      targetSeat: ctx.self.seat,
    });
  });
}

/** 修补匠：你随时可能死亡。 */
export const tinker = defineCharacter('tinker', '修补匠', {
  team: 'outsider',
  order: 216,
  hooks: {
    onNight: maybeDie,
  },
});
