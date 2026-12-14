import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

export const lilMonstaMagician: InteractionRule = {
  ...getInteractionDescription('lil-monsta-magician'),
  support:'automatic',hooks: {informationPrerequisite:(ctx,kind)=>ctx.ability.role==='lil-monsta'&&kind==='lil-monsta.magician'
    && ctx.abilityProviders('magician').some(player=>player.alive&&ctx.abilityIsEffective(player,'magician'))?true:undefined},
};
