import { magicianLegion } from './legion.js';
import { magicianMarionette } from './marionette.js';
import { magicianSpy } from './spy.js';
import { magicianVizier } from './vizier.js';
import { magicianWidow } from './widow.js';
import { magicianWraith } from './wraith.js';

export const magicianInteractions = [magicianLegion, magicianMarionette, magicianSpy, magicianVizier, magicianWidow, magicianWraith] as const;
