import type {InteractionRule, PluginContext} from '@ticktale/core';
import {getInteractionDescription} from '@ticktale/content/interaction-rules';
const key = 'interaction.scarlet-woman-al-hadikhia';
export async function reconcileMortician(ctx: PluginContext): Promise<void> {
  const seats = ctx.gameFlags.get('rulianshi.alhadikhia') as number[] | undefined;
  if (!seats?.length) return;
  for (const seat of seats) {
    const alive = ctx.players.filter(p => p.alive && p.role === 'alhadikhia');
    const player = alive.find(p => p.seat === seat);
    if (!player || alive.length < 2) continue;
    const identity = (await ctx.changeRoles([{ seat, nextRole: 'rulianshi', alignment: 'evil' }])).get(seat);
    if (identity) await ctx.informPlayer(player, { type: 'identity', ...identity });
  }
}
export async function reconcileScarletAlHadikhia(ctx: PluginContext): Promise<void> {
  await reconcileMortician(ctx);
  const successors = ctx.gameFlags.get(key) as number[] | undefined;
  if (!successors?.length || ctx.demons().filter(p => p.alive).length < 2) return;
  for (const seat of successors) {
    const player = ctx.players.find(p => p.seat === seat);
    if (player?.alive && player.role === 'alhadikhia') {
      const identity = await ctx.changeRole(player, 'scarlet-woman');
      if (identity) await ctx.informPlayer(player, {type: 'identity', ...identity});
    }
  }
}
export const scarletWomanAlHadikhia: InteractionRule = {...getInteractionDescription('scarlet-woman-al-hadikhia'), hooks: {
  onRoleChanged: async (ctx, event) => {
    const seats = ctx.gameFlags.get(key) as number[] | undefined ?? [];
    if (event.before === 'scarlet-woman' && event.after === 'alhadikhia') {
      await ctx.gameFlags.set(key, [...new Set([...seats, event.target.seat])]);
      await reconcileScarletAlHadikhia(ctx); return true;
    }
    if (event.before === 'alhadikhia' && event.after !== 'alhadikhia' && seats.includes(event.target.seat)) {
      await ctx.gameFlags.set(key, seats.filter(seat => seat !== event.target.seat)); return true;
    }
  },
}};
