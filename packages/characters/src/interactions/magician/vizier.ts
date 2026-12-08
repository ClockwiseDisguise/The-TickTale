import type { InteractionRule, PluginContext } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

export function vizierInPlay(ctx: PluginContext): boolean {
  return ctx.players.some(player => player.role === 'vizier')
    || ctx.grantedAbilities?.some(grant => grant.role === 'vizier' && grant.mode === 'actual') === true;
}
export const magicianVizier: InteractionRule = {
  ...getInteractionDescription('magician-vizier'),
  hooks: {
    allowsImmediateExecution: (ctx, event) => ctx.ability.role === 'vizier'
      && (ctx.players.some(player => player.seat === event.nominee.seat && player.role === 'magician')
        || ctx.grantedAbilities?.some(grant => grant.seat === event.nominee.seat && grant.role === 'magician' && grant.mode === 'actual')) ? false : undefined,
  },
};
