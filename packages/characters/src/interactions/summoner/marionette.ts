import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
import { deferredMarionetteDemonCandidates, resolveDeferredMarionette } from '../marionette/deferred.js';
export const summonerMarionette: InteractionRule = { ...getInteractionDescription('summoner-marionette'), hooks: {
  playerChoiceCandidates: (ctx, query) => ctx.ability.role === 'summoner' ? deferredMarionetteDemonCandidates(ctx, query.candidates) : undefined,
  onEvent: async (ctx, event) => {
    if (ctx.ability.role !== 'summoner' || event.type !== 'reconcile') return;
    const seat = ctx.gameFlags.get(`summoner.target.${ctx.ability.instanceId}`);
    const demon = ctx.demons().find(player => player.seat === seat);
    if (demon) await resolveDeferredMarionette(ctx, demon.seat);
  },
} };
