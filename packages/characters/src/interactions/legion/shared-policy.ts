import type {InteractionRule, PluginContext, RoleMutation} from '@ticktale/core';
import {getInteractionDescription} from '@ticktale/content/interaction-rules';

/** Commit one final identity per seat, including evil players with a different pending choice. */
export function legionBatch(ctx: PluginContext, changes: readonly RoleMutation[]): readonly RoleMutation[] {
  if (!changes.some(change => change.nextRole === 'legion')
    || ctx.interactions.informationPrerequisite('legion.create') !== true) return changes;
  const bySeat = new Map(changes.map(change => [change.seat, change]));
  for (const player of ctx.players) {
    const change = bySeat.get(player.seat);
    if ((change?.alignment ?? player.alignment) !== 'evil') continue;
    if (player.role === 'legion' && !change) continue;
    bySeat.set(player.seat, {...change, seat: player.seat, nextRole: 'legion'});
  }
  return [...bySeat.values()];
}

export function legionCreationRule(id:string,source:string):InteractionRule {
  return {...getInteractionDescription(id),support:'automatic',hooks:{
    informationPrerequisite:(ctx,kind)=>ctx.ability.role==='legion'&&kind===`legion.disable.${source}`?true:ctx.ability.role===source&&kind==='legion.create'?true:undefined,
    allowsDuplicateRole:(ctx,query)=>ctx.ability.role===source&&query.role==='legion'?true:undefined,
    onRoleChanged:async(ctx,event)=>{
      if(ctx.ability.role!==source||event.after!=='legion'||ctx.ability.mode!=='actual'||ctx.gameFlags.get('legion.spreading')===true)return;
      const mutations=ctx.players.filter(player=>player.alignment==='evil'&&player.role!=='legion').map(player=>({seat:player.seat,nextRole:'legion'}));
      if(!mutations.length)return;
      await ctx.gameFlags.set('legion.spreading',true);
      try {const changed=await ctx.changeRoles(mutations);for(const [seat,identity]of changed)await ctx.informPlayer({seat,alive:ctx.players.find(player=>player.seat===seat)!.alive},{type:'identity',...identity});}
      finally {await ctx.gameFlags.set('legion.spreading',false);}
      return true;
    },
  }};
}
export const legionSummoner=legionCreationRule('legion-summoner','summoner');
export const legionMinstrel:InteractionRule={...getInteractionDescription('legion-minstrel'),support:'automatic',hooks:{informationPrerequisite:(ctx,kind)=>ctx.ability.role==='legion'&&kind==='legion.minstrel'?true:undefined}};
