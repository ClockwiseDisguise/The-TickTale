import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

/** Pending Plague Doctor and independent ability grants. */
export const plagueDoctorGoblin: InteractionRule = {
  ...getInteractionDescription('plague-doctor-goblin'), hooks: {},
};
