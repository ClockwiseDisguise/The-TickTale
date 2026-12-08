import { cannibalGrantInteractions } from './rules.js';
export const cannibalPrincess = cannibalGrantInteractions.find(rule => rule.id === 'cannibal-princess')!;
