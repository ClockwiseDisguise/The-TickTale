import type {InteractionRule} from '@ticktale/core';
import {getInteractionDescription} from '@ticktale/content/interaction-rules';
export const hatterInteractions: readonly InteractionRule[] = ["hatter-legion","hatter-summoner","hatter-lil-monsta"].map(id => ({...getInteractionDescription(id), hooks: {}}));
