import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

export const pitHagPolitician: InteractionRule = {
  ...getInteractionDescription('pit-hag-politician'), hooks: {
    onRoleChanged: async (ctx, event) => {
      if (ctx.ability.role === 'pithag' && ctx.ability.mode === 'actual' && event.after === 'politician' && event.beforeAlignment === 'evil')
        await ctx.gameFlags.set(`interaction.pit-hag-politician.${ctx.abilityInstanceIdFor(event.target)}`, true);
    },
    allowsAlignmentChange: (ctx, target, next) => ctx.ability.role === 'politician' && ctx.ability.mode === 'actual'
      && target.seat === ctx.self.seat && next === 'good'
      && ctx.gameFlags.get(`interaction.pit-hag-politician.${ctx.abilityInstanceIdFor(target)}`) === true ? false : undefined,
  },
};
