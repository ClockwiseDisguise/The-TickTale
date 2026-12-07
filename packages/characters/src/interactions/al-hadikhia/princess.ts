import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

/** Pending Al-Hadikhia and suppression across its ordered death/revival batch. */
export const alHadikhiaPrincess: InteractionRule = {
  ...getInteractionDescription('al-hadikhia-princess'), hooks: {},
};
