import type { GameInformation, NightContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { informationRef } from '../ability/ability.js';
import { firstInformationHooks } from '../ability/experimental-information.js';
import { planInformation } from '../ability/information-plan.js';

async function learnPlayer(ctx: NightContext): Promise<void> {
  await ctx.action.run('information', async () => {
    const all: GameInformation[] = [];
    for (const player of ctx.players) {
      const message: GameInformation = { type: 'stewardPlayer', player: informationRef(player) };
      all.push(message);
    }
    await planInformation(ctx, { prompt: '事务官：选择一名善良玩家', messages: all,
      reads: ctx.players.map(player => ({ player, reading: 'alignment', purpose: 'firstNightInformation' })),
      evaluate: identities => all.filter(message => message.type === 'stewardPlayer' && identities.get(message.player.seat)!.alignment === 'good'),
      consideredSeats: ctx.players.map(player => player.seat) });
  });
}

export const steward = defineCharacter('steward', '事务官', {
  team: 'townsfolk', firstNightOrder: 270,
  hooks: firstInformationHooks('stewardInformationDelivered', 270, learnPlayer),
});
