import type { NightContext, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { impaired } from '../ability/ability.js';

interface YaggababbleRecord { phrase: string; phraseKey: string; allowanceDay: number; deathAllowance: number; }
const record = (ctx: PluginContext) => ctx.state.yaggababble as YaggababbleRecord | undefined;
async function initialize(ctx: NightContext): Promise<void> {
  if (record(ctx) || !ctx.self.alive || !ctx.ability.active) return;
  const phraseKey = `yaggababble.phrase:${ctx.ability.instanceId}`;
  await ctx.action.run('secretPhrase', async () => {
    const phrase = await ctx.storyteller.decide({ type:'freeform', prompt:'牙噶巴卜：设定一个可以自然说出的秘密短语', reference:{phraseKey},
      schema:{parse(value:unknown):string {if(typeof value!=='string'||!value.trim()||value.length>1000)throw new Error('秘密短语必须为1至1000字的非空文字');return value.trim();}} });
    await ctx.update(d=>{d.state.yaggababble={phrase,phraseKey,allowanceDay:ctx.clock.dayNumber,deathAllowance:0} satisfies YaggababbleRecord;});
    await ctx.inform({type:'secretPhrase',phrase}); ctx.action.resolve({outcome:'effective'});
  });
}
export const yaggababble = defineCharacter('yaggababble','牙噶巴卜',{team:'demon',firstNightOrder:114,order:182,
  hooks:{
    onFirstNight:initialize,
    onNightSchedule:view=>view.state.yaggababble||view.nightNumber===1&&!view.revived?[]:[{order:114,onRevival:'immediate',action:initialize}],
    onPhraseTriggered:async(ctx,event)=>{
      const current=record(ctx);
      if(!current||!ctx.self.alive||!ctx.ability.active||ctx.ability.mode!=='actual'||event.player.seat!==ctx.self.seat||event.phraseKey!==current.phraseKey||event.channel!=='public'||ctx.clock.phase!=='day')return;
      await ctx.update(d=>{const r=d.state.yaggababble as YaggababbleRecord;if(r.allowanceDay!==ctx.clock.dayNumber){r.allowanceDay=ctx.clock.dayNumber;r.deathAllowance=0;}r.deathAllowance+=event.count;});
    },
    onStorytellerAction:async(ctx,event)=>{
      if(event.abilityId!=='yaggababble.kill')return;
      const current=record(ctx);
      if(!current||!ctx.self.alive||!ctx.ability.active)return;
      if(!event.targets.length)return;
      if(current.allowanceDay!==ctx.clock.dayNumber||event.targets.length>current.deathAllowance)throw new Error('牙噶巴卜：死亡人数超过本日剩余额度');
      await ctx.action.run('phraseDeaths',async()=>{
        if(impaired(ctx)||ctx.clock.phase==='night'&&ctx.ability.nightWakeSuppressed){ctx.action.resolve({outcome:'ineffective',reason:impaired(ctx)?'impaired':'nightSuppressed'});return;}
        for(const target of event.targets){
          if(impaired(ctx)||!ctx.self.alive||!ctx.ability.active||ctx.clock.phase==='night'&&ctx.ability.nightWakeSuppressed)break;
          await ctx.update(d=>{(d.state.yaggababble as YaggababbleRecord).deathAllowance--;});
          if(ctx.clock.phase==='night')ctx.attack.record({kind:'attack',targets:[target.seat]});
          await ctx.kill(target,{tags:['demon-ability']});
        }
        ctx.action.resolve({outcome:'effective'});
      });
    },
    onDawn:async ctx=>{if(record(ctx))await ctx.update(d=>{const r=d.state.yaggababble as YaggababbleRecord;r.deathAllowance=0;r.allowanceDay=ctx.clock.dayNumber;});},
    onAbilityLost:async(ctx,event)=>{await ctx.update(d=>{if(event.reason==='roleChange')delete d.state.yaggababble;else if(d.state.yaggababble)(d.state.yaggababble as YaggababbleRecord).deathAllowance=0;});},
    onRevived:async ctx=>{await ctx.update(d=>{delete d.state.yaggababble;});},
  },
});
