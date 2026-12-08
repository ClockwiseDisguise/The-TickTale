import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

// Vortox's false-information rule does not rewrite public ability/life announcements.
export const bansheeInteractions: readonly InteractionRule[] = ['banshee-vortox', 'banshee-riot'].map(id => ({
  ...getInteractionDescription(id), hooks: {},
}));
