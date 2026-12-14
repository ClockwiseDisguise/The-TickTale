import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

export const lilMonstaPoppyGrower: InteractionRule = {
  ...getInteractionDescription('lil-monsta-poppy-grower'),
  support:'automatic',hooks: {informationPrerequisite:(ctx,kind)=>ctx.ability.role==='lil-monsta'&&kind==='lil-monsta.poppy-grower'
    && ctx.abilityProviders('poppygrower').some(player=>player.alive&&ctx.abilityIsEffective(player,'poppygrower'))?true:undefined},
};
