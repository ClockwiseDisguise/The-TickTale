import type { PluginContext } from '@ticktale/core';
import { impaired, playerRef } from './ability.js';

/** A one-way change. Only an actual change entitles this seat to a receipt. */
export async function turnEvil(ctx: PluginContext, seat: number) {
  const player = ctx.players.find(p => p.seat === seat);
  if (!player || player.alignment === 'evil' || impaired(ctx) || !ctx.ability.active) return;
  await ctx.action.run('turnEvil', async () => {
    if (await ctx.interceptInfluence?.([playerRef(player)])) return;
    await ctx.changeAlignment(playerRef(player), 'evil');
    const changed = ctx.players.find(p => p.seat === seat)?.alignment === 'evil';
    if (changed) await ctx.informPlayer(playerRef(player), { type:'alignment', alignment:'evil' });
    ctx.action.resolve({outcome: changed ? 'effective' : 'noChange', targetSeat:seat});
  });
}
