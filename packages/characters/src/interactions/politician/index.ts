import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

export const politicianInteractions: readonly InteractionRule[] = ['legion', 'vizier'].map(partner => ({
  ...getInteractionDescription(`politician-${partner}`),...(partner==='legion'?{support:'automatic' as const}:{}), hooks: partner==='legion'?{informationPrerequisite:(ctx,kind)=>ctx.ability.role==='politician'&&kind==='politician.legion'?true:undefined}:{},
}));
