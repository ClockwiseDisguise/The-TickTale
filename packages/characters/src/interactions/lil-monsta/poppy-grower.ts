import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

/** Official rule registered as unsupported until its counterpart and resolution path exist. */
export const lilMonstaPoppyGrower: InteractionRule = {
  ...getInteractionDescription('lil-monsta-poppy-grower'),
  support:'automatic',hooks: {informationPrerequisite:(ctx,kind)=>ctx.ability.role==='lil-monsta'&&kind==='lil-monsta.poppy-grower'&&ctx.players.some(player=>player.role==='poppygrower'&&player.alive&&ctx.abilityIsEffective(player,'poppygrower'))?true:undefined},
};
