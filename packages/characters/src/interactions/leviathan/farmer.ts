import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

/** Pending Leviathan and a non-lethal, explicit ability trigger for Farmer. */
export const leviathanFarmer: InteractionRule = {
  ...getInteractionDescription('leviathan-farmer'),
  hooks: {},
};
