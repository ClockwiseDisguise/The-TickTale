import type { DeathEvent, PlayerRef, PluginContext } from '@ticktale/core';
import { comesFromGrantedRole } from '../interactions/granted-source.js';
import { informChangedRoles } from './role-mutation.js';
import { impaired } from './ability.js';

type Prince = {seat:number;night:number;source:number;instance:string};
const key = (seat:number) => 'limao.prince.' + seat;
const inspect = (ctx:PluginContext,seat:number) => ctx.gameFlags.get(key(seat)) as Prince | undefined;
export const isGoodCharacter = (team:string) => team === 'townsfolk' || team === 'outsider';
export async function markPrince(ctx:PluginContext, seat?:number) {
  if (ctx.ability.mode !== 'actual') return;
  const owner = ctx.self.seat;
  const previous = inspect(ctx,owner);
  if (!seat && previous?.instance !== ctx.ability.instanceId) return;
  await ctx.gameFlags.set(key(owner),seat ? {seat,source:owner,instance:ctx.ability.instanceId,night:ctx.clock.nightNumber} : null);
}
export function findPrince(ctx:PluginContext, target:PlayerRef) {
  if (ctx.clock.phase !== 'night') return;
  const player = ctx.players.find(p => p.seat === target.seat);
  if (!player || !isGoodCharacter(player.team)) return;
  for (const source of ctx.abilityProviders('limao')) {
    const entry = inspect(ctx,source.seat);
    if (entry?.seat === target.seat && entry.night === ctx.clock.nightNumber
      && ctx.abilityIsEffective(source,'limao',entry.instance)) return entry;
  }
}
export function exchangeOnDeath(ctx:PluginContext,event:DeathEvent) {
  const team = event.sourceRole && ctx.character(event.sourceRole)?.team;
  return event.phase === 'night' && (team === 'demon' || team === 'minion') ? findPrince(ctx,event.player) : undefined;
}
export async function exchange(ctx:PluginContext,target:PlayerRef) {
  const prince = ctx.players.find(p => p.seat === target.seat);
  if (!prince || impaired(ctx) || !ctx.ability.active || findPrince(ctx,target)?.instance !== ctx.ability.instanceId) return;
  await markPrince(ctx);
  await ctx.action.run('exchange',async () => {
    if (comesFromGrantedRole(ctx,'boffin') && ctx.interactions.informationPrerequisite('limao.boffin')) {
      const grant = ctx.grantedAbilities?.find(g => g.id === ctx.ability.instanceId);
      if (!grant?.granter) return;
      const known = await ctx.changeRoles([{seat:target.seat,nextRole:'limao'}]);
      await ctx.triggerAbility({seat:grant.granter.seat,alive:true},'boffin',{kind:'exchangeGift',source:ctx.self,data:prince.role},grant.granter.instanceId);
      await informChangedRoles(ctx,known);
    } else {
      const keep = prince.role === 'professor' && ctx.interactions.informationPrerequisite('limao.professor');
      const known = await ctx.changeRoles([{seat:ctx.self.seat,nextRole:prince.role,...(keep ? {carryUsesFrom:target.seat} : {})},
        {seat:target.seat,nextRole:'limao'}]);
      await informChangedRoles(ctx,known);
    }
    ctx.action.resolve({outcome:'effective',targetSeat:target.seat});
  });
}
