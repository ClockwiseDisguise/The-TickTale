import type { IdentityRegistrationEvent, RegisteredIdentity, PluginContext } from '@ticktale/core';
import { viewGrimoire } from '../ability/view-grimoire.js';
import { defineCharacter } from '../define-character.js';
import { registerAsRole, registerAsRoleCandidates } from '../ability/register-as-role.js';

/** Passive registration survives death; it never grants another role's ability. */
async function registerAsGood(ctx: PluginContext, event: IdentityRegistrationEvent): Promise<RegisteredIdentity> {
  return registerAsRole(ctx, event, {
    prompt: '间谍这次被当作什么角色？', rolePrompt: '间谍具体被当作哪名镇民或外来者？', alignmentPrompt: '间谍这次被当作什么阵营？',
    teams: ['townsfolk', 'outsider'], alignment: 'good',
  });
}
export const spy = defineCharacter('spy', '间谍', {
  grimoire: { access: true },
  team: 'minion', firstNightOrder: 294, order: 294,
  hooks: { onFirstNight: viewGrimoire, onNight: viewGrimoire, onIdentityRegistration: registerAsGood,
    onIdentityRegistrationOptions: (ctx, event) => registerAsRoleCandidates(ctx, event, { teams: ['townsfolk', 'outsider'], alignment: 'good' }) },
});
