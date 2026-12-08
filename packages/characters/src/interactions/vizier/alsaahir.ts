import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

export const vizierAlsaahir: InteractionRule = {
  ...getInteractionDescription('vizier-alsaahir'), hooks: {
    allowsAnnouncement: (ctx, kind) => ctx.ability.role === 'vizier' && kind === 'identity'
      && ctx.scriptRoles.some(role => role.id === 'alsaahir') ? false : undefined,
  },
};
