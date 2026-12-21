import type { DeathIntent, NightContext, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { impaired } from '../ability/ability.js';
import { rememberGuard } from '../ability/huadeng-circle.js';
import { booleanRuling } from '../ability/storyteller-questions.js';

async function finish(ctx: NightContext) {
  if (!ctx.self.alive || !ctx.ability.active || impaired(ctx) || ctx.state.hitNight !== ctx.nightNumber) return;
  await ctx.action.run('settle',async () => {
    const die = await ctx.storyteller.decide(booleanRuling('打更人猜中首死距离。今晚结束前是否令他死亡？','令打更人死亡','让他存活'));
    if (!die) { ctx.action.resolve({outcome:'passed'}); return; }
    await ctx.gameFlags.set('dagengren.final',ctx.self.seat);
    try {
      const result = await ctx.kill(ctx.self);
      ctx.action.resolve({outcome:result.actuallyDied.length?'effective':'noChange',targetSeat:ctx.self.seat});
    } finally { await ctx.gameFlags.set('dagengren.final',null); }
  });
}

function shield(ctx: PluginContext, intent: DeathIntent) {
  return ctx.clock.phase === 'night' && ctx.state.hitNight === ctx.clock.nightNumber && !impaired(ctx)
    && ctx.gameFlags.get('dagengren.final') !== intent.target.seat;
}

export const dagengren = defineCharacter('dagengren','打更人',{
  team:'townsfolk',order:72,
  hooks:{
    onNight:ctx => ctx.action.run('guess',async () => {
      const circle = [...ctx.players].sort((a,b) => a.seat-b.seat);
      const origin = circle.findIndex(p => p.seat === ctx.self.seat);
      const options = Array.from({length:Math.floor(circle.length/2)+1},(_,i) => ({id:String(i),label:i ? '距离 '+i:'距离 0（自己）'}));
      ctx.awakenSelf();
      const guess = await ctx.collectChoices({seats:[ctx.self.seat],mode:'sequential',visibility:'sealed',choiceContext:'打更人',
        prompt:'打更人：猜测今晚第一名将要死亡的玩家与你的距离。死者也计入座次。',
        questionFor:() => ({type:'option',options})});
      const distance = Number(guess.get(ctx.self.seat));
      const targets = circle.filter((_,i) => Math.min(Math.abs(i-origin),circle.length-Math.abs(i-origin)) === distance).map(p => p.seat);
      const eligible = !impaired(ctx) && ctx.ability.active && targets.length > 0;
      await ctx.update(d => { d.state.watch = eligible ? targets : []; d.state.watchNight = ctx.nightNumber; });
      await rememberGuard(ctx,eligible ? targets : []);
      if (eligible) ctx.night.insert(finish,{order:Number.MAX_SAFE_INTEGER});
      ctx.action.resolve({outcome:eligible?'scheduled':'ineffective'});
    }),
    onFirstLethal:async (ctx,intent,piercing) => {
      if (ctx.clock.phase !== 'night' || ctx.state.watchNight !== ctx.clock.nightNumber) return false;
      const targets = ctx.state.watch as readonly number[];
      const hit = !piercing && !impaired(ctx) && targets.includes(intent.target.seat);
      await ctx.update(d => {
        delete d.state.watchNight;
        if (hit) d.state.hitNight = ctx.clock.nightNumber;
      });
      return hit;
    },
    passive:{deathPreview:shield,deathImmunity:shield},
    onAbilityLost:async ctx => { await ctx.update(d => { delete d.state.watchNight; delete d.state.hitNight; }); },
  },
});
