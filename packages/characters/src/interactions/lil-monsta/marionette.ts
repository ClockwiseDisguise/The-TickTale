import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
import { deferredMarionetteDemonCandidates, resolveDeferredMarionette } from '../marionette/deferred.js';
export const lilMonstaMarionette: InteractionRule = { ...getInteractionDescription('lil-monsta-marionette'), hooks: {
  playerChoiceCandidates: (ctx, query) => ctx.ability.role === 'lil-monsta' ? deferredMarionetteDemonCandidates(ctx, query.candidates) : undefined,
  onEvent: async (ctx, event) => {
    if (event.type !== 'reconcile') return;
    const holder = ctx.demonHolder();
    if (holder) await resolveDeferredMarionette(ctx, holder.seat);
  },
} };
