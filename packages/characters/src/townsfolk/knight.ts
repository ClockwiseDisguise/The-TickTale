import type { GameInformation, NightContext, Team } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { informationRef, playerRef } from '../ability/ability.js';
import { deliverExperimentalInformation, firstInformationHooks } from '../ability/experimental-information.js';

async function learnPlayers(ctx: NightContext): Promise<void> {
  await ctx.action.run('information', async () => {
    const teams = new Map<number, Team>();
    for (const player of ctx.players) teams.set(player.seat,
      (await ctx.registration.identity(playerRef(player), 'role', 'firstNightInformation')).team);
    const all: GameInformation[] = [];
    const truthful: GameInformation[] = [];
    for (let first = 0; first < ctx.players.length; first++) for (let second = first + 1; second < ctx.players.length; second++) {
      const players = [ctx.players[first]!, ctx.players[second]!] as const;
      const message: GameInformation = { type: 'knightPlayers', players: [informationRef(players[0]), informationRef(players[1])] };
      all.push(message);
      if (players.every(player => teams.get(player.seat) !== 'demon')) truthful.push(message);
    }
    await deliverExperimentalInformation(ctx, { label: '骑士', all, truthful, consideredSeats: ctx.players.map(player => player.seat) });
  });
}

export const knight = defineCharacter('knight', '骑士', {
  team: 'townsfolk', firstNightOrder: 272,
  hooks: firstInformationHooks('knightInformationDelivered', 272, learnPlayers),
});
