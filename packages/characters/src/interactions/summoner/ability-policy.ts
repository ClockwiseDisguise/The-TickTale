import type {InteractionRule,PluginContext} from '@ticktale/core';
import {getInteractionDescription} from '@ticktale/content/interaction-rules';

/** A temporary holder and the original share one opportunity, even after recovery. */
export function summonOwner(ctx:PluginContext):string {
  const grant=ctx.grantedAbilities?.find(value=>value.id===ctx.ability.instanceId);
  return grant?.seat===0&&grant.statePath[0]==='summonerTakeover' ? grant.statePath[1]??grant.id : ctx.ability.instanceId;
}
export function summonSpent(ctx:PluginContext,instance=summonOwner(ctx)):boolean {
  return ctx.gameFlags.get(`summoner.attempted.${instance}`)===true || ctx.gameFlags.get(`summoner.created.${instance}`)===true;
}
export function delegatedSummoner(ctx:PluginContext) {
  const id=ctx.gameFlags.get(`summoner.takeover.${ctx.ability.instanceId}`);
  return ctx.grantedAbilities?.find(grant=>grant.id===id&&grant.seat===0&&grant.role==='summoner');
}
export async function releaseSummoner(ctx:PluginContext):Promise<void> {
  const grant=delegatedSummoner(ctx);
  if(!grant)return;
  await ctx.revokeAbility!(grant.id);
  await ctx.gameFlags.set(`summoner.takeover.${ctx.ability.instanceId}`,null);
}
export async function takeOverSummoner(ctx:PluginContext,instance:string=ctx.ability.instanceId):Promise<void> {
  if(ctx.ability.mode!=='actual'||summonSpent(ctx,instance)||ctx.clock.nightNumber>3)return;
  const key=`summoner.takeover.${instance}`;
  const previous=ctx.gameFlags.get(key);
  if(typeof previous==='string'&&ctx.grantedAbilities?.some(grant=>grant.id===previous))return;
  const grant=await ctx.grantAbility!({seat:0,role:'summoner',granter:null,impairmentMode:'none',statePath:['summonerTakeover',instance],persistAfterOwnerDeath:true});
  await ctx.gameFlags.set(key,grant.id);
}
export function summonerIncapacityRule(id:string,source:'preacher'|'courtier'):InteractionRule {
  return {...getInteractionDescription(id),support:'automatic',hooks:{winCondition:async(ctx)=>{
    if(ctx.ability.role!=='summoner'||ctx.self.seat===0||!ctx.self.alive||ctx.state.summonerCreated===true||summonSpent(ctx))return null;
    const disabled=source==='preacher'?ctx.ability.disabledBy?.some(ability=>ability.role==='preacher')
      :ctx.ability.impairments?.some(effect=>effect.source.role==='courtier'&&effect.kind==='drunk');
    if(!disabled)return null;
    await takeOverSummoner(ctx);
    return delegatedSummoner(ctx)&&!ctx.demons().some(player=>player.alive)?'defer':null;
  }}};
}
export function arbitrarySummonerDeaths(id:string,partner:string):InteractionRule {
  const created = (instance: string) => `summoner.createdBy.${partner}.${instance}`;
  return { ...getInteractionDescription(id), support: 'automatic', hooks: {
    // A Pit Hag can replace itself. Bind the cause to this Summoner's lifetime.
    onRoleChanged: async (ctx, event) => {
      if (ctx.ability.role !== partner || ctx.ability.mode !== 'actual' || event.after !== 'summoner') return;
      await ctx.gameFlags.set(created(ctx.abilityInstanceIdFor(event.target)), true);
    },
    informationPrerequisite: (ctx, kind) => {
      if (ctx.ability.role !== 'summoner' || kind !== 'summoner.arbitraryDeaths') return;
      if (ctx.gameFlags.get(created(summonOwner(ctx))) === true || ctx.players.some(player => player.role === partner)
        || ctx.grantedAbilities?.some(grant => grant.role === partner && grant.mode === 'actual')) return true;
    },
  } };
}
export const summonerCourtier=summonerIncapacityRule('summoner-courtier','courtier');
export const summonerClockmaker:InteractionRule={...getInteractionDescription('summoner-clockmaker'),support:'automatic',hooks:{informationPrerequisite:(ctx,kind)=>ctx.ability.role==='summoner'&&kind==='summoner.clockmaker'?true:undefined}};
export const summonerPukka:InteractionRule={...getInteractionDescription('summoner-pukka'),support:'automatic',hooks:{informationPrerequisite:(ctx,kind)=>ctx.ability.role==='summoner'&&kind==='summoner.pukka'?true:undefined}};
export const summonerPitHag=arbitrarySummonerDeaths('summoner-pit-hag','pithag');
export const summonerZombuul:InteractionRule={...getInteractionDescription('summoner-zombuul'),support:'automatic',hooks:{onRoleChanged:async(ctx,event)=>{
  if(ctx.ability.role!=='summoner'||ctx.ability.mode!=='actual'||event.after!=='zombuul'||event.target.alive)return;
  await ctx.revive(event.target);
  await ctx.triggerAbility(event.target,'zombuul',{kind:'summonerDeadZombuul',source:ctx.self});return true;
}}};
