import { impaired } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';

export const wraith = defineCharacter('wraith', '幽魂', {
  team: 'minion',
  hooks: {
    passive: {
      observesNightWakes: ctx => ctx.self.alive && ctx.ability.active && ctx.ability.mode === 'actual' && !impaired(ctx),
    },
    onStatusChanged: async (ctx, event) => {
      if (event.player.seat !== ctx.self.seat || !ctx.self.alive || ctx.ability.mode !== 'actual') return;
      const active = ctx.ability.active && !impaired(ctx);
      if ((ctx.state.wraithActive !== false) === active) return;
      await ctx.update(draft => { draft.state.wraithActive = active; });
      await ctx.inform({ type: 'abilityState', active });
    },
  },
});
