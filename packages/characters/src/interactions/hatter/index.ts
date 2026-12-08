import type {InteractionRule} from '@ticktale/core';
import {getInteractionDescription} from '@ticktale/content/interaction-rules';
import {legionCreationRule} from '../legion/shared-policy.js';
import {arbitrarySummonerDeaths} from '../summoner/ability-policy.js';
export const hatterInteractions: readonly InteractionRule[] = [legionCreationRule('hatter-legion','hatter'),arbitrarySummonerDeaths('hatter-summoner','hatter'),{...getInteractionDescription('hatter-lil-monsta'),support:'automatic',hooks:{informationPrerequisite:(ctx,kind)=>ctx.ability.role==='hatter'&&kind==='lil-monsta.chooseMinion'?true:undefined}}];
