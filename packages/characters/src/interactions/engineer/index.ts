import type {InteractionRule} from '@ticktale/core';
import {getInteractionDescription} from '@ticktale/content/interaction-rules';
import {legionCreationRule} from '../legion/shared-policy.js';
import {takeOverSummoner} from '../summoner/ability-policy.js';
export const engineerInteractions: readonly InteractionRule[] = [legionCreationRule('engineer-legion','engineer'),{...getInteractionDescription('engineer-summoner'),support:'automatic',hooks:{onRoleChanged:async(ctx,event)=>{
  if(ctx.ability.role!=='engineer'||ctx.ability.mode!=='actual'||event.before!=='summoner'||!event.target.alive)return;
  if(ctx.players.some(player=>player.role==='summoner'&&(player.actualAlive??player.alive)))return;
  await takeOverSummoner(ctx,event.previousInstanceId);
  return true;
}}}];
