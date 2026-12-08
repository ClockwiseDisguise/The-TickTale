import type { InteractionHooks, InteractionRule, PluginContext } from '@ticktale/core';
import { interactionDescriptions } from '@ticktale/content/interaction-rules';

export function comesFromGrantedRole(ctx: PluginContext, role: string): boolean {
  let grant = ctx.grantedAbilities?.find(g => g.id === ctx.ability.instanceId);
  const visited = new Set<string>();
  while (grant?.granter && !visited.has(grant.id)) {
    visited.add(grant.id);
    if (grant.granter.role === role) return true;
    grant = ctx.grantedAbilities?.find(g => g.id === grant!.granter!.instanceId);
  }
  return false;
}
export function grantedRoleRules(prefix: string, policies: Readonly<Record<string, InteractionHooks>>): readonly InteractionRule[] {
  return interactionDescriptions.filter(row => row.id.startsWith(prefix)).map(row => ({ ...row, hooks: policies[row.id] ?? {} }));
}
