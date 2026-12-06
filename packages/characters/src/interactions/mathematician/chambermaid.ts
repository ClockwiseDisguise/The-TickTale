import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

/** Forecast facts are intrinsic to the ability; this pair authorizes their use. */
export const mathematicianChambermaid: InteractionRule = {
  ...getInteractionDescription('mathematician-chambermaid'),
  hooks: {
    forecastWakes: ctx => ctx.ability.role === 'chambermaid' ? ctx.nightExpectedAwakened : [],
  },
};
