import type { PluginContext } from '@ticktale/core';
import { playerRef } from '../../ability/ability.js';
import { concealedMagicians } from '../magician/legion.js';

export function adjacentDemons(ctx: PluginContext, seat: number) {
  const seats = ctx.players.map(player => player.seat).sort((a, b) => a - b);
  const i = seats.indexOf(seat);
  return ctx.demons().filter(demon => (demon.actualAlive ?? demon.alive)
    && (demon.seat === seats[(i + 1) % seats.length] || demon.seat === seats[(i + seats.length - 1) % seats.length]));
}

export async function informAdjacentDemons(ctx: PluginContext, seat: number) {
  if (!ctx.players.some(p => p.seat === seat && p.role === 'marionette')) return;
  if (concealedMagicians(ctx).size || ctx.abilityProviders('poppygrower').some(p =>
    p.alive && ctx.abilityIsEffective(p, 'poppygrower'))) return;
  // Only disclose the new neighbor. Replaying team recognition would reveal unrelated players.
  for (const demon of adjacentDemons(ctx, seat)) {
    if (demon.team === 'demon' && demon.role !== 'legion') {
      await ctx.informPlayer(playerRef(demon), { type: 'playerRole', player: { seat }, role: 'marionette' });
    }
  }
}
