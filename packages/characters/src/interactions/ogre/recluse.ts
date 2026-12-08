import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

export const ogreRecluse: InteractionRule = { ...getInteractionDescription('ogre-recluse'), hooks: { alignmentDecision: async (ctx, query) => {
    if (ctx.ability.role !== 'ogre' || ctx.ability.mode !== 'actual' || !ctx.ability.active || query.alignment !== 'evil'
      || !ctx.abilityProviders('recluse').some(p => p.seat === query.target.seat)) return;
    await ctx.inform({ type: 'identity', role: ctx.self.role, alignment: 'evil' }); return 'evil';
  } } };
