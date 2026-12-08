import type {InteractionRule} from '@ticktale/core';
import {getInteractionDescription} from '@ticktale/content/interaction-rules';
const key = (instance: string) => `interaction.pit-hag-cult-leader.${instance}`;
export const pitHagCultLeader: InteractionRule = {...getInteractionDescription('pit-hag-cult-leader'), hooks: {
  onRoleChanged: async (ctx, event) => {
    if (event.before === 'cultleader') await ctx.gameFlags.set(key(event.previousInstanceId), false);
    if (ctx.ability.role !== 'pithag' || ctx.ability.mode !== 'actual' || event.after !== 'cultleader' || event.beforeAlignment !== 'evil') return;
    await ctx.gameFlags.set(key(ctx.abilityInstanceIdFor(event.target)), true); return true;
  },
  allowsAlignmentChange: (ctx, target, next) => ctx.ability.role === 'cultleader' && target.seat === ctx.self.seat && next === 'good'
    && ctx.gameFlags.get(key(ctx.abilityInstanceIdFor(target))) === true ? false : undefined,
}};
