import { spyPoppyGrower } from './poppy-grower.js';
import { spyDamsel } from './damsel.js';

export const spyInteractions = [spyPoppyGrower, spyDamsel] as const;
