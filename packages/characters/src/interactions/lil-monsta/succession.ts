import type {InteractionRule} from '@ticktale/core';
import { eligibleMortician } from '../../outsiders/rulianshi.js';
import {getInteractionDescription} from '@ticktale/content/interaction-rules';
export const lilMonstaScarletWoman:InteractionRule={...getInteractionDescription('lil-monsta-scarlet-woman'),support:'automatic',hooks:{onEvent:async(ctx,event)=>{
  if(ctx.ability.role!=='lil-monsta'||ctx.ability.mode!=='actual'||event.type!=='otherDeath')return;
  const holder=ctx.demonHolder();if(!holder||holder.alive||holder.seat!==event.event.player.seat||eligibleMortician(ctx,event.event))return;
  if(ctx.players.filter(player=>player.alive&&player.team!=='traveler'&&player.team!=='fabled').length<4)return;
  const successors=ctx.players.filter(player=>player.role==='scarlet-woman'&&player.alive&&ctx.abilityIsEffective(player,'scarlet-woman'));
  if(!successors.length)return;
  const target=successors.length===1?successors[0]:(await ctx.storyteller.decide({type:'choosePlayer',prompt:'请选择一名红唇女郎永久照看小怪宝。',candidates:successors.map(({seat,alive})=>({seat,alive})),count:{min:1,max:1}}))[0];
  if (!target) return;
  ctx.setDemonHolder(target.seat);
  await ctx.gameFlags.set('lil-monsta.permanentHolder', target.seat);
  await ctx.informPlayer(target, { type: 'permanentCaretaker' });
}}};
export const lilMonstaPsychopath:InteractionRule={...getInteractionDescription('lil-monsta-psychopath'),support:'automatic',hooks:{informationPrerequisite:(ctx,kind)=>ctx.ability.role==='psychopath'&&kind==='executionProtection'&&ctx.demonHolder()?.seat===ctx.self.seat?false:undefined}};
