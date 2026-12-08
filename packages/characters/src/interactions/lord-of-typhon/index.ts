import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
const lordOfTyphonSummoner: InteractionRule = { ...getInteractionDescription('lord-of-typhon-summoner'),support:'automatic', hooks: {
  allowsRoleChange:(ctx,target,role)=>{
    if(ctx.ability.role!=='summoner'||role!=='lordoftyphon')return;
    const index=ctx.players.findIndex(player=>player.seat===target.seat);const size=ctx.players.length;
    return [ctx.players[(index+size-1)%size],ctx.players[(index+1)%size]].some(player=>player?.team==='minion');
  },
  onRoleChanged:async(ctx,event)=>{
    if(ctx.ability.role!=='summoner'||event.after!=='lordoftyphon')return;
    const index=ctx.players.findIndex(player=>player.seat===event.target.seat);const size=ctx.players.length;
    const neighbors=[ctx.players[(index+size-1)%size]!,ctx.players[(index+1)%size]!];
    const minions=neighbors.filter(player=>player.team==='minion');if(!minions.length)throw new Error('堤丰之首：被召唤时必须邻接一名爪牙');
    const target=neighbors.find(player=>player.team!=='minion')??neighbors[1]!;
    if(target.team==='minion'){await ctx.changeAlignment(target,'evil');return true;}
    const role=await ctx.storyteller.decide({type:'chooseRole',prompt:'召唤堤丰之首：另一侧邻座变为邪恶爪牙',candidates:ctx.scriptRoles.filter(role=>role.team==='minion').map(role=>({...role,name:role.id}))});
    await ctx.changeRoles([{seat:target.seat,nextRole:role.id,alignment:'evil'}]);
    await ctx.informPlayer(target,{type:'identity',role:role.id,alignment:'evil'});return true;
  },
} };
export const lordOfTyphonInteractions = Object.freeze([lordOfTyphonSummoner]);
