import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
import { poppyGrowerGrimoireProjection } from '../grimoire-protection.js';

export const widowPoppyGrower: InteractionRule = {
  ...getInteractionDescription('widow-poppy-grower'),
  hooks: { grimoireProjection: poppyGrowerGrimoireProjection('widow') },
};
