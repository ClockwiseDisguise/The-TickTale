import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
import { demonNightBenefit } from '../leviathan/night-benefit.js';

export const bansheeInteractions: readonly InteractionRule[] = [
  // Vortox does not rewrite public announcements.
  { ...getInteractionDescription('banshee-vortox'), hooks: {} },
  demonNightBenefit('banshee-riot', 'banshee'),
];
