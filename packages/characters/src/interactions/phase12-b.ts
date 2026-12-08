// Compatibility aggregation for this delivery's integration tests.
import { spyDamsel } from './spy/damsel.js';
import { widowDamsel } from './widow/damsel.js';
import { pitHagDamsel } from './pit-hag/damsel.js';
import { marionetteHuntsman } from './huntsman/marionette.js';
import { marionetteBalloonist } from './balloonist/marionette.js';
import { magicianMarionette } from './magician/marionette.js';
import { mathematicianMarionette } from './mathematician/marionette.js';
import { kazaliMarionette } from './kazali/marionette.js';
import { lilMonstaMarionette } from './lil-monsta/marionette.js';
import { summonerMarionette } from './summoner/marionette.js';
export const phase12BInteractions = [spyDamsel, widowDamsel, pitHagDamsel, marionetteHuntsman, marionetteBalloonist, magicianMarionette, mathematicianMarionette, kazaliMarionette, lilMonstaMarionette, summonerMarionette] as const;
