import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

export const lleechSlayer: InteractionRule = { ...getInteractionDescription('lleech-slayer'), hooks: { qualifiesDeath: (ctx, query) => {
    if (query.purpose !== 'slayer' || ctx.ability.role !== 'slayer' || !query.target.alive) return;
    const hosts = ctx.gameFlags.get('lleech.hosts') as Record<string, {owner: number; host: number}> | undefined;
    if (Object.values(hosts ?? {}).some(link => link.host === query.target.seat && ctx.abilityProviders('lleech').some(p => p.seat === link.owner && p.alive))) {
      return { reason: `${query.target.seat}号是痢蛭的宿主，猎手这次能命中。` };
    }
  } } };
