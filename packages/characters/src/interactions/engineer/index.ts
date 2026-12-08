import type {InteractionRule} from '@ticktale/core';
import {getInteractionDescription} from '@ticktale/content/interaction-rules';
export const engineerInteractions: readonly InteractionRule[] = ["engineer-legion","engineer-summoner"].map(id => ({...getInteractionDescription(id), hooks: {}}));
