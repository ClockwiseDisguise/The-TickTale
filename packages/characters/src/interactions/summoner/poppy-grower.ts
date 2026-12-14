import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

export const summonerPoppyGrower: InteractionRule = {
  ...getInteractionDescription('summoner-poppy-grower'),
  support:'automatic',hooks: {informationPrerequisite:(ctx,kind)=>ctx.ability.role==='summoner'&&kind==='summoner.playerChoice'&&ctx.clock.nightNumber===3
    && ctx.abilityProviders('poppygrower').some(player=>player.alive&&ctx.abilityIsEffective(player,'poppygrower'))?false:undefined},
};
