import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
import { magicianGrimoireProjection } from '../grimoire-protection.js';

export const magicianWidow: InteractionRule = {
  ...getInteractionDescription('magician-widow'),
  hooks: { grimoireProjection: magicianGrimoireProjection('widow') },
};
