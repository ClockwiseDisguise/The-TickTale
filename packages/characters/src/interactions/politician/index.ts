import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

export const politicianInteractions: readonly InteractionRule[] = ['legion', 'vizier'].map(partner => ({
  ...getInteractionDescription(`politician-${partner}`), hooks: {},
}));
