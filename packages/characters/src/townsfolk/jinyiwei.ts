import { defineCharacter } from '../define-character.js';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';

export const jinyiwei = defineCharacter('jinyiwei','锦衣卫',{
  team:'townsfolk',order:74,
  hooks:{
    onNight:ctx => ctx.action.run('protect',async () => {
      const target = await ctx.choose.player({prompt:'锦衣卫：选择一名玩家，在下个黄昏前代其死亡。',candidates:ctx.players.map(playerRef)});
      await confirmAction(ctx,{action:'protect',targets:[target.seat],impaired:impaired(ctx)});
      await ctx.update(d => { d.state.ward = impaired(ctx) ? null : target.seat; });
      ctx.action.resolve({outcome:impaired(ctx)?'ineffective':'scheduled',targetSeat:target.seat});
    }),
    onSubstituteDeath:async (ctx,intent) => {
      const seat = intent.target.seat;
      if (seat !== ctx.state.ward || !intent.target.alive || seat === ctx.self.seat || !ctx.self.alive || !ctx.ability.active
        || impaired(ctx) || ctx.state.substituting || ctx.gameFlags.get('dagengren.final') === seat) return false;
      if ((await ctx.preview.death(ctx.self)).protected) return false;
      await ctx.update(d => { d.state.substituting = true; });
      try {
        return await ctx.action.run('sacrifice',async () => {
          const result = await ctx.kill(ctx.self);
          const saved = result.actuallyDied.some(p => p.seat === ctx.self.seat);
          ctx.action.resolve({outcome:saved ? 'effective':'noChange',targetSeat:seat});
          return saved;
        });
      } finally { await ctx.update(d => { delete d.state.substituting; }); }
    },
    onDusk:async ctx => { await ctx.update(d => { delete d.state.ward; }); },
    onAbilityLost:async ctx => { await ctx.update(d => { delete d.state.ward; }); },
  },
});
