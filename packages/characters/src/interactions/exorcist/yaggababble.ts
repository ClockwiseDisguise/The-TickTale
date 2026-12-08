import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
/** Yaggababble's storyteller action reads the host's same-night wake suppression. */
export const exorcistYaggababble: InteractionRule = { ...getInteractionDescription('exorcist-yaggababble'), hooks: {} };
