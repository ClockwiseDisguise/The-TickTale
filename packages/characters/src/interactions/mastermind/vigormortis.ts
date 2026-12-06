import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

/** A dead retained Mastermind outlives its source; adjacent poison does not. */
export const mastermindVigormortis: InteractionRule = {
  ...getInteractionDescription('mastermind-vigormortis'),
  hooks: {
    retention: (ctx, target) => ctx.ability.role === 'vigormortis'
      && ctx.ability.mode === 'actual'
      && ctx.players.find(player => player.seat === target.seat)?.role === 'mastermind'
      ? { persistAfterSourceDeath: true } : undefined,
  },
};
