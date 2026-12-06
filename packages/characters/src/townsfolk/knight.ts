import type { GameInformation, NightContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { informationRef } from '../ability/ability.js';
import { firstInformationHooks } from '../ability/experimental-information.js';
import { planInformation } from '../ability/information-plan.js';

async function learnPlayers(ctx: NightContext): Promise<void> {
  await ctx.action.run('information', async () => {
    const all: GameInformation[] = [];
    for (let first = 0; first < ctx.players.length; first++) for (let second = first + 1; second < ctx.players.length; second++) {
      const players = [ctx.players[first]!, ctx.players[second]!] as const;
      const message: GameInformation = { type: 'knightPlayers', players: [informationRef(players[0]), informationRef(players[1])] };
      all.push(message);
    }
    await planInformation(ctx, { prompt: '骑士：选择两名不是恶魔的玩家', messages: all,
      registrationEquivalence: identity => identity.team === 'demon' ? 'demon' : 'other',
      reads: ctx.players.map(player => ({ player, reading: 'role', purpose: 'firstNightInformation' })),
      evaluate: identities => all.filter(message => message.type === 'knightPlayers' && message.players.every(player => identities.get(player.seat)!.team !== 'demon')),
      consideredSeats: ctx.players.map(player => player.seat) });
  });
}

export const knight = defineCharacter('knight', '骑士', {
  team: 'townsfolk', firstNightOrder: 272,
  hooks: firstInformationHooks('knightInformationDelivered', 272, learnPlayers),
});
