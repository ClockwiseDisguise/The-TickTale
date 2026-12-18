import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
import { inPlay } from '../leviathan/common.js';

export const riotKing: InteractionRule = {
  ...getInteractionDescription('riot-king'), hooks: {
    informationPrerequisite: (ctx, kind) => ctx.ability.role === 'king' && kind === 'aliveCharacter'
      && inPlay(ctx, 'riot') && ctx.players.some(player => !player.alive) ? true : undefined,
  },
};
