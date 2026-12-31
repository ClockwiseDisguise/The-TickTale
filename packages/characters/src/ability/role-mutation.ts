import type {PluginContext, PlayerKnownIdentity} from '@ticktale/core';

export function roleChangePlayers(ctx: PluginContext) {
  return ctx.players.filter(p => p.team !== 'traveler' && p.team !== 'fabled');
}

export async function informChangedRoles(ctx: PluginContext, known: ReadonlyMap<number, PlayerKnownIdentity>): Promise<void> {
  for (const [seat, identity] of known) {
    const player = ctx.players.find(player => player.seat === seat);
    if (player) await ctx.informPlayer(player, {type: 'identity', ...identity});
  }
}
