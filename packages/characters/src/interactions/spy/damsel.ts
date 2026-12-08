import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
import { damselReaderHistory } from '../damsel/poison.js';
export const spyDamsel: InteractionRule = { ...getInteractionDescription('spy-damsel'), hooks: damselReaderHistory('spy') };
