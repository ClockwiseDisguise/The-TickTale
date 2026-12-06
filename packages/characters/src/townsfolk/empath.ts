import { deliverInformationPlan, registrationOutcomes } from '../ability/information-plan.js';
import type { GameInformation, NightContext, PlayerRef } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
/**
* 共情者看到的信息：左右两名存活邻居中邪恶玩家的数量。
*
* 只有计数，没有座位——邻居是谁在桌面上本来就是公开信息，角色文本也只
* 给出数量。两名邻居是同一名玩家时（场上只剩两人）会计两次。
*/
export type EvilNeighborCountInfo = Extract<GameInformation, {
  type: 'evilNeighborCount';
}>;
function nearestLiving(players: readonly PlayerRef[], selfIndex: number, step: 1 | -1): PlayerRef | undefined {
  for (let offset = 1; offset < players.length; offset += 1) {
    const index = (((selfIndex + step * offset) % players.length) + players.length) % players.length;
    const player = players[index];
    if (player?.alive)
      return player;
  }
  return undefined;
}
/**
* 按座位环取左右最近的存活邻居。场上只剩自己时返回空数组；只剩两名存活时
* 两侧会取到同一个人，这是官方规则里"邪恶邻居数可能是 2"的来源。
*/
export function livingNeighbors(players: readonly PlayerRef[], seat: number): readonly PlayerRef[] {
  const selfIndex = players.findIndex((player) => player.seat === seat);
  if (selfIndex < 0) {
    throw new Error(`共情者：座位表里没有 ${seat}`);
  }
  return [nearestLiving(players, selfIndex, 1), nearestLiving(players, selfIndex, -1)]
    .filter((player): player is PlayerRef => player !== undefined);
}
async function learnEvilNeighborCount(ctx: NightContext): Promise<void> {
  return ctx.action.run('information', async () => {
    const neighbors = livingNeighbors(ctx.players, ctx.self.seat);
    const registration = await ctx.registration.prepare(neighbors.map(player => ({ player, reading: 'alignment', purpose: 'evilNeighborCount' })));
    const evaluate = (identities: ReadonlyMap<number, { alignment: string }>): GameInformation => ({ type: 'evilNeighborCount',
      count: neighbors.filter(player => identities.get(player.seat)?.alignment === 'evil').length });
    await deliverInformationPlan(ctx, registration, { prompt: '请告知共情者左右两侧最近存活邻居中的邪恶数量：',
      outcomes: await registrationOutcomes(ctx, registration, evaluate), messages: [0, 1, 2].map(count => ({ type: 'evilNeighborCount', count })),
      actual: evaluate(new Map(registration.queries.map(query => [query.targetSeat, query.actual]))), consideredSeats: neighbors.map(player => player.seat) });
  });
}
/** 共情者：每个夜晚得知左右两名存活邻居中有几名邪恶玩家。 */
export const empath = defineCharacter('empath', '共情者', {
  team: 'townsfolk',
  firstNightOrder: 248,
  order: 248,
  hooks: {
    onFirstNight: learnEvilNeighborCount,
    onNight: learnEvilNeighborCount,
  },
});
