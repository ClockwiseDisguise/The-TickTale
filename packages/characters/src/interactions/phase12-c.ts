import { plagueDoctorGrantInteractions } from './plague-doctor/rules.js';
import { boffinInteractions } from './boffin/rules.js';
import { alchemistGrantInteractions } from './alchemist/rules.js';
import { cannibalGrantInteractions } from './cannibal/rules.js';

/** Compatibility aggregation; each character folder owns its actual policies. */
export const phase12CInteractions = [
  ...plagueDoctorGrantInteractions, ...boffinInteractions, ...cannibalGrantInteractions, ...alchemistGrantInteractions,
];
