import { deliverInformationPlan, registrationOutcomes } from '../ability/information-plan.js';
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
    const registration = await ctx.registration.prepare(ctx.players.map(player => ({ player, reading: 'alignment', purpose: 'evilPairCount' })));
    const evaluate = (identities: ReadonlyMap<number, { alignment: Alignment }>): GameInformation => ({ type: 'evilNeighborPairs',
      count: countAdjacentEvilPairs(ctx.players.map(player => identities.get(player.seat)!.alignment)) });
    await deliverInformationPlan(ctx, registration, { prompt: '请告知厨师相邻邪恶玩家的对数：', outcomes: await registrationOutcomes(ctx, registration, evaluate),
      messages: Array.from({ length: ctx.players.length + 1 }, (_, count) => ({ type: 'evilNeighborPairs', count })),
      actual: evaluate(new Map(registration.queries.map(query => [query.targetSeat, query.actual]))), consideredSeats: ctx.players.map(player => player.seat) });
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
