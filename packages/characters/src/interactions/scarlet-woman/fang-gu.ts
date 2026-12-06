import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

/** Fang Gu creates the replacement before dying; it needs no extra successor. */
export const scarletWomanFangGu: InteractionRule = {
  ...getInteractionDescription('scarlet-woman-fang-gu'),
  hooks: {
    allowsSuccession: (ctx, { dying }) => ctx.ability.role === 'scarlet-woman'
      && ctx.players.find(player => player.seat === dying.seat)?.role === 'fanggu'
      && ctx.players.some(player => player.seat !== dying.seat && player.alive && player.role === 'fanggu')
      ? false : undefined,
  },
};
