import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
import { impaired } from '../../ability/ability.js';
import { hasSpareVillageIdiotToken, initializeVillageIdiots } from '../../townsfolk/village-idiot.js';
export const pitHagVillageIdiot: InteractionRule = { ...getInteractionDescription('pit-hag-village-idiot'), hooks: {
  allowsDuplicateRole: (ctx, query) => ctx.ability.role === 'pithag' && ctx.ability.mode === 'actual' && !impaired(ctx)
    && query.role === 'villageidiot' && hasSpareVillageIdiotToken(ctx),
  onRoleChanged: async (ctx, event) => {
    if (ctx.ability.role !== 'pithag' || ctx.ability.mode !== 'actual' || event.after !== 'villageidiot') return;
    if (ctx.abilityProviders('villageidiot').length > 2) await initializeVillageIdiots(ctx, true);
    return true;
  },
} };
