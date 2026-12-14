import type { InteractionHooks } from '@ticktale/core';
import { comesFromGrantedRole, grantedRoleRules } from '../granted-source.js';
import { disclosesButler } from './butler-policy.js';

const policies: Record<string, InteractionHooks> = {
  'cannibal-butler': { onAbilityAcquired: async ctx => {
    if (disclosesButler(ctx.ability.role, ctx.ability.mode) && comesFromGrantedRole(ctx, 'cannibal')) {
      await ctx.inform({ type: 'abilityGrant', role: 'butler', direction: 'received' });
    }
  } },
  'cannibal-princess': { onAbilityAcquired: async ctx => {
    if (ctx.ability.role !== 'princess' || !comesFromGrantedRole(ctx, 'cannibal')) return;
    const seed = ctx.gameFlags.get(`interaction.cannibal.princess.${ctx.self.seat}`) as { firstDay: number; nominees: number[]; executed: boolean } | undefined;
    if (seed?.firstDay === ctx.clock.dayNumber) await ctx.update(d => { d.state.princess = seed; });
  } },
  'cannibal-juggler': { onAbilityAcquired: async ctx => {
    if (ctx.ability.role === 'juggler' && comesFromGrantedRole(ctx, 'cannibal')) await ctx.gameFlags.set(`interaction.cannibal.juggler.${ctx.ability.instanceId}`, true);
  } },
};
export const cannibalGrantInteractions = grantedRoleRules('cannibal-', policies);
