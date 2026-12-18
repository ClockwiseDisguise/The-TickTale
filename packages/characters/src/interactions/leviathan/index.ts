import {leviathanCreationInteractions} from './creation.js';
import {leviathanFarmer} from './farmer.js';
import {leviathanKing} from './king.js';
import {demonNightBenefit} from './night-benefit.js';
import {leviathanProtection, leviathanGrandmother, leviathanMayor} from './execution.js';
export const leviathanInteractions = Object.freeze([leviathanFarmer, leviathanKing, ...leviathanCreationInteractions,
  demonNightBenefit('leviathan-banshee', 'banshee'), demonNightBenefit('leviathan-ravenkeeper', 'ravenkeeper', true), demonNightBenefit('leviathan-sage', 'sage'),
  ...['exorcist', 'innkeeper', 'monk', 'soldier'].map(role => leviathanProtection('leviathan-' + role, role)), leviathanGrandmother, leviathanMayor,
]);
