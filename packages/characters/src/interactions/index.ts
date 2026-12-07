import { createInteractionRegistry } from '@ticktale/core';
import { INTERACTION_RULES_VERSION } from '@ticktale/content/interaction-rules';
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

export const officialInteractions = createInteractionRegistry([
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
], INTERACTION_RULES_VERSION);
