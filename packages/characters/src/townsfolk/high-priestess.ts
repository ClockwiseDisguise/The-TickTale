import type { NightContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { informationRef } from '../ability/ability.js';
import { learnSubjectiveInformation } from '../ability/experimental-information.js';

const learnPlayer = (ctx: NightContext): Promise<void> => learnSubjectiveInformation(ctx, '女祭司',
  ctx.players.map(player => ({ type: 'highPriestessPlayer', player: informationRef(player) })));

export const highPriestess = defineCharacter('highpriestess', '女祭司', {
  team: 'townsfolk', firstNightOrder: 298, order: 298,
  hooks: { onFirstNight: learnPlayer, onNight: learnPlayer },
});
