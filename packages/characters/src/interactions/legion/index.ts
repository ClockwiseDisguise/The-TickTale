import {legionMinstrel,legionSummoner} from './shared-policy.js';
import {getInteractionDescription} from '@ticktale/content/interaction-rules';
export const legionInteractions=[legionMinstrel,legionSummoner,{...getInteractionDescription('legion-zealot'),support:'unsupported' as const,hooks:{}}] as const;
