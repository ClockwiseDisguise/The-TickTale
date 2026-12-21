import { defineCharacter } from '../define-character.js';
import { impaired } from '../ability/ability.js';
import { neighbours } from '../ability/huadeng-circle.js';

export const heshang = defineCharacter('heshang', '和尚', {
  team: 'townsfolk',
  hooks: {
    onBeforeNightInfluence: async (ctx, { actor, targets }) => {
      if (!ctx.self.alive || !ctx.ability.active || impaired(ctx) || ctx.state.stoppedNight === ctx.clock.nightNumber) return false;
      const adjacent = neighbours(ctx, ctx.self.seat);
      const hit = targets.find(target => adjacent.some(p => p.seat === target.seat));
      if (!hit) return false;
      await ctx.action.run('interrupt', async () => {
        await ctx.update(d => { d.state.stoppedNight = ctx.clock.nightNumber; });
        ctx.action.rule({ type: 'rule.applied', rule: 'nightInterrupted', targetSeat: actor });
        await ctx.inform({ type: 'heshangTriggered' });
        ctx.action.resolve({ outcome: 'effective', targetSeat: hit.seat });
      });
      return true;
    },
    onAbilityLost: async (ctx, event) => {
      if (event.reason === 'roleChange') await ctx.update(d => { delete d.state.stoppedNight; });
    },
  },
});
