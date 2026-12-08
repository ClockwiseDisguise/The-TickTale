import type { InteractionHooks } from '@ticktale/core';
import { vizierInPlay } from './magician/vizier.js';

type Projection = NonNullable<InteractionHooks['grimoireProjection']>;

/** Token removal includes alignment and perception, which otherwise reveal the hidden identities. */
export function magicianGrimoireProjection(abilityRole: 'spy' | 'widow'): Projection {
  return (ctx, query) => {
    if (query.abilityRole !== abilityRole) return undefined;
    if (vizierInPlay(ctx)) return undefined;
    const magicians = ctx.abilityProviders('magician');
    if (!magicians.some(player => player.alive && !player.status.drunk && !player.status.poisoned)) return undefined;
    const hidden = new Set([
      ...magicians.map(player => player.seat),
      ...ctx.demons().map(player => player.seat),
      ...ctx.players.filter(player => player.role === 'magician').map(player => player.seat),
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
      player.alive && !player.status.drunk && !player.status.poisoned)
      ? { denied: true } : undefined;
  };
}
