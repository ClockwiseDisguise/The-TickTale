import type { PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { impaired, playerRef } from '../ability/ability.js';
import { snvDemonKill } from '../ability/snv-conditions.js';

function candidates(ctx:PluginContext) {
  return ctx.players.filter(p => p.alive && p.team === 'minion' && ctx.abilityIsEffective(p,p.role)
    && !ctx.abilitySpent?.(p) && !ctx.interactions.informationPrerequisite('taowu.exclude.'+p.role));
}

export const taowu = defineCharacter('taowu','梼杌',{
  team:'demon',firstNightOrder:30,order:192,recognition:{bluffs:false,project:(_ctx,plan) => plan},
  informationReception:(_ctx,info) => !['teamRecognition','evilRecognition','demonBluffs'].includes(info.type),
  hooks:{
    onNight:ctx => snvDemonKill(ctx,'梼杌'),
    onExecutionCommitted:async (ctx,event) => {
      if (ctx.self.seat !== event.player.seat || ctx.ability.mode !== 'actual') return;
      if (ctx.abilityProviders('organgrinder').some(p => ctx.abilityIsEffective(p,'organgrinder'))
        && ctx.interactions.informationPrerequisite('taowu.conceal')) await ctx.gameFlags.set('execution.conceal',ctx.self.seat);
    },
    onSubstituteDeath:async (ctx,intent) => {
      if (intent.target.seat !== ctx.self.seat || !ctx.self.alive || !ctx.ability.active || impaired(ctx)) return false;
      const pool = candidates(ctx);
      if (!pool.length) return false;
      return ctx.action.run('sacrifice',async () => {
        const [choice] = await ctx.storyteller.decide({type:'choosePlayer',prompt:'梼杌：选择一名仍具有能力的存活爪牙失去能力，使梼杌免死。',
          candidates:pool.map(playerRef),count:{min:1,max:1}});
        const target = candidates(ctx).find(p => p.seat === choice?.seat);
        if (!target) return false;
        await ctx.silenceAbility(target,{untilDeparture:true});
        if (target.role === 'marionette' && ctx.interactions.informationPrerequisite('taowu.marionette'))
          await ctx.inform({type:'playerRole',player:{seat:target.seat},role:'marionette'});
        ctx.action.resolve({outcome:'effective',targetSeat:target.seat});
        return true;
      });
    },
    onAbilityLost:async ctx => { await ctx.releaseSilencedAbilities(); },
  },
});
