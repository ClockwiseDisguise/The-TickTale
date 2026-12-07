import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
import { magicianGrimoireProjection } from '../grimoire-protection.js';

export const magicianSpy: InteractionRule = {
  ...getInteractionDescription('magician-spy'),
  hooks: { grimoireProjection: magicianGrimoireProjection('spy') },
};
