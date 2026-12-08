import {getInteractionDescription} from '@ticktale/content/interaction-rules';
import { kazaliMarionette } from './marionette.js';
export const kazaliInteractions = [kazaliMarionette, {...getInteractionDescription('kazali-summoner'), hooks: {}}] as const;
