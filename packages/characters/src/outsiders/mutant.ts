import { adjudicateMadness } from '../ability/snv-conditions.js';
import { defineCharacter } from '../define-character.js';

export const mutant = defineCharacter('mutant', '畸形秀演员', {
  team: 'outsider',
  hooks: {
    onMadness: async (ctx, event) => {
      if (event.player.seat !== ctx.self.seat) return;
      return adjudicateMadness(ctx, event.player, event.evidence);
    },
  },
});
