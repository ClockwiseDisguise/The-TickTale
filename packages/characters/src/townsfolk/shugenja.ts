import type { GameInformation, NightContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { playerRef } from '../ability/ability.js';
import { deliverExperimentalInformation, firstInformationHooks } from '../ability/experimental-information.js';

async function learnDirection(ctx: NightContext): Promise<void> {
  await ctx.action.run('information', async () => {
    const count = ctx.players.length;
    const self = ctx.players.findIndex(player => player.seat === ctx.self.seat);
    let clockwise = Infinity;
    let counterclockwise = Infinity;
    for (let index = 0; index < count; index++) {
      const player = ctx.players[index]!;
      if ((await ctx.registration.identity(playerRef(player), 'alignment', 'firstNightInformation')).alignment !== 'evil') continue;
      clockwise = Math.min(clockwise, (index - self + count) % count);
      counterclockwise = Math.min(counterclockwise, (self - index + count) % count);
    }
    const all: GameInformation[] = [{ type: 'shugenjaDirection', direction: 'clockwise' }, { type: 'shugenjaDirection', direction: 'counterclockwise' }];
    // Equal distances (also no registered evil, or an evil self) have no unique direction.
    // The official ability explicitly makes tied information arbitrary, including Vortox.
    const arbitrary = clockwise === counterclockwise;
    const truthful = arbitrary ? all : [all[clockwise < counterclockwise ? 0 : 1]!];
    await deliverExperimentalInformation(ctx, { label: '修行者', all, truthful, arbitrary,
      consideredSeats: ctx.players.map(player => player.seat) });
  });
}

export const shugenja = defineCharacter('shugenja', '修行者', {
  team: 'townsfolk', firstNightOrder: 300,
  hooks: firstInformationHooks('shugenjaInformationDelivered', 300, learnDirection),
});
