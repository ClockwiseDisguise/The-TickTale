import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

export const cerenovusGoblin: InteractionRule = {
  ...getInteractionDescription('cerenovus-goblin'),
  hooks: { characterCandidates(ctx, query) {
    return ctx.ability.role === 'cerenovus' && query.purpose === 'madness-role' ? ['goblin'] : [];
  } },
};
