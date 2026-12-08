import type {InteractionRule} from '@ticktale/core';
import {getInteractionDescription} from '@ticktale/content/interaction-rules';
import {impaired} from '../../ability/ability.js';

export const organGrinderButler: InteractionRule = {...getInteractionDescription('organgrinder-butler'), hooks: {
  onEvent: async (ctx, event) => {
    if (event.type !== 'voteSettlement' || event.event.visibility !== 'blind' || ctx.ability.role !== 'butler'
      || ctx.ability.mode !== 'actual' || !ctx.ability.active || impaired(ctx)) return;
    const master = (ctx.state.butler as {master: {seat: number}} | undefined)?.master.seat;
    if (master === undefined || event.event.rawBallots?.some(ballot => ballot.voter.seat === master && ballot.votes > 0)) return;
    const ballot = event.event.ballots.find(ballot => ballot.voter.seat === ctx.self.seat);
    if (ballot) ballot.votes = 0;
  },
}};
