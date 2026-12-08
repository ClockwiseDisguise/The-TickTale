import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

/** Official rule registered as unsupported until its counterpart and resolution path exist. */
export const magicianLegion: InteractionRule = {
  ...getInteractionDescription('magician-legion'),
  support:'automatic',hooks: {informationPrerequisite:(ctx,kind)=>ctx.ability.role==='legion'&&kind==='legion.magician'&&ctx.players.some(player=>player.role==='magician')?true:undefined},
};
