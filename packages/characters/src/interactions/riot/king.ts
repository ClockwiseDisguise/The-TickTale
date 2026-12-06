import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

/** Pending Riot and its information threshold policy. */
export const riotKing: InteractionRule = {
  ...getInteractionDescription('riot-king'), hooks: {},
};
