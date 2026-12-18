import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

export const vizierCourtier: InteractionRule = {
  ...getInteractionDescription('vizier-courtier'), hooks: {
    persistentProtection: ctx => ctx.ability.role === 'vizier' && ctx.ability.mode === 'actual'
      && ctx.ability.impairments?.some(effect => effect.source.role === 'courtier'),
  },
};
export const vizierInvestigator: InteractionRule = {
  ...getInteractionDescription('vizier-investigator'), hooks: {
    allowsAnnouncement: (ctx, kind) => ctx.ability.role === 'vizier' && kind === 'identity'
      && ctx.scriptRoles.some(role => role.id === 'investigator') ? false : undefined,
  },
};
export const vizierLilMonsta: InteractionRule = {
  ...getInteractionDescription('vizier-lil-monsta'), support: 'automatic', hooks: {
    informationPrerequisite: (ctx, kind) => ctx.ability.role === 'vizier' && kind === 'executionProtection'
      && ctx.demonHolder()?.seat === ctx.self.seat ? false : undefined,
  },
};
export const vizierZealot: InteractionRule = {
  ...getInteractionDescription('vizier-zealot'), hooks: {
    informationPrerequisite: (ctx, kind) => ctx.ability.role === 'zealot' && kind === 'zealot.vizier' ? true : undefined,
  },
};

export const vizierUnavailable = [vizierLilMonsta, vizierZealot];
