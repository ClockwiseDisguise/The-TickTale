import type { PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { impaired } from '../ability/ability.js';
import { booleanRuling } from '../ability/storyteller-questions.js';

async function exception(ctx: PluginContext, seat: number, effect: 'death'|'poisoned'|'drunk', source: number|null) {
  const key = 'chongfei.spent.' + ctx.ability.instanceId;
  if (seat !== ctx.self.seat || !ctx.self.alive || impaired(ctx) || !ctx.ability.active || ctx.gameFlags.get(key)) return false;
  const label = {death:'死亡',poisoned:'中毒',drunk:'醉酒'}[effect];
  return ctx.action.run('exception',async () => {
    const used = await ctx.storyteller.decide(booleanRuling(
      seat + ' 号宠妃即将' + label + '。是否使用唯一一次破例阻止此事？',
      '破例阻止' + label, '保留机会', {effect,sourceSeat:source,targetSeat:seat}));
    if (used) {
      // A status ruling runs with a pending status draft. Never start a nested status edit here.
      await ctx.gameFlags.set(key,true);
      ctx.action.rule({type:'rule.applied',rule:'abilityConsumed',targetSeat:seat});
      await ctx.inform({type:'chongfeiException',effect});
    }
    ctx.action.resolve({outcome:used ? 'effective':'passed',targetSeat:seat});
    return used;
  });
}

export const chongfei = defineCharacter('chongfei','宠妃',{
  team:'townsfolk',
  hooks:{
    onPreventDeath:(ctx,intent) => exception(ctx,intent.target.seat,'death',intent.sourceSeat),
    onBeforeStatus:(ctx,intent) => exception(ctx,intent.target.seat,intent.kind,intent.source.seat),
  },
});
