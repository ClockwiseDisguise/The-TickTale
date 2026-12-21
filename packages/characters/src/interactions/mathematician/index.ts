import { simulatedMalfunctions } from './simulated.js';
import { mathematicianChambermaid } from './chambermaid.js';
import { mathematicianDrunk } from './drunk.js';
import { mathematicianLunatic } from './lunatic.js';

export const mathematicianInteractions = Object.freeze([
  mathematicianChambermaid,
  mathematicianDrunk,
  simulatedMalfunctions('wudaozhe'),
  mathematicianLunatic,
  mathematicianMarionette,
]);
import { mathematicianMarionette } from './marionette.js';
