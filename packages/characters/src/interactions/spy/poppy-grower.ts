import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
import { poppyGrowerGrimoireProjection } from '../grimoire-protection.js';

export const spyPoppyGrower: InteractionRule = {
  ...getInteractionDescription('spy-poppy-grower'),
  hooks: { grimoireProjection: poppyGrowerGrimoireProjection('spy') },
};
