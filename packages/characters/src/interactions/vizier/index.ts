import { vizierFearmonger } from './fearmonger.js';
import { vizierAlsaahir } from './alsaahir.js';
import { vizierCourtier, vizierInvestigator, vizierUnavailable } from './protection.js';

export const vizierInteractions = Object.freeze([vizierFearmonger, vizierAlsaahir, vizierCourtier, vizierInvestigator, ...vizierUnavailable]);
