import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
import { impaired, playerRef } from '../../ability/ability.js';

export const bountyHunterPhilosopher: InteractionRule = { ...getInteractionDescription('bounty-hunter-philosopher'), hooks: { onAbilityAcquired: async ctx => {
    if (ctx.ability.role !== 'bountyhunter' || ctx.self.role !== 'philosopher' || impaired(ctx) || !ctx.ability.active || ctx.state.philosopherBountyHunterApplied) return;
    await ctx.action.run('alignment', async () => {
      const candidates = ctx.players.filter(p => p.team === 'townsfolk' && p.alignment === 'good');
      if (!candidates.length) return;
      const [target] = await ctx.storyteller.decide({ type: 'choosePlayer', prompt: '哲学家获得赏金猎人能力：可选择一名镇民变邪恶，也可跳过', candidates: candidates.map(playerRef), count: { min: 0, max: 1 } });
      await ctx.update(d => { d.state.philosopherBountyHunterApplied = true; });
      if (!target) return;
      await ctx.changeAlignment(target, 'evil'); await ctx.informPlayer(target, { type: 'identity', role: ctx.players.find(p => p.seat === target.seat)!.role, alignment: 'evil' });
    });
  } } };
