import { defineCharacter } from '../define-character.js';

export const shijie = defineCharacter('shijie', '使节', {
  team: 'outsider', actsWhileDead: true,
  hooks: {
    onRedirectChoice: (ctx, {target}) => {
      if (ctx.state.redirectNight === ctx.clock.nightNumber || target.seat === ctx.self.seat
        || ctx.players.find(p => p.seat === target.seat)?.alignment !== 'evil') return;
      return { candidates: [ctx.self], optional: true, accept: () => ctx.update(d => {
        d.state.redirectNight = ctx.clock.nightNumber;
      }) };
    },
  },
});
