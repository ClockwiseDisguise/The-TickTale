import type { PluginContext, PluginPlayer } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { impaired, playerRef } from '../ability/ability.js';
import { countLivingPlayers } from '../ability/living-players.js';
import { informChangedRoles } from '../ability/role-mutation.js';
import { canInheritDemon } from './scarlet-woman.js';

async function die(ctx:PluginContext, target:PluginPlayer, retain:boolean) {
  return ctx.kill(target,{beforeLethal:async () => {
    // Only an actual lethal hit can trigger succession or grant the temporary retention.
    if (retain && target.team === 'demon' && countLivingPlayers(ctx) >= 5 && ctx.interactions.informationPrerequisite('mengpo.scarlet')) {
      const heir = ctx.players.find(p => p.role === 'scarlet-woman' && ctx.abilityIsEffective(p,p.role) && canInheritDemon(ctx,p,target));
      if (heir) await informChangedRoles(ctx,await ctx.changeRoles([{seat:target.seat,nextRole:heir.role},{seat:heir.seat,nextRole:target.role}]));
    }
    if (retain && target.seat !== ctx.self.seat) {
      await ctx.retainAbility(target,undefined,{untilDusk:true});
      await ctx.update(d => { d.state.mengpoKept = target.seat; });
    }
  }});
}

export const mengpo = defineCharacter('mengpo','孟婆',{
  team:'minion',order:60,
  hooks:{
    onAbilityLost:async ctx => {
      const seat = ctx.state.mengpoKept;
      if (typeof seat !== 'number') return;
      await ctx.update(d => { delete d.state.mengpoKept; });
      await ctx.releaseRetainedAbility({seat,alive:false});
    },
    onDusk:async ctx => { if (ctx.state.mengpoKept) await ctx.update(d => { delete d.state.mengpoKept; }); },
    onNight:ctx => ctx.action.run('offer',async () => {
      const choice = await ctx.choose.player({prompt:'孟婆：可以选择一名存活玩家，让他决定失去能力或死亡。',optional:true,
        candidates:ctx.players.filter(p => p.alive).map(playerRef)});
      if (!choice) {ctx.action.resolve({outcome:'passed'});return;}
      const target = ctx.players.find(p => p.seat === choice.seat);
      if (!target?.alive || !ctx.ability.active || impaired(ctx)) {ctx.action.resolve({outcome:'ineffective'});return;}
      if (target.role === 'poppygrower' && ctx.interactions.informationPrerequisite('mengpo.poppygrower')) {
        await ctx.informPlayer(target,{type:'roleInPlay',role:'mengpo',selected:true});
        await die(ctx,target,false);
      } else {
        const answers = await ctx.collectChoices({seats:[target.seat],mode:'sequential',visibility:'sealed',choiceContext:'孟婆',
          prompt:'孟婆选择了你。请私下决定，孟婆不会得知你的选择。',
          questionFor:() => ({type:'option',options:[{id:'forget',label:'永久失去能力，换角后也无能力'},{id:'die',label:'死亡，保留能力到下个黄昏'}]})});
        const answer = answers.get(target.seat);
        if (!answer) { ctx.action.resolve({outcome:'passed'}); return; }
        if (answer === 'die') await die(ctx,target,true);
        else {
          await ctx.silenceAbility(target,{permanent:true});
          await ctx.informPlayer(target,{type:'abilityState',active:false,permanent:true});
        }
      }
      ctx.action.resolve({outcome:'effective',targetSeat:target.seat});
    }),
  },
});
