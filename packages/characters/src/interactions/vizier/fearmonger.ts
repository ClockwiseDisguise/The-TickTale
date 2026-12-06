import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

/** Pending Vizier and shared choice evidence / immediate execution policy. */
export const vizierFearmonger: InteractionRule = {
  ...getInteractionDescription('vizier-fearmonger'),
  hooks: {},
};
