import type { InteractionRule, PluginContext } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
import { vizierInPlay } from './vizier.js';

export function concealedMagicians(ctx: PluginContext): Set<number> {
  if (vizierInPlay(ctx)) return new Set();
  return new Set(ctx.abilityProviders('magician')
    .filter(player => player.alive && ctx.abilityIsEffective(player, 'magician'))
    .map(player => player.seat));
}

export const magicianLegion: InteractionRule = {
  ...getInteractionDescription('magician-legion'),
  support: 'automatic',
  hooks: {
    informationPrerequisite: (ctx, kind) => ctx.ability.role === 'legion' && kind === 'legion.magician'
      && concealedMagicians(ctx).size ? true : undefined,
  },
};
