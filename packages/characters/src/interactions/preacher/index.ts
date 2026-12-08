import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

/** These counterparts have no runtime plugin yet; setup rejects unsupported pairs. */
export const preacherInteractions: readonly InteractionRule[] = ['preacher-legion', 'preacher-summoner', 'preacher-vizier'].map(id => ({ ...getInteractionDescription(id), hooks: {} }));
