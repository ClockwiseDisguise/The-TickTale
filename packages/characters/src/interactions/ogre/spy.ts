import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

export const ogreSpy: InteractionRule = { ...getInteractionDescription('ogre-spy'), hooks: {
  informationPrerequisite: (ctx, kind) => ctx.ability.role === 'spy' && kind === 'spy.ogre' ? true : undefined,
  alignmentDecision: async (ctx, query) => ctx.ability.role === 'ogre' && ctx.abilityProviders('spy').some(p => p.seat === query.target.seat) ? 'evil' : undefined,
} };
