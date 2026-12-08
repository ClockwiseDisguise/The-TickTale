import { kazaliMarionette } from './marionette.js';
import {arbitrarySummonerDeaths} from '../summoner/ability-policy.js';
export const kazaliInteractions = [kazaliMarionette, arbitrarySummonerDeaths('kazali-summoner','kazali')] as const;
