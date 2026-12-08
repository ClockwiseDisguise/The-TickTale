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
export const vizierUnavailable: readonly InteractionRule[] = ['vizier-lil-monsta', 'vizier-zealot'].map(id => ({
  ...getInteractionDescription(id), ...(id==='vizier-lil-monsta'?{support:'automatic' as const}:{}), hooks: id==='vizier-lil-monsta'?{informationPrerequisite:(ctx,kind)=>ctx.ability.role==='vizier'&&kind==='executionProtection'&&ctx.demonHolder()?.seat===ctx.self.seat?false:undefined}:{},
}));
