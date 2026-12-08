import type {InteractionRule,PluginContext} from '@ticktale/core';
import {getInteractionDescription} from '@ticktale/content/interaction-rules';

export async function takeOverSummoner(ctx:PluginContext,instance=ctx.ability.instanceId):Promise<void> {
  const key=`summoner.takeover.${instance}`;
  const previous=ctx.gameFlags.get(key);
  if(typeof previous==='string'&&ctx.grantedAbilities?.some(grant=>grant.id===previous))return;
  const grant=await ctx.grantAbility!({seat:0,role:'summoner',granter:null,impairmentMode:'none',statePath:['summonerTakeover',instance],persistAfterOwnerDeath:true});
  await ctx.gameFlags.set(key,grant.id);
}
export function summonerIncapacityRule(id:string,source:'preacher'|'courtier'):InteractionRule {
  return {...getInteractionDescription(id),support:'automatic',hooks:{winCondition:async(ctx)=>{
    if(ctx.ability.role!=='summoner'||ctx.self.seat===0||!ctx.self.alive||ctx.state.summonerCreated===true)return null;
    const disabled=source==='preacher'?ctx.ability.disabledBy?.some(ability=>ability.role==='preacher'):ctx.ability.impairments?.some(effect=>effect.source.role==='courtier');
    if(!disabled){
      const id=ctx.gameFlags.get(`summoner.takeover.${ctx.ability.instanceId}`);
      if(typeof id==='string'&&ctx.ability.active&&!ctx.ability.impaired&&ctx.grantedAbilities?.some(grant=>grant.id===id)){await ctx.revokeAbility!(id as never);await ctx.gameFlags.set(`summoner.takeover.${ctx.ability.instanceId}`,null);}
      return null;
    }
    await takeOverSummoner(ctx);return 'defer';
  }}};
}
export function arbitrarySummonerDeaths(id:string,partner:string):InteractionRule {
  return {...getInteractionDescription(id),support:'automatic',hooks:{informationPrerequisite:(ctx,kind)=>
    ctx.ability.role==='summoner'&&kind==='summoner.arbitraryDeaths'&&(ctx.players.some(player=>player.role===partner)||ctx.scriptRoles.some(role=>role.id===partner))?true:undefined}};
}
export const summonerCourtier=summonerIncapacityRule('summoner-courtier','courtier');
export const summonerClockmaker:InteractionRule={...getInteractionDescription('summoner-clockmaker'),support:'automatic',hooks:{informationPrerequisite:(ctx,kind)=>ctx.ability.role==='summoner'&&kind==='summoner.clockmaker'?true:undefined}};
export const summonerPukka:InteractionRule={...getInteractionDescription('summoner-pukka'),support:'automatic',hooks:{informationPrerequisite:(ctx,kind)=>ctx.ability.role==='summoner'&&kind==='summoner.pukka'?true:undefined}};
export const summonerPitHag=arbitrarySummonerDeaths('summoner-pit-hag','pithag');
export const summonerZombuul:InteractionRule={...getInteractionDescription('summoner-zombuul'),support:'automatic',hooks:{onRoleChanged:async(ctx,event)=>{
  if(ctx.ability.role!=='summoner'||event.after!=='zombuul'||ctx.players.find(player=>player.seat===event.target.seat)?.alive!==false)return;
  await ctx.revive(event.target);
  await ctx.triggerAbility(event.target,'zombuul',{kind:'summonerDeadZombuul',source:ctx.self});return true;
}}};
