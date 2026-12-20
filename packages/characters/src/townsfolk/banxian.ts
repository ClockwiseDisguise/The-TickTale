import { defineCharacter } from '../define-character.js';

export const banxian = defineCharacter('banxian', '半仙', {
  team: 'townsfolk',
  hooks: {
    onRedirectChoice: (ctx, {target, chooser}) => {
      if (!ctx.self.alive || target.seat !== ctx.self.seat || chooser.seat === ctx.self.seat) return;
      return { candidates: ctx.players.filter(p => p.alignment === 'evil') };
    },
  },
});
