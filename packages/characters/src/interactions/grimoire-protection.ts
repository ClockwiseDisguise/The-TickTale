import type { InteractionHooks } from '@ticktale/core';
import { vizierInPlay } from './magician/vizier.js';

type Projection = NonNullable<InteractionHooks['grimoireProjection']>;

/** Token removal includes alignment and perception, which otherwise reveal the hidden identities. */
export function magicianGrimoireProjection(abilityRole: 'spy' | 'widow'): Projection {
  return (ctx, query) => {
    if (query.abilityRole !== abilityRole) return undefined;
    if (vizierInPlay(ctx)) return undefined;
    const magicians = ctx.abilityProviders('magician');
    if (!magicians.some(player => player.alive && ctx.abilityIsEffective(player, 'magician'))) return undefined;
    const hidden = new Set([
      ...magicians.map(player => player.seat),
      ...ctx.demons().map(player => player.seat),
    ]);
    return { players: query.players.map(player => hidden.has(player.seat)
      ? { ...player, role: null, perceivedRole: null, alignment: null }
      : player) };
  };
}

export function poppyGrowerGrimoireProjection(abilityRole: 'spy' | 'widow'): Projection {
  return (ctx, query) => {
    if (query.abilityRole !== abilityRole) return undefined;
    return ctx.abilityProviders('poppygrower').some(player =>
      player.alive && ctx.abilityIsEffective(player, 'poppygrower'))
      ? { denied: true } : undefined;
  };
}
