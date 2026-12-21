import type { NightContext, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { turnEvil } from '../ability/turn-evil.js';

async function notify(ctx: PluginContext) {
  if (ctx.clock.phase !== 'night' || !ctx.self.alive || !ctx.ability.active || impaired(ctx) || ctx.state.vixenNotified) return;
  const target = ctx.players.find(p => p.seat === ctx.state.vixen);
  if (!target) return;
  await ctx.informPlayer(playerRef(target), { type:'roleInPlay', role:'humeiniang' });
  await ctx.update(d => { d.state.vixenNotified = true; });
}
async function act(ctx: NightContext) {
  if (ctx.state.vixenExecution === ctx.nightNumber && typeof ctx.state.vixen === 'number') {
    const seat = ctx.state.vixen;
    await ctx.update(d => { delete d.state.vixenExecution; });
    await turnEvil(ctx,seat);
    return;
  }
  if (!ctx.self.alive || !ctx.ability.active) return;
  if (!ctx.state.vixen) await ctx.action.run('charm', async () => {
    const target = await ctx.choose.player({prompt:'狐媚娘：选择一名玩家，他会知道狐媚娘在场',candidates:ctx.players.map(playerRef)});
    await confirmAction(ctx,{action:'charm', targets:[target.seat],impaired:impaired(ctx)});
    await ctx.update(d => { d.state.vixen = target.seat; });
    await notify(ctx);
    ctx.action.resolve({outcome:ctx.state.vixenNotified ? 'effective' : 'scheduled',targetSeat:target.seat});
  });
  else await notify(ctx);
}

export const humeiniang = defineCharacter('humeiniang','狐媚娘',{
  team:'minion', firstNightOrder:110, order:110, actsWhileDead:true,
  hooks:{
    onFirstNight:act, onNight:act,
    onStatusChanged:async (ctx,e) => { if (e.player.seat === ctx.self.seat) await notify(ctx); },
    onDeath:async (ctx,e) => {
      if (e.tags.includes('execution') && !impaired(ctx) && ctx.players.some(p => p.seat === ctx.state.vixen && p.alignment === 'good'))
        await ctx.update(d => { d.state.vixenExecution = ctx.clock.nightNumber; });
    },
    onAbilityLost:async (ctx,e) => {
      if (e.reason === 'roleChange') await ctx.update(d => {
        delete d.state.vixen; delete d.state.vixenNotified; delete d.state.vixenExecution;
      });
    },
  },
});
