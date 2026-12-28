import type { PluginContext } from '@ticktale/core';

export const atheistId = 'atheist';
const gameFlag = 'atheist.inPlay';

export function hasAtheist(players: readonly { role: string }[]) {
  return players.some(player => player.role === atheistId);
}

/** 只从真实开局启用，失忆者、哲学家、酒鬼等借用能力或获知身份不能开启这场游戏。 */
export async function startAtheistGame(ctx: PluginContext) {
  if (ctx.self.role !== atheistId || ctx.ability.mode !== 'actual' || ctx.clock.dayNumber !== 0
    || ctx.players.some(p => p.team === 'demon' || p.team === 'minion')) return;
  await ctx.gameFlags.set(gameFlag, true);
}

export function isAtheistGame(ctx: Pick<PluginContext, 'players' | 'gameFlags'>) {
  return ctx.gameFlags.get(gameFlag) === true && hasAtheist(ctx.players);
}
