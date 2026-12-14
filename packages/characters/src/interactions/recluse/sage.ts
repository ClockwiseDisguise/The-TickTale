import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

/** Registration also covers a borrowed Recluse ability without reading its owner's private memory. */
export const recluseSage: InteractionRule = {
  ...getInteractionDescription('recluse-sage'),
  hooks: {
    async informationCandidates(ctx, query) {
      if (query.kind !== 'demon-killer' || ctx.ability.role !== 'sage') return [];
      const extra: number[] = [];
      for (const player of ctx.abilityProviders('recluse')) {
        // An unrelated actual Demon did not kill the Sage. Only registration can add an alternative.
        if (player.seat === query.killer.seat || ctx.demons().some(demon => demon.seat === player.seat)) continue;
        const registered = await ctx.registration.identity(player, 'role', 'demonKillerInformation');
        if (registered.team === 'demon') extra.push(player.seat);
      }
      return extra;
    },
  },
};
