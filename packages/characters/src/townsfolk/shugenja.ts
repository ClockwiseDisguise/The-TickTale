import type { GameInformation, NightContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { firstInformationHooks } from '../ability/experimental-information.js';
import { planInformation } from '../ability/information-plan.js';

async function learnDirection(ctx: NightContext): Promise<void> {
  await ctx.action.run('information', async () => {
    const count = ctx.players.length;
    const self = ctx.players.findIndex(player => player.seat === ctx.self.seat);
    const all: GameInformation[] = [{ type: 'shugenjaDirection', direction: 'clockwise' }, { type: 'shugenjaDirection', direction: 'counterclockwise' }];
    // Equal distances (also no registered evil, or an evil self) have no unique direction.
    // The official ability explicitly makes tied information arbitrary, including Vortox.
    await planInformation(ctx, { prompt: '修行者：选择距离最近邪恶玩家的方向', messages: all,
      reads: ctx.players.map(player => ({ player, reading: 'alignment', purpose: 'firstNightInformation' })),
      evaluate: identities => {
        let clockwise = Infinity; let counterclockwise = Infinity;
        for (let index = 0; index < count; index++) {
          if (identities.get(ctx.players[index]!.seat)!.alignment !== 'evil') continue;
          clockwise = Math.min(clockwise, (index - self + count) % count);
          counterclockwise = Math.min(counterclockwise, (self - index + count) % count);
        }
        const arbitrary = clockwise === counterclockwise;
        return { truthful: arbitrary ? all : [all[clockwise < counterclockwise ? 0 : 1]!], arbitrary };
      }, consideredSeats: ctx.players.map(player => player.seat) });
  });
}

export const shugenja = defineCharacter('shugenja', '修行者', {
  team: 'townsfolk', firstNightOrder: 300,
  hooks: firstInformationHooks('shugenjaInformationDelivered', 300, learnDirection),
});
