import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

/** Pending Leviathan and its information threshold policy. */
export const leviathanKing: InteractionRule = {
  ...getInteractionDescription('leviathan-king'), hooks: {},
};
