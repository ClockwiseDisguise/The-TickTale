import type {PluginContext, PlayerKnownIdentity} from '@ticktale/core';
export async function informChangedRoles(ctx: PluginContext, known: ReadonlyMap<number, PlayerKnownIdentity>): Promise<void> {
  for (const [seat, identity] of known) {
    const player = ctx.players.find(player => player.seat === seat);
    if (player) await ctx.informPlayer(player, {type: 'identity', ...identity});
  }
}
