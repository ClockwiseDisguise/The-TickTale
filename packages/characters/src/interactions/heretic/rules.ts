import type { InteractionRule, PluginContext } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';

const partners = ['baron', 'godfather', 'lleech', 'pithag', 'spy', 'widow', 'humeiniang'] as const;
function includesHeretic(script: readonly string[], roles: readonly string[]): boolean {
  return roles.includes('heretic') || script.includes('heretic') && roles.includes('hermit');
}
function remainingGrantedRoles(ctx: Pick<PluginContext, 'grantedAbilities' | 'abilityInstanceIdFor'>, changingSeat?: number): readonly string[] {
  const oldInstance = changingSeat === undefined ? undefined : ctx.abilityInstanceIdFor({seat:changingSeat,alive:true});
  const grants = ctx.grantedAbilities ?? [];
  return grants.filter(grant => {
    if (grant.mode !== 'actual') return false;
    let source = grant.granter;
    const visited = new Set<string>();
    while (source && !visited.has(source.instanceId)) {
      if (source.instanceId === oldInstance) return false;
      visited.add(source.instanceId);
      source = grants.find(g => g.id === source!.instanceId)?.granter;
    }
    return true;
  }).map(g => g.role);
}
export const hereticExclusionInteractions: readonly InteractionRule[] = partners.map(partner => ({
  ...getInteractionDescription(`heretic-${partner === 'pithag' ? 'pit-hag' : partner}`),
  hooks: {
    setupAllowed: view => !(includesHeretic(view.scriptRoles, view.seats.map(player => player.role))
      && view.seats.some(player => player.role === partner)),
    allowsRoleChange: (ctx, target, nextRole) => {
      const roles = [...ctx.players.map(player => player.seat === target.seat ? nextRole : player.role), ...remainingGrantedRoles(ctx, target.seat)];
      return !(includesHeretic(ctx.scriptRoles.map(r => r.id), roles) && roles.includes(partner));
    },
    onAbilityAcquired: async ctx => {
      if (ctx.ability.mode !== 'actual' || !['heretic', partner].includes(ctx.ability.role)) return;
      const roles = [...ctx.players.map(p => p.role), ...remainingGrantedRoles(ctx)];
      if (includesHeretic(ctx.scriptRoles.map(r => r.id), roles) && roles.includes(partner)) {
        await ctx.revokeAbility!(ctx.ability.instanceId);
        throw new Error(`Heretic cannot coexist with ${partner}`);
      }
    },
  },
}));
