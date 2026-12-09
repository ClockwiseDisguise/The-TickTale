import type {NightContext,PluginContext} from '@ticktale/core';
import {defineCharacter} from '../define-character.js';
import {confirmAction,playerRef} from '../ability/ability.js';

async function care(ctx:NightContext):Promise<void> {
  if(ctx.ability.mode!=='actual'||typeof ctx.gameFlags.get('lil-monsta.permanentHolder')==='number'||ctx.gameFlags.get('lil-monsta.careNight')===ctx.nightNumber) return;
  await ctx.gameFlags.set('lil-monsta.careNight',ctx.nightNumber);
  const minions=ctx.players.filter(player=>player.team==='minion');
  const candidates=ctx.interactions.playerChoiceCandidates({candidates:ctx.players.map(playerRef),count:1});
  await ctx.action.run('caretaking',async()=>{
    let seat:number|undefined;
    let storytellerSelected=false;
    if(ctx.interactions.informationPrerequisite('lil-monsta.magician')===true) {
      const picked=await ctx.storyteller.decide({type:'choosePlayer',prompt:'小怪宝与魔术师：说书人指定照看的爪牙',candidates:minions.filter(player=>candidates.some(candidate=>candidate.seat===player.seat)).map(playerRef),count:{min:1,max:1}});seat=picked[0]?.seat;storytellerSelected=true;
    } else if(ctx.interactions.informationPrerequisite('lil-monsta.poppy-grower')===true) {
      for(const minion of minions.filter(player=>candidates.some(candidate=>candidate.seat===player.seat))) {
        const choices=await ctx.collectChoices({seats:[minion.seat],mode:'sequential',visibility:'sealed',prompt:'小怪宝：你是否愿意照看？',questionFor:()=>({type:'option',options:[{id:'yes',label:'照看'},{id:'no',label:'不照看'}]})});
        if(choices.get(minion.seat)==='yes') {seat=minion.seat;break;}
      }
    } else if(minions.length) {
      const choices=await ctx.collectChoices({seats:minions.map(player=>player.seat),mode:'parallel',visibility:'sealed',shareDrafts:true,prompt:'小怪宝：共同选择本夜的照看者',questionFor:()=>({type:'player',candidates})});
      const values=[...choices.values()];
      if(typeof values[0]==='number'&&values.every(value=>value===values[0])) seat=values[0];
    }
    if(seat===undefined) {const picked=await ctx.storyteller.decide({type:'choosePlayer',prompt:'小怪宝：意见未能一致，由说书人指定照看者',candidates,count:{min:1,max:1}});seat=picked[0]?.seat;storytellerSelected=true;}
    if(seat!==undefined&&!storytellerSelected) await confirmAction(ctx,{action:'caretaking',targets:[seat]});
    if(!ctx.ability.active||typeof ctx.gameFlags.get('lil-monsta.permanentHolder')==='number') return;
    if(seat!==undefined) {ctx.setDemonHolder(seat);await ctx.update(draft=>{draft.state.lilMonstaInitialized=true;});await ctx.interactions.emit({type:'reconcile'});}
  });
}
async function kill(ctx:NightContext):Promise<void> {
  if(ctx.ability.mode!=='actual'||ctx.gameFlags.get('lil-monsta.killNight')===ctx.nightNumber) return;
  await ctx.gameFlags.set('lil-monsta.killNight',ctx.nightNumber);
  await ctx.action.run('kill',async()=>{
    const selected=await ctx.storyteller.decide({type:'choosePlayer',prompt:'小怪宝：说书人可选择一名玩家死亡',candidates:ctx.players.filter(player=>player.alive).map(playerRef),count:{min:0,max:1}});
    if(selected[0]) {ctx.attack.record({kind:'attack',targets:[selected[0].seat]});await ctx.kill(selected[0],{tags:['demon-ability'],sourceSeat:ctx.demonHolder()?.seat});}
  });
}
async function succession(ctx:PluginContext):Promise<void> {await ctx.interactions.emit({type:'reconcile'});}
export const lilMonsta=defineCharacter('lil-monsta','小怪宝',{team:'demon',firstNightOrder:3,order:173,setup:{virtual:true,noStartingDemon:true,minionDelta:1,deferDemonNeighbor:true},recognition:{project:(_ctx,plan)=>plan.audience==='minions'?{...plan,demons:[]}:undefined},hooks:{
  planRoleMutation:async(source,mutation,before)=>{
    const chooseMinion=source.interactions.informationPrerequisite('lil-monsta.chooseMinion')===true;
    const role=chooseMinion?await source.chooseFor(before).role({prompt:'帽匠与小怪宝：选择自己变成的爪牙角色',candidates:source.scriptRoles.filter(role=>role.team==='minion'&&!source.players.some(player=>player.seat!==before.seat&&player.role===role.id)).map(role=>({...role,name:role.id}))}):undefined;
    return {replacementRole:role?.id??before.role,afterCommit:async()=>{
      if(source.ability.mode!=='actual')return;
      if(!source.grantedAbilities?.some(grant=>grant.seat===0&&grant.role==='lil-monsta'&&grant.mode==='actual'))await source.grantAbility!({seat:0,role:'lil-monsta',granter:null,impairmentMode:'none',persistAfterOwnerDeath:true});
      source.setDemonHolder(mutation.seat);await source.interactions.emit({type:'reconcile'});
    }};
  },
  onFirstNight:care,onNight:kill,
  onNightSchedule:view=>view.nightNumber===1?[]:[{order:3,action:care},...(view.state.lilMonstaInitialized===true?[]:[{order:173,action:kill}])],
  onOtherDeath:succession,
  onAbilityLost:async ctx=>{
    if(ctx.ability.mode!=='actual'||ctx.grantedAbilities?.some(grant=>grant.role==='lil-monsta'&&grant.mode==='actual'))return;
    ctx.setDemonHolder(null);
    for(const key of ['lil-monsta.permanentHolder','lil-monsta.careNight','lil-monsta.killNight'])await ctx.gameFlags.set(key,null);
  },
}});
