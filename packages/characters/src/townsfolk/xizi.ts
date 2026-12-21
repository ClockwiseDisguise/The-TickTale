import { requestDemons } from '../ability/xizi-request.js';
import type { PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { informChangedRoles } from '../ability/role-mutation.js';
import { privateVisitStages } from '../ability/day-knowledge.js';

async function recognize(ctx:PluginContext) {
  const group = ctx.players.filter(p => p.role === 'xizi');
  const key = group.map(p => ctx.abilityInstanceIdFor(p)).join(',');
  if (!group.length || ctx.gameFlags.get('xizi.recognized') === key) return;
  await ctx.gameFlags.set('xizi.recognized',key);
  for (const member of group) {
    await ctx.informAbilityPlayer(member,{type:'alignmentPlayers',alignment:'good',
      players:group.filter(p => p.seat !== member.seat).map(p => ({seat:p.seat}))});
  }
}

// The original deal already uses the replacement tokens. Later acquisition
// changes every eligible seat in a single batch, including a Philosopher.
async function join(ctx:PluginContext) {
  if (ctx.ability.mode !== 'actual' || ctx.inPreSetup || ctx.gameFlags.get('xizi.changing')) return;
  const others = ctx.players.filter(p => p.alignment === 'good' && p.team !== 'traveler' && p.role !== 'xizi');
  if (!others.length) return;
  await ctx.gameFlags.set('xizi.changing',true);
  try {
    const changed = await ctx.changeRoles(others.map(p => ({seat:p.seat,nextRole:'xizi'})));
    await informChangedRoles(ctx,changed);
    await recognize(ctx);
  } finally { await ctx.gameFlags.set('xizi.changing',false); }
}

export const xizi = defineCharacter('xizi','戏子',{
  team:'townsfolk',actsWhileDead:true,firstNightOrder:38,
  setup:{rules:['replace-good-with-self'],maxInstances:20},
  dayAbilities:{visits:[{id:'xiziDeath',matches:r => r.type === 'xiziDeath',allowDead:true,
    scriptRequest:{role:'xizi',actors:requestDemons},
    stages:[...privateVisitStages,'accepting','debate','vote']}]},
  hooks:{
    onSetup:join,
    onFirstNight:async ctx => { if (ctx.ability.mode === 'actual') await recognize(ctx); },
    winTransform:(ctx,verdict) => {
      if (ctx.ability.mode !== 'actual' || ctx.self.role !== 'xizi' || verdict.reason.startsWith('xizi-inverted:')
        || ctx.interactions.informationPrerequisite('xizi.exempt.'+verdict.reason)) return verdict;
      return {...verdict,winner:verdict.winner === 'good' ? 'evil':'good',reason:'xizi-inverted:'+verdict.reason};
    },
  },
});
