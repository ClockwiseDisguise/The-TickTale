import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
import { impaired } from '../../ability/ability.js';
import { initializeVillageIdiots } from '../../townsfolk/village-idiot.js';
export const pitHagVillageIdiot: InteractionRule = { ...getInteractionDescription('pit-hag-village-idiot'), hooks: {
  allowsDuplicateRole: (ctx, query) => ctx.ability.role === 'pithag' && ctx.ability.mode === 'actual' && !impaired(ctx)
    && query.role === 'villageidiot' && ctx.players.filter(p => p.role === query.role).length < 3,
  onRoleChanged: async (ctx, event) => {
    if (ctx.ability.role !== 'pithag' || ctx.ability.mode !== 'actual' || event.after !== 'villageidiot') return;
    if (ctx.abilityProviders('villageidiot').length > 2) await initializeVillageIdiots(ctx.borrow('villageidiot', ['interactionVillageIdiot']), true);
    return true;
  },
} };
