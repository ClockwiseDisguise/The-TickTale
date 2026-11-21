import { learnInformation } from '../ability/ability.js';
import type { Alignment, GameInformation, NightContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
/** 厨师看到的信息：相邻邪恶玩家有多少对。 */
export type EvilNeighborPairsInfo = Extract<GameInformation, {
  type: 'evilNeighborPairs';
}>;
/**
* 按座位环数相邻的邪恶对数。开局至少 5 人，环上每条相邻边只被数一次。
*/
export function countAdjacentEvilPairs(alignments: readonly Alignment[]): number {
  let pairs = 0;
  for (let index = 0; index < alignments.length; index += 1) {
    const next = (index + 1) % alignments.length;
    if (alignments[index] === 'evil' && alignments[next] === 'evil') {
      pairs += 1;
    }
  }
  return pairs;
}
async function learnEvilNeighborPairs(ctx: NightContext): Promise<void> {
  return ctx.action.run('information', async () => {
    const alignments: Alignment[] = [];
    for (const player of ctx.players) {
      alignments.push((await ctx.registration.identity(player, 'alignment', 'evilPairCount')).alignment);
    }
    await learnInformation(ctx, {
      type: 'evilNeighborPairs',
      count: countAdjacentEvilPairs(alignments),
    }, {
      consideredSeats: ctx.players.map(p => p.seat)
    });
  });
}
/** 厨师：首夜得知相邻邪恶玩家的对数，按登记阵营计数。 */
export const chef = defineCharacter('chef', '厨师', {
  team: 'townsfolk',
  firstNightOrder: 132,
  hooks: {
    onFirstNight: learnEvilNeighborPairs,
  },  
});
