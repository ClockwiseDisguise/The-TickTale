import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

/** Pending Plague Doctor and instance-scoped ability grants; unsupported blocks script startup. */
export const plagueDoctorFearmonger: InteractionRule = {
  ...getInteractionDescription('plague-doctor-fearmonger'),
  hooks: {},
};
