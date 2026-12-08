import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

/** Official rule registered as unsupported until its counterpart and resolution path exist. */
export const summonerPoppyGrower: InteractionRule = {
  ...getInteractionDescription('summoner-poppy-grower'),
  support:'automatic',hooks: {informationPrerequisite:(ctx,kind)=>ctx.ability.role==='summoner'&&kind==='summoner.playerChoice'&&ctx.clock.nightNumber===3&&ctx.players.some(player=>player.role==='poppygrower'&&player.alive&&ctx.abilityIsEffective(player,'poppygrower'))?false:undefined},
};
