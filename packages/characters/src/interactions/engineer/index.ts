import type {InteractionRule} from '@ticktale/core';
import {getInteractionDescription} from '@ticktale/content/interaction-rules';
import {legionCreationRule} from '../legion/shared-policy.js';
import {takeOverSummoner} from '../summoner/ability-policy.js';
export const engineerInteractions: readonly InteractionRule[] = [legionCreationRule('engineer-legion','engineer'),{...getInteractionDescription('engineer-summoner'),support:'automatic',hooks:{onRoleChanged:async(ctx,event)=>{
  if(ctx.ability.role==='engineer'&&event.before==='summoner'&&ctx.gameFlags.get(`summoner.created.${event.previousInstanceId}`)!==true&&ctx.players.find(player=>player.seat===event.target.seat)?.alive) {await takeOverSummoner(ctx,event.previousInstanceId as never);return true;}
}}}];
