import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

const restrictionKey = (instance: string) => `interaction.pit-hag-ogre.${instance}`;
export const pitHagOgre: InteractionRule = { ...getInteractionDescription('pit-hag-ogre'), hooks: {
    onRoleChanged: async (ctx, event) => {
      if (event.before === 'ogre') await ctx.gameFlags.set(restrictionKey(event.previousInstanceId), false);
      if (ctx.ability.role === 'pithag' && ctx.ability.mode === 'actual' && event.after === 'ogre' && event.beforeAlignment === 'evil') {
        await ctx.gameFlags.set(restrictionKey(ctx.abilityInstanceIdFor(event.target)), true); return true;
      }
    },
    allowsAlignmentChange: (ctx, target, next) => ctx.ability.role === 'ogre' && ctx.self.seat === target.seat && next === 'good'
      && ctx.gameFlags.get(restrictionKey(ctx.abilityInstanceIdFor(target))) === true ? false : undefined,
  } };
