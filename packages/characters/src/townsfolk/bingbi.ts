import type { PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { informationRef } from '../ability/ability.js';
import { planInformation } from '../ability/information-plan.js';

async function learn(ctx: PluginContext, alignment: 'good' | 'evil') {
  await ctx.action.run('deathInformation', async () => {
    ctx.awakenSelf();
    const messages = ctx.players.map(p => ({ type: 'bingbiPlayer' as const, player: informationRef(p) }));
    await planInformation(ctx, {
      prompt: `秉笔：选择一名${alignment === 'good' ? '善良' : '邪恶'}玩家告知秉笔`,
      messages, reads: ctx.players.map(player => ({ player, reading: 'alignment' })),
      registrationEquivalence: identity => identity.alignment,
      evaluate: identities => messages.filter(m => identities.get(m.player.seat)!.alignment === alignment),
      consideredSeats: ctx.players.map(player => player.seat),
    });
  });
}

async function clear(ctx: PluginContext) {
  if (ctx.state.bingbiPending) await ctx.update(draft => { delete draft.state.bingbiPending; });
}

export const bingbi = defineCharacter('bingbi', '秉笔', {
  team: 'townsfolk', actsWhileDead: true, order: 234,
  hooks: {
    onDeath: async (ctx, event) => {
      if (event.phase === 'day') await ctx.update(draft => { draft.state.bingbiPending = true; });
      else await learn(ctx, 'evil');
    },
    onNightSchedule: view => view.state.bingbiPending ? [{
      order: 234, action: async ctx => {
        if (!ctx.state.bingbiPending) return;
        await clear(ctx);
        await learn(ctx, 'good');
      },
    }] : [],
    onAbilityLost: async (ctx, event) => { if (event.reason === 'roleChange') await clear(ctx); },
  },
});
