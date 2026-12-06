import type { NightContext, PluginContext, VoteResultEvent } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { planInformation } from '../ability/information-plan.js';

interface FlowergirlRecord { day: number; demonVoted: boolean }
async function reset(ctx: PluginContext): Promise<void> {
  await ctx.update(draft => { draft.state.flowergirl = { day: ctx.clock.dayNumber, demonVoted: false } satisfies FlowergirlRecord; });
}
async function vote(ctx: PluginContext, event: VoteResultEvent): Promise<void> {
  const record = ctx.state.flowergirl as FlowergirlRecord | undefined;
  if (record?.day === ctx.clock.dayNumber && record.demonVoted) return;
  for (const ballot of event.ballots) {
    if ((await ctx.registration.identity(ballot.voter, 'role')).team === 'demon') {
      await ctx.update(draft => { draft.state.flowergirl = { day: ctx.clock.dayNumber, demonVoted: true } satisfies FlowergirlRecord; });
      return;
    }
  }
}
async function learn(ctx: NightContext): Promise<void> {
  return ctx.action.run('information', async () => {
    const record = ctx.state.flowergirl as FlowergirlRecord | undefined;
    // Historical teams preserve a Demon who voted before an ability was gained or a role changed.
    const historical = ctx.history.votes.some(vote => vote.day === ctx.clock.dayNumber && vote.teams.includes('demon'));
    const truth = { type: 'demonVoted' as const, yes: record?.day === ctx.clock.dayNumber ? record.demonVoted : historical };
    await planInformation(ctx, { prompt: '卖花女孩：选择是否有恶魔投票', reads: [], evaluate: () => [truth],
      messages: [{ type: 'demonVoted', yes: false }, { type: 'demonVoted', yes: true }] });
  });
}
export const flowergirl = defineCharacter('flowergirl', '卖花女孩', { team: 'townsfolk', order: 260, hooks: {
  onDawn: reset, onVoteResult: vote, onNight: learn,
  onAbilityLost: async (ctx, event) => { if (event.reason === 'roleChange') await ctx.update(draft => { delete draft.state.flowergirl; }); },
} });
