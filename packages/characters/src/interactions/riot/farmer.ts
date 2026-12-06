import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

/** Pending Riot and a non-lethal, explicit ability trigger for Farmer. */
export const riotFarmer: InteractionRule = {
  ...getInteractionDescription('riot-farmer'),
  hooks: {},
};
