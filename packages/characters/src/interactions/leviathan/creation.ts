import type {InteractionRule} from '@ticktale/core';
import {getInteractionDescription} from '@ticktale/content/interaction-rules';
export const leviathanCreationInteractions: readonly InteractionRule[] = [['leviathan-hatter', 'hatter'], ['leviathan-pit-hag', 'pithag']].map(([id, source]) => ({
  ...getInteractionDescription(id!), hooks: {
    allowsRoleChange: (ctx, _target, role) => ctx.ability.role === source && role === 'leviathan'
      && ctx.clock.dayNumber + (ctx.clock.phase === 'night' ? 1 : 0) > 5 ? false : undefined,
  },
}));
