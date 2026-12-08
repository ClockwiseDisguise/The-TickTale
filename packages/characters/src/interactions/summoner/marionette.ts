import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
export const summonerMarionette: InteractionRule = { ...getInteractionDescription('summoner-marionette'), hooks: {} };
