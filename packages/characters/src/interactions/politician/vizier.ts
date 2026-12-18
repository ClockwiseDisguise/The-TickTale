import type { IdentityRegistrationEvent, PluginContext, RegisteredIdentity } from '@ticktale/core';
import { impaired } from '../../ability/ability.js';
import { registerAsRole, registerAsRoleCandidates } from '../../ability/register-as-role.js';

function qualifies(ctx: PluginContext, event: IdentityRegistrationEvent): boolean {
  if (!ctx.ability.active || impaired(ctx) || event.reading !== 'alignment' || event.truth.alignment === 'evil') return false;
  const role = event.query?.abilityRole;
  if (ctx.ability.role === 'zealot') return (role === 'vizier' || role === 'legion')
    && ctx.interactions.informationPrerequisite('zealot.' + role) === true;
  return role === 'vizier' || role === 'legion' && ctx.interactions.informationPrerequisite('politician.legion') === true;
}
export function voterOptions(ctx: PluginContext, event: IdentityRegistrationEvent): readonly RegisteredIdentity[] {
  return qualifies(ctx, event) ? registerAsRoleCandidates(ctx, event, { teams: [], alignment: 'evil' }) : [event.truth];
}
export async function voterIdentity(ctx: PluginContext, event: IdentityRegistrationEvent): Promise<RegisteredIdentity> {
  if (!qualifies(ctx, event)) return event.truth;
  const observer = event.query?.abilityRole === 'legion' ? '军团' : '维齐尔';
  return registerAsRole(ctx, event, { teams: [], alignment: 'evil', prompt: '', rolePrompt: '',
    alignmentPrompt: `本次投票中，${observer}将${ctx.self.seat}号${ctx.ability.role === 'zealot' ? '狂热者' : '政客'}视为什么阵营？` });
}
