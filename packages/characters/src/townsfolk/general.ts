import type { NightContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { learnSubjectiveInformation } from '../ability/experimental-information.js';

const learnAdvantage = (ctx: NightContext): Promise<void> => learnSubjectiveInformation(ctx, '将军', [
  { type: 'generalAdvantage', advantage: 'good' }, { type: 'generalAdvantage', advantage: 'evil' },
  { type: 'generalAdvantage', advantage: 'neither' },
]);

export const general = defineCharacter('general', '将军', {
  team: 'townsfolk', firstNightOrder: 304, order: 304,
  hooks: { onFirstNight: learnAdvantage, onNight: learnAdvantage },
});
