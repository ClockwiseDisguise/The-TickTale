import { nominationInteractions } from '../atheist/nomination.js';
import { huadengInteractions } from './huadeng.js';
import { huadengFinalInteractions } from './huadeng-final.js';
import { huadengLaterInteractions } from './huadeng-later.js';
import {engineerInteractions} from './engineer/index.js';
import {legionInteractions} from './legion/index.js';
import {hatterInteractions} from './hatter/index.js';
import {organGrinderInteractions} from './organ-grinder/index.js';
import { createInteractionRegistry } from '@ticktale/core';
import { INTERACTION_RULES_VERSION, interactionDescriptions } from '@ticktale/content/interaction-rules';
import { mathematicianInteractions } from './mathematician/index.js';
import { recluseInteractions } from './recluse/index.js';
import { mastermindInteractions } from './mastermind/index.js';
import { pitHagInteractions } from './pit-hag/index.js';
import { scarletWomanInteractions } from './scarlet-woman/index.js';
import { plagueDoctorInteractions } from './plague-doctor/index.js';
import { vizierInteractions } from './vizier/index.js';
import { leviathanInteractions } from './leviathan/index.js';
import { riotInteractions } from './riot/index.js';
import { cerenovusInteractions } from './cerenovus/index.js';
import { cannibalInteractions } from './cannibal/index.js';
import { alHadikhiaInteractions } from './al-hadikhia/index.js';
import { alchemistInteractions } from './alchemist/index.js';
import { hereticInteractions } from './heretic/index.js';
import { magicianInteractions } from './magician/index.js';
import { lilMonstaInteractions } from './lil-monsta/index.js';
import { spyInteractions } from './spy/index.js';
import { summonerInteractions } from './summoner/index.js';
import { widowInteractions } from './widow/index.js';
import { lleechInteractions } from './lleech/index.js';
import { ogreInteractions } from './ogre/index.js';
import { bountyHunterInteractions } from './bounty-hunter/index.js';
import { lordOfTyphonInteractions } from './lord-of-typhon/index.js';
import { preacherInteractions } from './preacher/index.js';
import { boffinInteractions } from './boffin/index.js';
import { politicianInteractions } from './politician/index.js';
import { huntsmanInteractions } from './huntsman/index.js';
import { balloonistInteractions } from './balloonist/index.js';
import { kazaliInteractions } from './kazali/index.js';
import { exorcistInteractions } from './exorcist/index.js';
import { bansheeInteractions } from './banshee/index.js';

const catalogueOrder = new Map(interactionDescriptions.map((rule, index) => [rule.id, index]));
export const officialInteractions = createInteractionRegistry([
  ...nominationInteractions,
  ...huadengInteractions,
  ...huadengLaterInteractions,
  ...huadengFinalInteractions,
  ...mathematicianInteractions,
  ...recluseInteractions,
  ...mastermindInteractions,
  ...pitHagInteractions,
  ...scarletWomanInteractions,
  ...plagueDoctorInteractions,
  ...vizierInteractions,
  ...leviathanInteractions,
  ...riotInteractions,
  ...cerenovusInteractions,
  ...cannibalInteractions,
  ...alHadikhiaInteractions,
  ...alchemistInteractions,
  ...hereticInteractions,
  ...magicianInteractions,
  ...lilMonstaInteractions,
  ...spyInteractions,
  ...summonerInteractions,
  ...widowInteractions,
  ...lleechInteractions,
  ...ogreInteractions,
  ...bountyHunterInteractions,
  ...lordOfTyphonInteractions,
  ...preacherInteractions,
  ...boffinInteractions,
  ...politicianInteractions,
  ...huntsmanInteractions,
  ...balloonistInteractions,
  ...kazaliInteractions,
  ...exorcistInteractions,
  ...bansheeInteractions,
  ...engineerInteractions,
  ...hatterInteractions,
  ...organGrinderInteractions,
  ...legionInteractions,
].sort((left, right) => (catalogueOrder.get(left.id) ?? Infinity) - (catalogueOrder.get(right.id) ?? Infinity)), INTERACTION_RULES_VERSION);
