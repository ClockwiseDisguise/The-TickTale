import type {NightContext,PluginContext,IdentityRegistrationEvent,RegisteredIdentity} from '@ticktale/core';
import {defineCharacter,characterName} from '../define-character.js';
import {confirmAction,impaired,playerRef} from '../ability/ability.js';
import {comesFromGrantedRole} from '../interactions/granted-source.js';

async function bluffs(ctx:NightContext):Promise<void> {
  if(ctx.self.seat===0||comesFromGrantedRole(ctx,'alchemist')||ctx.state.summonerBluffs===true) return;
  const roles=ctx.scriptRoles.filter(role=>(role.team==='townsfolk'||role.team==='outsider')&&!ctx.players.some(player=>player.role===role.id)).map(role=>({...role,name:characterName(role.id)??role.id}));
  const picked=await ctx.storyteller.decide({type:'freeform',prompt:'召唤师：选择三个不在场善良角色作为伪装',form:{type:'bluffs',roles,count:3},schema:{parse(value:unknown):string[]{if(!Array.isArray(value)||value.length!==3||new Set(value).size!==3||!value.every(id=>roles.some(role=>role.id===id)))throw new Error('必须提供三个不在场善良角色');return value;}}});
  await ctx.inform({type:'demonBluffs',bluffs:picked});await ctx.update(draft=>{draft.state.summonerBluffs=true;});
}
async function summon(ctx:NightContext):Promise<void> {
  if(ctx.state.summonerCreated===true||ctx.state.summonerAttempted===true||ctx.ability.mode!=='actual') return;
  const delegated=ctx.gameFlags.get(`summoner.takeover.${ctx.ability.instanceId}`);
  if(ctx.self.seat!==0&&typeof delegated==='string'&&ctx.grantedAbilities?.some(grant=>grant.id===delegated))return;
  const early=ctx.nightNumber===2&&ctx.interactions.informationPrerequisite('summoner.pukka')===true;
  if(ctx.nightNumber!==3&&!early) return;
  await ctx.action.run('summon',async()=>{
    const choices=ctx.scriptRoles.filter(role=>role.team==='demon'&&(!early||role.id==='pukka')).map(role=>({...role,name:characterName(role.id)??role.id}));
    if(!choices.length) return;
    const noPlayer=ctx.self.seat===0||ctx.interactions.informationPrerequisite('summoner.playerChoice')===false;
    let selected=early?await ctx.choose.role({prompt:'召唤师：是否提前召唤普卡？可放弃等待第三夜',candidates:choices,optional:true}):undefined;
    if(early&&!selected) return;
    const candidates=ctx.interactions.playerChoiceCandidates({candidates:ctx.players.map(playerRef),count:1});
    const target=noPlayer?(await ctx.storyteller.decide({type:'choosePlayer',prompt:'召唤师：由说书人决定成为恶魔的玩家',candidates,count:{min:1,max:1}}))[0]!:await ctx.choose.player({prompt:'召唤师：选择将成为邪恶恶魔的玩家',candidates});
    const roleChoices=choices.filter(role=>ctx.interactions.allowsRoleChange(target,role.id));
    selected??=ctx.self.seat===0?await ctx.storyteller.decide({type:'chooseRole',prompt:'说书人召唤师：选择恶魔角色',candidates:roleChoices}):await ctx.choose.role({prompt:'召唤师：选择恶魔角色',candidates:roleChoices});
    if(ctx.self.seat>0) await confirmAction(ctx,{action:'summon',targets:[target.seat],role:selected.id,impaired:impaired(ctx)});
    if(!ctx.ability.active||(!ctx.self.alive&&ctx.self.seat!==0)) return;
    await ctx.update(draft=>{draft.state.summonerAttempted=true;});
    if(impaired(ctx)||!ctx.ability.active||(!ctx.self.alive&&ctx.self.seat!==0)) return;
    await ctx.update(draft=>{draft.state.summonerCreated=true;});
    await ctx.gameFlags.set(`summoner.created.${ctx.ability.instanceId}`,true);
    const existing=ctx.demons().filter(player=>player.alive).length;
    const mutations=selected.id==='legion'&&ctx.interactions.informationPrerequisite('summoner.legion')===true
      ? ctx.players.filter(player=>player.alignment==='evil'||player.seat===target.seat).map(player=>({seat:player.seat,nextRole:'legion',alignment:'evil' as const}))
      : [{seat:target.seat,nextRole:selected.id,alignment:'evil' as const}];
    const known=await ctx.changeRoles(mutations);
    for(const [seat,identity] of known) await ctx.informPlayer({seat,alive:ctx.players.find(player=>player.seat===seat)!.alive},{type:'identity',...identity});
    if(existing>0&&ctx.demons().filter(player=>player.alive).length>1&&ctx.interactions.informationPrerequisite('summoner.arbitraryDeaths')===true) await ctx.nightDeathPolicy.activate();
    await ctx.interactions.emit({type:'reconcile'});
  });
}
function registration(ctx:PluginContext,event:IdentityRegistrationEvent):RegisteredIdentity {
  return event.query?.abilityRole==='clockmaker'&&ctx.interactions.informationPrerequisite('summoner.clockmaker')===true?{...event.truth,team:'demon'}:event.truth;
}
export const summoner=defineCharacter('summoner','召唤师',{team:'minion',firstNightOrder:8,order:15,winConditionWhileInactive:true,registrationTeams:['demon'],setup:{noStartingDemon:true,deferDemonNeighbor:true},hooks:{
  onFirstNight:async ctx=>{await bluffs(ctx);if(ctx.nightNumber>=2)await summon(ctx);},onNight:summon,
  onIdentityRegistration:registration,onIdentityRegistrationOptions:(ctx,event)=>[registration(ctx,event)],
  winCondition:async(ctx,event)=>{
    if(ctx.ability.mode!=='actual'||ctx.state.summonerCreated===true||ctx.demons().some(player=>player.alive)) return null;
    const jinx=await ctx.interactions.winCondition(event);if(jinx) return jinx;
    const delegated=ctx.gameFlags.get(`summoner.takeover.${ctx.ability.instanceId}`);
    if(ctx.self.seat!==0&&typeof delegated==='string'&&ctx.grantedAbilities?.some(grant=>grant.id===delegated)) return null;
    if((ctx.self.seat!==0&&!ctx.self.alive)||ctx.state.summonerAttempted===true||(ctx.clock.nightNumber>=3&&(impaired(ctx)||!ctx.ability.active))) return {winner:comesFromGrantedRole(ctx,'alchemist')?'evil':'good',reason:'summoner-failed'};
    return null;
  },
  onAbilityLost:async(ctx,event)=>{
    const key=`summoner.takeover.${ctx.ability.instanceId}`;const delegated=ctx.gameFlags.get(key);
    if(typeof delegated==='string'&&ctx.grantedAbilities?.some(grant=>grant.id===delegated)){await ctx.revokeAbility!(delegated as never,event.reason);await ctx.gameFlags.set(key,null);}
    if(event.reason==='roleChange') await ctx.interactions.emit({type:'abilityLost',event});
  },
}});
