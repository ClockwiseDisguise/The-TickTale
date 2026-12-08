import {leviathanCreationInteractions} from './creation.js';
import {leviathanFarmer} from './farmer.js';
import {leviathanKing} from './king.js';
import {leviathanNightBenefit} from './night-benefit.js';
import {leviathanProtection, leviathanGrandmother, leviathanMayor} from './execution.js';
export const leviathanInteractions = Object.freeze([leviathanFarmer, leviathanKing, ...leviathanCreationInteractions,
  leviathanNightBenefit('leviathan-banshee', 'banshee'), leviathanNightBenefit('leviathan-ravenkeeper', 'ravenkeeper', true), leviathanNightBenefit('leviathan-sage', 'sage'),
  ...['exorcist', 'innkeeper', 'monk', 'soldier'].map(role => leviathanProtection('leviathan-' + role, role)), leviathanGrandmother, leviathanMayor,
]);
