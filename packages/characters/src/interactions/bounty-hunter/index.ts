import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
import { bountyHunterPhilosopher } from './philosopher.js';
const bountyHunterKazali: InteractionRule = { ...getInteractionDescription('bounty-hunter-kazali'), hooks: {} };
export const bountyHunterInteractions = Object.freeze([bountyHunterPhilosopher, bountyHunterKazali]);
