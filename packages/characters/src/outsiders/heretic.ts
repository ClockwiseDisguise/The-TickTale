import { defineCharacter } from '../define-character.js';
import { impaired } from '../ability/ability.js';

export const heretic = defineCharacter('heretic', '异端分子', {
  team: 'outsider', actsWhileDead: true,
  hooks: {
    winTransform: (ctx, verdict) => {
      if (!ctx.ability.active || impaired(ctx) || verdict.reason === 'heretic-inverted') return verdict;
      return { ...verdict, winner: verdict.winner === 'good' ? 'evil' : 'good', reason: 'heretic-inverted' };
    },
  },
});
