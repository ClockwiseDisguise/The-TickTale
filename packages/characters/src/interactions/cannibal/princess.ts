import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

/** Pending Cannibal and its inherited first-day nomination/execution facts. */
export const cannibalPrincess: InteractionRule = {
  ...getInteractionDescription('cannibal-princess'), hooks: {},
};
