import { defineCharacter } from '../define-character.js';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';

interface Record { night:number; seat:number }
export const yangguren = defineCharacter('yangguren', '养蛊人', {
  team:'minion', order:208, actsWhileDead:true,
  hooks:{
    onNominationAccepted: async (ctx, {nominator, nominee}) => {
      if (nominee.seat !== ctx.self.seat || !ctx.self.alive || !ctx.ability.active) return;
      const prior = (ctx.state.retaliation as readonly Record[] | undefined) ?? [];
      await ctx.update(d => {
        d.state.retaliation = [...prior.map(r => ({...r})), {night:ctx.clock.nightNumber,seat:nominator.seat}];
      });
    },
    onNight: async ctx => {
      const records = ctx.state.retaliation as readonly Record[] | undefined;
      if (!records) return;
      await ctx.update(d => { delete d.state.retaliation; });
      for (const record of records.filter(r => r.night === ctx.nightNumber)) {
        const target = ctx.players.find(p => p.seat === record.seat);
        if (!target || !ctx.ability.active || impaired(ctx)) continue;
        await ctx.action.run('kill', async () => {
          await confirmAction(ctx, {action:'kill',targets:[record.seat], ...await ctx.preview.death(target)});
          const result = await ctx.kill(playerRef(target));
          ctx.action.resolve({outcome:result.actuallyDied.length ? 'effective' : 'noChange',targetSeat:record.seat});
        });
        if (await ctx.checkWin()) return;
      }
    },
    onAbilityLost: async (ctx,e) => {
      if (e.reason === 'roleChange') await ctx.update(d => { delete d.state.retaliation; });
    },
  },
});
