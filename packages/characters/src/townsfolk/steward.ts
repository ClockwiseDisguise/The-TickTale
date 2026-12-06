import type { GameInformation, NightContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { informationRef, playerRef } from '../ability/ability.js';
import { deliverExperimentalInformation, firstInformationHooks } from '../ability/experimental-information.js';

async function learnPlayer(ctx: NightContext): Promise<void> {
  await ctx.action.run('information', async () => {
    const all: GameInformation[] = [];
    const truthful: GameInformation[] = [];
    for (const player of ctx.players) {
      const seen = await ctx.registration.identity(playerRef(player), 'alignment', 'firstNightInformation');
      const message: GameInformation = { type: 'stewardPlayer', player: informationRef(player) };
      all.push(message);
      if (seen.alignment === 'good') truthful.push(message);
    }
    await deliverExperimentalInformation(ctx, { label: '事务官', all, truthful, consideredSeats: ctx.players.map(player => player.seat) });
  });
}

export const steward = defineCharacter('steward', '事务官', {
  team: 'townsfolk', firstNightOrder: 270,
  hooks: firstInformationHooks('stewardInformationDelivered', 270, learnPlayer),
});
