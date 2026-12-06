import type { GameInformation, NightContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { informationRef } from '../ability/ability.js';
import { firstInformationHooks } from '../ability/experimental-information.js';
import { planInformation } from '../ability/information-plan.js';

async function learnPlayers(ctx: NightContext): Promise<void> {
  await ctx.action.run('information', async () => {
    const all: GameInformation[] = [];
    for (let first = 0; first < ctx.players.length; first++) for (let second = first + 1; second < ctx.players.length; second++) {
      for (let third = second + 1; third < ctx.players.length; third++) {
        const players = [ctx.players[first]!, ctx.players[second]!, ctx.players[third]!] as const;
        const message: GameInformation = { type: 'noblePlayers', players: [informationRef(players[0]), informationRef(players[1]), informationRef(players[2])] };
        all.push(message);
      }
    }
    await planInformation(ctx, { prompt: '贵族：选择恰有一名邪恶玩家的三人组合', messages: all,
      reads: ctx.players.map(player => ({ player, reading: 'alignment', purpose: 'firstNightInformation' })),
      evaluate: identities => all.filter(message => message.type === 'noblePlayers' && message.players.filter(player => identities.get(player.seat)!.alignment === 'evil').length === 1),
      consideredSeats: ctx.players.map(player => player.seat) });
  });
}

export const noble = defineCharacter('noble', '贵族', {
  team: 'townsfolk', firstNightOrder: 274,
  hooks: firstInformationHooks('nobleInformationDelivered', 274, learnPlayers),
});
