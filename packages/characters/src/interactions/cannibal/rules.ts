import type { InteractionHooks } from '@ticktale/core';
import { comesFromGrantedRole, grantedRoleRules } from '../granted-source.js';
import { disclosesVoteAbility } from './butler-policy.js';

function voteGrant(role: string): InteractionHooks {
  return { onAbilityAcquired: async ctx => {
    if (ctx.ability.role === role && disclosesVoteAbility(role, ctx.ability.mode) && comesFromGrantedRole(ctx, 'cannibal')) {
      await ctx.inform({ type: 'abilityGrant', role, direction: 'received' });
    }
  } };
}

const policies: Record<string, InteractionHooks> = {
  'cannibal-butler': voteGrant('butler'),
  'cannibal-zealot': voteGrant('zealot'),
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
