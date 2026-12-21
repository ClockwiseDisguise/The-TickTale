import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';
import { characterSetupModifiers } from '../setup-modifiers.js';
import { outsiderDiedToday } from '../minions/godfather.js';

export const qiongqi = defineCharacter('qiongqi','穷奇',{
  team:'demon',order:188,setup:characterSetupModifiers.qiongqi,
  hooks:{
    onNight:ctx => ctx.action.run('kill',async () => {
      const target = await ctx.choose.player({prompt:'穷奇：选择一名玩家，使其死亡',candidates:ctx.players.map(playerRef)});
      ctx.attack.record({kind:'attack',targets:[target.seat]});
      const special = await outsiderDiedToday(ctx);
      await confirmAction(ctx,{action:'kill',targets:[target.seat],special,impaired:impaired(ctx),...await ctx.preview.death(target,{tags:['demon-ability']})});
      if (impaired(ctx) || !ctx.ability.active) {ctx.action.resolve({outcome:'ineffective',targetSeat:target.seat});return;}
      const result = await ctx.kill(target,{tags:['demon-ability'],concealWhileActive:special});
      const killed = result.actuallyDied.some(p=>p.seat===target.seat);
      if (special && killed) await ctx.update(d => {d.state.second = {night:ctx.nightNumber,excluded:target.seat};});
      ctx.action.resolve({outcome:killed?'effective':'noChange',targetSeat:target.seat});
    }),
    onNightResolve:async (ctx,event) => {
      const extra = ctx.state.second as {night:number;excluded:number}|undefined;
      if (extra) await ctx.update(d=>{delete d.state.second;});
      if (ctx.nightNumber < 2 || impaired(ctx) || !ctx.ability.active || !ctx.self.alive) return;
      if (extra?.night !== ctx.nightNumber && !(event.wake === 'suppressed' && await outsiderDiedToday(ctx))) return;
      const candidates = ctx.players.filter(p => p.alive && p.seat !== extra?.excluded).map(playerRef);
      if (!candidates.length) return;
      await ctx.action.run('extraDeath',async () => {
        const [target] = await ctx.storyteller.decide({type:'choosePlayer',count:{min:1,max:1},candidates,
          prompt:'穷奇：白天有外来者死亡。请选择另一名玩家死亡，可选择已死亡但仍被视为存活的玩家。'});
        if (!target) return;
        const result = await ctx.kill(target,{tags:['demon-ability']});
        ctx.action.resolve({outcome:result.actuallyDied.length?'effective':'noChange',targetSeat:target.seat});
      });
    },
  },
});
