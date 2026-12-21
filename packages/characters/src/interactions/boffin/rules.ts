import type { InteractionHooks } from '@ticktale/core';
import { hasSpareVillageIdiotToken } from '../../townsfolk/village-idiot.js';
import { comesFromGrantedRole, grantedRoleRules } from '../granted-source.js';
const policies: Record<string, InteractionHooks> = {};
for (const role of ['drunk','heretic','ogre','politician','wudaozhe']) policies[`boffin-${role}`] = { onAbilityAcquired: async ctx => {
  if (ctx.ability.role === role && comesFromGrantedRole(ctx, 'boffin')) { await ctx.revokeAbility!(ctx.ability.instanceId); throw new Error(`Boffin cannot grant ${role}`); }
} };
policies['boffin-wudaozhe']!.informationPrerequisite = (ctx,key) => ctx.ability.role === 'boffin' && key === 'grantForbidden.wudaozhe' ? true : undefined;
policies['boffin-goon'] = { allowsAlignmentChange: (ctx, target, alignment) => ctx.ability.role === 'goon'
  && (ctx.self.team === 'demon' || ctx.demonHolder()?.seat === ctx.self.seat) && target.seat === ctx.self.seat && alignment === 'good' && comesFromGrantedRole(ctx, 'boffin') ? false : undefined };
policies['boffin-cult-leader'] = {allowsAlignmentChange: (ctx, target, alignment) => ctx.ability.role === 'cultleader'
  && target.seat === ctx.self.seat && alignment === 'good' && comesFromGrantedRole(ctx, 'boffin') ? false : undefined};
policies['boffin-village-idiot'] = { characterCandidates: (ctx, query) => ctx.ability.role === 'boffin'
  && query.purpose === 'boffinGift' && hasSpareVillageIdiotToken(ctx) ? ['villageidiot'] : [] };
export const boffinInteractions = grantedRoleRules('boffin-', policies);
