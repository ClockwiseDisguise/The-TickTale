import type { InteractionHooks } from '@ticktale/core';
import { interactionDescriptions } from '@ticktale/content/interaction-rules';
import { applyPlagueDoctorGrantJinx } from './grant-policy.js';
import { comesFromGrantedRole, grantedRoleRules } from '../granted-source.js';
const policies: Record<string, InteractionHooks> = {};
for (const row of interactionDescriptions.filter(r => r.id.startsWith('plague-doctor-') && r.support !== 'unsupported')) {
  const role = row.participants[1]!;
  policies[row.id] = { onAbilityAcquired: async ctx => {
    if (ctx.self.seat !== 0 || ctx.ability.role !== role || !comesFromGrantedRole(ctx, 'plaguedoctor')) return;
    const source = ctx.grantedAbilities?.find(g => g.id === ctx.ability.instanceId)?.granter;
    await ctx.revokeAbility!(ctx.ability.instanceId);
    await applyPlagueDoctorGrantJinx(ctx, role, source);
  } };
}
export const plagueDoctorGrantInteractions = grantedRoleRules('plague-doctor-', policies);
