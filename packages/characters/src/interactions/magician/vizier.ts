import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

/** Official rule registered as unsupported until its counterpart and resolution path exist. */
export const magicianVizier: InteractionRule = {
  ...getInteractionDescription('magician-vizier'),
  hooks: {},
};
