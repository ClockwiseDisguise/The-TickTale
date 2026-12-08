// Compatibility aggregation; official registration uses character directories.
import { hereticInteractions } from './heretic/index.js';
import { politicianInteractions } from './politician/index.js';
export const phase12EInteractions = [...hereticInteractions, ...politicianInteractions];
