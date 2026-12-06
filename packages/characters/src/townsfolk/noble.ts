import type { Alignment, GameInformation, NightContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { informationRef, playerRef } from '../ability/ability.js';
import { deliverExperimentalInformation, firstInformationHooks } from '../ability/experimental-information.js';

async function learnPlayers(ctx: NightContext): Promise<void> {
  await ctx.action.run('information', async () => {
    const alignments = new Map<number, Alignment>();
    for (const player of ctx.players) alignments.set(player.seat,
      (await ctx.registration.identity(playerRef(player), 'alignment', 'firstNightInformation')).alignment);
    const all: GameInformation[] = [];
    const truthful: GameInformation[] = [];
    for (let first = 0; first < ctx.players.length; first++) for (let second = first + 1; second < ctx.players.length; second++) {
      for (let third = second + 1; third < ctx.players.length; third++) {
        const players = [ctx.players[first]!, ctx.players[second]!, ctx.players[third]!] as const;
        const message: GameInformation = { type: 'noblePlayers', players: [informationRef(players[0]), informationRef(players[1]), informationRef(players[2])] };
        all.push(message);
        if (players.filter(player => alignments.get(player.seat) === 'evil').length === 1) truthful.push(message);
      }
    }
    await deliverExperimentalInformation(ctx, { label: '贵族', all, truthful, consideredSeats: ctx.players.map(player => player.seat) });
  });
}

export const noble = defineCharacter('noble', '贵族', {
  team: 'townsfolk', firstNightOrder: 274,
  hooks: firstInformationHooks('nobleInformationDelivered', 274, learnPlayers),
});
