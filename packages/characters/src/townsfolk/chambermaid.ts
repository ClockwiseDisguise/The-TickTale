import type { NightContext } from '@ticktale/core';
import { learnInformation, playerRef } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';

async function countWakes(ctx: NightContext): Promise<void> {
  const candidates = ctx.players.filter(player => player.alive && player.seat !== ctx.self.seat);
  if (candidates.length < 2) return;
  return ctx.action.run('information', async () => {
    const targets = await ctx.choose.players({ prompt: '侍女：选择除自己以外的两名存活玩家', candidates: candidates.map(playerRef), count: 2 });
    const forecast = ctx.interactions.forecastWakes();
    const count = targets.filter(target => ctx.nightAwakened.includes(target.seat) || forecast.includes(target.seat)).length;
    await learnInformation(ctx, { type: 'wokeCount', count }, { consideredSeats: targets.map(target => target.seat) });
  });
}

export const chambermaid = defineCharacter('chambermaid', '侍女', {
  team: 'townsfolk', firstNightOrder: 312, order: 312,
  hooks: { onFirstNight: countWakes, onNight: countWakes },
});
