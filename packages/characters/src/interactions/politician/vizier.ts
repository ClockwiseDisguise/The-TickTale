import type { IdentityRegistrationEvent, PluginContext, RegisteredIdentity } from '@ticktale/core';
import { impaired } from '../../ability/ability.js';
import { registerAsRole, registerAsRoleCandidates } from '../../ability/register-as-role.js';

function qualifies(ctx: PluginContext, event: IdentityRegistrationEvent): boolean {
  return ctx.ability.active && !impaired(ctx) && (event.query?.abilityRole === 'vizier'||event.query?.abilityRole==='legion'&&ctx.interactions.informationPrerequisite('politician.legion')===true) && event.reading === 'alignment';
}
export function politicianVizierOptions(ctx: PluginContext, event: IdentityRegistrationEvent): readonly RegisteredIdentity[] {
  return qualifies(ctx, event) ? registerAsRoleCandidates(ctx, event, { teams: [], alignment: 'evil' }) : [event.truth];
}
export async function politicianVizierIdentity(ctx: PluginContext, event: IdentityRegistrationEvent): Promise<RegisteredIdentity> {
  return qualifies(ctx, event) ? registerAsRole(ctx, event, { teams: [], alignment: 'evil', prompt: '', rolePrompt: '', alignmentPrompt: '政客这次被维齐尔当作什么阵营？' }) : event.truth;
}
