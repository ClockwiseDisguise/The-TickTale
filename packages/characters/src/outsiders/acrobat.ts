import { impaired, playerRef } from '../ability/ability.js';
import type { NightContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { livingNeighbors } from '../townsfolk/empath.js';

/**
* 只数存活且登记为善良的邻居；两侧可能是同一个人（场上只剩两人），
* 重复检查没有副作用。能力失效时不落刀，邻居的病层也照真相读取。
*/
async function dieBesideMalady(ctx: NightContext): Promise<void> {
  if (impaired(ctx))
    return;
  for (const neighbor of livingNeighbors(ctx.players, ctx.self.seat)) {
    const seen = await ctx.registration.identity(neighbor, 'alignment');
    if (seen.alignment !== 'good')
      continue;
    const player = ctx.players.find((candidate) => candidate.seat === neighbor.seat);
    if (!player?.status.drunk && !player?.status.poisoned)
      continue;
    return ctx.action.run('death', async () => {
      const result = await ctx.kill(playerRef(ctx.self));
      ctx.action.resolve({
        outcome: result.actuallyDied.some((dead) => dead.seat === ctx.self.seat) ? 'effective' : 'noChange',
        targetSeat: ctx.self.seat,
      });
    });
  }
}

/** 杂技演员：每个夜晚（非首夜），如果你邻近的存活善良玩家之一醉酒或中毒，你死亡。 */
export const acrobat = defineCharacter('acrobat', '杂技演员', {
  team: 'outsider',
  order: 82,
  hooks: {
    onNight: dieBesideMalady,
  },
});
