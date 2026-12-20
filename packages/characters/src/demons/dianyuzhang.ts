import type { NightContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { impaired, confirmAction, playerRef } from '../ability/ability.js';
import { orderedAttacks } from '../ability/ordered-attacks.js';

async function sentence(ctx: NightContext) {
  await ctx.action.run('sentence', async () => {
    const prior = ctx.state.sentence as { night: number; seats: number[] } | undefined;
    const next = await ctx.choose.players({ candidates: ctx.players.map(playerRef), count: Math.min(3, ctx.players.length), minCount: 1,
      prompt: '典狱长：选择一至三名玩家，明晚对这组玩家判罚' });
    const seats = next.map(p => p.seat);
    const previous = prior?.night === ctx.nightNumber - 1 ? prior.seats : [];
    const executed = ctx.history.deaths.filter(d => d.day === ctx.clock.dayNumber && d.phase === 'day'
      && d.tags.includes('execution') && previous.includes(d.seat)).map(d => d.seat);
    await confirmAction(ctx, { action: 'sentence', targets: seats, previous, executed, impaired: impaired(ctx) });
    if (ctx.ability.active) await ctx.update(d => { d.state.sentence = { night: ctx.nightNumber, seats }; });
    if (impaired(ctx) || !ctx.ability.active || !previous.length) {
      ctx.action.resolve({ outcome: impaired(ctx) || !ctx.ability.active ? 'ineffective' : 'effective' });
      return;
    }
    const group = previous.filter(s => !executed.includes(s)).map(s => playerRef(ctx.players.find(p => p.seat === s)!));
    const targets = executed.length || group.length <= 1 ? group : await ctx.storyteller.decide({
      type: 'choosePlayer', prompt: '上组无人死于处决。请选择其中一人死亡。', candidates: group, count: { min: 1, max: 1 } });
    ctx.attack.record({ kind: 'attack', targets: targets.map(p => p.seat) });
    if (!targets.length) ctx.action.resolve({ outcome: 'noChange' });
    await orderedAttacks(ctx, targets);
  });
}
export const dianyuzhang = defineCharacter('dianyuzhang', '典狱长', {
  team: 'demon', firstNightOrder: 116, order: 200,
  hooks: { onFirstNight: sentence, onNight: sentence,
    onAbilityLost: async ctx => { await ctx.update(d => { delete d.state.sentence; }); } },
});
