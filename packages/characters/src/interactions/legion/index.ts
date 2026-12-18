import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
import { legionMinstrel, legionSummoner } from './shared-policy.js';

export const legionInteractions: readonly InteractionRule[] = [legionMinstrel, legionSummoner, {
  ...getInteractionDescription('legion-zealot'), hooks: {
    informationPrerequisite: (ctx, kind) => ctx.ability.role === 'zealot' && kind === 'zealot.legion' ? true : undefined,
  },
}];
