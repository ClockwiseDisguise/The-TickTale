import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
import {summonerIncapacityRule} from '../summoner/ability-policy.js';

/** These counterparts have no runtime plugin yet; setup rejects unsupported pairs. */
export const preacherInteractions: readonly InteractionRule[] = [
  {...getInteractionDescription('preacher-legion'),support:'automatic',hooks:{informationPrerequisite:(ctx,kind)=>ctx.ability.role==='legion'&&kind==='legion.preacher'?true:undefined}},
  summonerIncapacityRule('preacher-summoner','preacher'),
  { ...getInteractionDescription('preacher-vizier'), hooks: {
    persistentProtection: ctx => ctx.ability.role === 'vizier' && ctx.ability.mode === 'actual'
      && ctx.ability.disabledBy?.some(source => source.role === 'preacher'),
  } },
];
