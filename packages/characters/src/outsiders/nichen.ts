import type { NightContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { turnEvil } from '../ability/turn-evil.js';

async function act(ctx: NightContext) {
  if (ctx.state.turncoatPending) {
    const {seat, night} = ctx.state.turncoatPending as {seat:number;night:number};
    await ctx.update(d => { delete d.state.turncoatPending; });
    if (night === ctx.nightNumber) await turnEvil(ctx, seat);
    return;
  }
  if (!ctx.self.alive || ctx.state.turncoat !== undefined || !ctx.ability.active) return;
  await ctx.action.run('pair', async () => {
    const target = await ctx.choose.player({prompt:'逆臣：请选择另一名玩家', candidates:ctx.players.filter(p => p.seat !== ctx.self.seat).map(playerRef)});
    await confirmAction(ctx, {action:'pair', targets:[target.seat], impaired:impaired(ctx)});
    await ctx.update(d => { d.state.turncoat = target.seat; });
    ctx.action.resolve({outcome:'scheduled', targetSeat:target.seat});
  });
}

export const nichen = defineCharacter('nichen', '逆臣', {
  team:'outsider', firstNightOrder:134, order:134, actsWhileDead:true,
  hooks:{
    onFirstNight:act, onNight:act,
    onOtherDeath: async (ctx, event) => {
      if (!ctx.self.alive || event.player.seat !== ctx.state.turncoat || !event.tags.includes('execution')) return;
      await ctx.update(d => {
        d.state.turncoat = 0;
        if (!impaired(ctx)) d.state.turncoatPending = {seat:ctx.self.seat, night:ctx.clock.nightNumber};
      });
    },
    onDeath: async (ctx, event) => {
      const seat = ctx.state.turncoat;
      await ctx.update(d => {
        d.state.turncoat = 0;
        if (typeof seat === 'number' && seat && event.tags.includes('execution') && !impaired(ctx))
          d.state.turncoatPending = {seat,night:ctx.clock.nightNumber};
        else delete d.state.turncoatPending;
      });
    },
    onAbilityLost: async (ctx, e) => {
      if (e.reason === 'roleChange') await ctx.update(d => { delete d.state.turncoat; delete d.state.turncoatPending; });
    },
  },
});
