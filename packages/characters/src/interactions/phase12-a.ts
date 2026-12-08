import { lleechInteractions } from './lleech/index.js';
import { ogreInteractions } from './ogre/index.js';
import { bountyHunterInteractions } from './bounty-hunter/index.js';
import { pitHagOgre } from './pit-hag/ogre.js';
export const phase12AInteractions = Object.freeze([...lleechInteractions, ...ogreInteractions, pitHagOgre, ...bountyHunterInteractions]);
