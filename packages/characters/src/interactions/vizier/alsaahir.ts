import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

/** Pending Vizier and its public setup-announcement exception. */
export const vizierAlsaahir: InteractionRule = {
  ...getInteractionDescription('vizier-alsaahir'), hooks: {},
};
