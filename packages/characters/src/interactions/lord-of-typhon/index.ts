import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
const lordOfTyphonSummoner: InteractionRule = { ...getInteractionDescription('lord-of-typhon-summoner'), hooks: {} };
export const lordOfTyphonInteractions = Object.freeze([lordOfTyphonSummoner]);
