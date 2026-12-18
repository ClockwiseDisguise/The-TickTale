import { magicianGuess, magicianGuessHooks } from '../interactions/magician/wraith.js';
import { defineCharacter } from '../define-character.js';
import { impaired } from '../ability/ability.js';
import { magicianMarionetteRecognition } from '../interactions/magician/marionette.js';
import { vizierInPlay } from '../interactions/magician/vizier.js';

export const magician = defineCharacter('magician', '魔术师', {
  team: 'townsfolk',
  recognition: {
    concealsTeam: true,
    project(ctx, plan) {
      if (!ctx.self.alive || !ctx.ability.active || impaired(ctx) || vizierInPlay(ctx)) return plan;
      const field = plan.audience === 'minions' ? 'demons' : 'minions';
      return magicianMarionetteRecognition(ctx, { ...plan, [field]: [...new Set([...plan[field], ctx.self.seat])] });
    },
  },
  dayAbilities: magicianGuess,
  hooks: magicianGuessHooks,
});
