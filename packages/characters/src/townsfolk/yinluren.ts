import type { NightContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { playerRef } from '../ability/ability.js';
import { planInformation } from '../ability/information-plan.js';

async function guide(ctx: NightContext) {
  const candidates = ctx.players.filter(p => p.seat !== ctx.self.seat).map(playerRef);
  if (!candidates.length) return;
  await ctx.action.run('information', async () => {
    const selected = await ctx.choose.players({
      prompt: '引路人：选择一至三名其他玩家，查验今晚是否有邪恶玩家的能力选择或影响了他们',
      candidates, count: Math.min(3, candidates.length), minCount: 1,
    });
    const seats = selected.map(p => p.seat);
    const history = ctx.history.nightInteractions;
    const yes = history.some(hit => hit.alignment === 'evil' && seats.includes(hit.target))
      || ctx.interactions.informationPrerequisite('yinluren.mathematician') === true && ctx.players.some(p =>
        seats.includes(p.seat) && p.role === 'mathematician' && p.alive &&
        ctx.effectsFor(p).some(e => e.state === 'active' && ctx.players.some(source => source.seat === e.source.seat && source.alignment === 'evil')));
    await planInformation(ctx, {
      prompt: '引路人：今晚邪恶一方是否选择或影响了其中至少一人？',
      reads: [], evaluate: () => [{ type: 'yinlurenHit', yes }], consideredSeats: seats,
      messages: [{ type: 'yinlurenHit', yes: false }, { type: 'yinlurenHit', yes: true }],
    });
  });
}

export const yinluren = defineCharacter('yinluren', '引路人', {
  team: 'townsfolk', firstNightOrder: 314, order: 314,
  hooks: { onFirstNight: guide, onNight: guide,
    passive: { expectedNightWake: ctx => ctx.self.alive && ctx.ability.active } },
});
