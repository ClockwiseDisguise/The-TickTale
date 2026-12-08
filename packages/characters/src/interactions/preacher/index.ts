import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

/** These counterparts have no runtime plugin yet; setup rejects unsupported pairs. */
export const preacherInteractions: readonly InteractionRule[] = [
  ...['preacher-legion', 'preacher-summoner'].map(id => ({ ...getInteractionDescription(id), hooks: {} })),
  { ...getInteractionDescription('preacher-vizier'), hooks: {
    persistentProtection: ctx => ctx.ability.role === 'vizier' && ctx.ability.mode === 'actual'
      && ctx.ability.disabledBy?.some(source => source.role === 'preacher'),
  } },
];
