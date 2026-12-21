import type { NightContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { firstInformationHooks } from '../ability/experimental-information.js';
import { planInformation } from '../ability/information-plan.js';
import { forcedFalseInformation } from '../ability/ability.js';

async function learn(ctx: NightContext) {
  await ctx.action.run('information', async () => {
    const circle = [...ctx.players].sort((a,b) => a.seat - b.seat);
    const origin = circle.findIndex(p => p.seat === ctx.self.seat);
    const others = [...circle.slice(origin + 1), ...circle.slice(0, origin)];
    const all = (['clockwise','counterclockwise','equal'] as const).map(direction => ({ type: 'qintianjianDirection' as const, direction }));
    await planInformation(ctx, {
      prompt: '钦天监：最近的邪恶玩家在哪一侧？相邻有邪恶玩家时必须告知错误结果。',
      reads: others.map(player => ({player, reading:'alignment', purpose:'firstNightInformation'})),
      messages: all, consideredSeats: others.map(p => p.seat),
      evaluate: identities => {
        const evil = others.map(p => identities.get(p.seat)!.alignment === 'evil');
        const right = evil.indexOf(true) + 1;
        const left = right === 0 ? 0 : evil.length - evil.lastIndexOf(true);
        const truth = all[right === left ? 2 : right < left ? 0 : 1]!;
        // A Vortox and an adjacent evil both require a lie, never a double inversion.
        return !forcedFalseInformation(ctx) && (right === 1 || left === 1) ? all.filter(m => m !== truth) : [truth];
      },
    });
  });
}

export const qintianjian = defineCharacter('qintianjian', '钦天监', {
  team: 'townsfolk', firstNightOrder: 302,
  hooks: firstInformationHooks('stargazerInformed', 302, learn),
});
