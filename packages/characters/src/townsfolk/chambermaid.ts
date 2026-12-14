import type { NightContext } from '@ticktale/core';
import { playerRef } from '../ability/ability.js';
import { planInformation } from '../ability/information-plan.js';
import { defineCharacter } from '../define-character.js';

async function countWakes(ctx: NightContext): Promise<void> {
  const candidates = ctx.players.filter(player => player.alive && player.seat !== ctx.self.seat);
  if (candidates.length < 2) return;
  return ctx.action.run('information', async () => {
    const targets = await ctx.choose.players({ prompt: '侍女：选择除自己以外的两名存活玩家', candidates: candidates.map(playerRef), count: 2 });
    const forecast = ctx.interactions.forecastWakes();
    const seats = targets.map(target => target.seat);
    const alreadyAwake = seats.filter(seat => ctx.nightAwakened.includes(seat));
    const expectedWakes = seats.filter(seat => !alreadyAwake.includes(seat) && forecast.includes(seat));
    const count = alreadyAwake.length + expectedWakes.length;
    await planInformation(ctx, { prompt: '侍女：请选择要告知的夜醒人数。', reads: [], consideredSeats: seats,
      evaluate: () => [{ type: 'wokeCount', count }], messages: [0, 1, 2].map(count => ({ type: 'wokeCount', count })),
      referenceDetails: { targets: seats, ...(expectedWakes.length ? { expectedWakes } : {}) } });
  });
}

export const chambermaid = defineCharacter('chambermaid', '侍女', {
  team: 'townsfolk', firstNightOrder: 312, order: 312,
  hooks: { onFirstNight: countWakes, onNight: countWakes },
});
