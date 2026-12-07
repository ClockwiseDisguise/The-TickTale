import { defineCharacter } from '../define-character.js';
import { impaired } from '../ability/ability.js';

export const poppyGrower = defineCharacter('poppygrower', '罂粟种植者', {
  team: 'townsfolk',
  recognition: {
    concealsTeam: true,
    project: (ctx, plan) => ctx.self.alive && ctx.ability.active && !impaired(ctx) ? undefined : plan,
  },
  hooks: {
    onDeath: async ctx => {
      if (impaired(ctx)) return;
      ctx.systems.request('system-evil-information', 'recognition', ctx.clock.dayNumber + 1);
    },
  },
});
