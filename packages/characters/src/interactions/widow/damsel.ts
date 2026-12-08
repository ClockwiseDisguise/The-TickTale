import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
import { damselReaderHistory } from '../damsel/poison.js';

/** A grimoire reader's historical presence remains after death or role loss. */
export const widowDamsel: InteractionRule = {
  ...getInteractionDescription('widow-damsel'),
  hooks: damselReaderHistory('widow'),
};
