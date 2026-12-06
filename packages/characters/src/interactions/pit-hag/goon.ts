import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

const ID = 'pit-hag-goon';
const restrictionKey = (instance: string) => `interaction.${ID}.evilGoon.${instance}`;

/** Creation is historical; neither losing the Pit Hag nor its death ends it. */
export const pitHagGoon: InteractionRule = {
  ...getInteractionDescription(ID),
  hooks: {
    onRoleChanged: async (ctx, event) => {
      let changed = false;
      if (event.before === 'goon' && ctx.gameFlags.get(restrictionKey(event.previousInstanceId)) === true) {
        await ctx.gameFlags.set(restrictionKey(event.previousInstanceId), false);
        changed = true;
      }
      if (ctx.ability.role === 'pithag' && ctx.ability.mode === 'actual'
        && event.after === 'goon' && event.beforeAlignment === 'evil') {
        await ctx.gameFlags.set(restrictionKey(ctx.abilityInstanceIdFor(event.target)), true);
        changed = true;
      }
      return changed;
    },
    allowsAlignmentChange: (ctx, target, next) => ctx.ability.role === 'goon'
      && ctx.ability.mode === 'actual' && ctx.self.seat === target.seat && next === 'good'
      && ctx.gameFlags.get(restrictionKey(ctx.abilityInstanceIdFor(target))) === true
      ? false : undefined,
  },
};
