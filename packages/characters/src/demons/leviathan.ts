import { withDeathRequest } from '../ability/xizi-request.js';
import type {PluginContext} from '@ticktale/core';
import {defineCharacter} from '../define-character.js';
import {impaired} from '../ability/ability.js';

async function announce(ctx: PluginContext): Promise<void> {
  if (ctx.ability.mode !== 'actual' || !ctx.ability.active || !ctx.self.alive || impaired(ctx)) return;
  const day = Math.max(1, ctx.clock.dayNumber + (ctx.clock.phase === 'night' ? 1 : 0));
  if (ctx.state.leviathanAnnouncedDay === day) return;
  await ctx.update(draft => {draft.state.leviathanAnnouncedDay = day;});
  await ctx.announce('利维坦在场。现在是第' + day + '天。');
}
export const leviathan = defineCharacter('leviathan', '利维坦',withDeathRequest({team: 'demon', hooks: {
  onSetup: async ctx => {if (ctx.clock.dayNumber > 0 || ctx.clock.phase === 'day') await announce(ctx);},
  onDawn: announce,
  onRevived: async ctx => {await ctx.update(draft => {delete draft.state.leviathanAnnouncedDay;}); await announce(ctx);},
  onAbilityLost: async (ctx, event) => {if (event.reason === 'roleChange') await ctx.update(draft => {
    delete draft.state.leviathanAnnouncedDay; delete draft.state.leviathanCommitted; delete draft.state.leviathanGoodExecutions; delete draft.state.leviathanJinxVerdict; delete draft.state.leviathanInteractions;
  });},
  onNightSchedule: view => view.nightNumber > 1 ? [{order: 184, action: async ctx => {await ctx.interactions.emit({type: 'night'});}}] : [],
  onExecutionCommitted: async (ctx, event) => {
    if (ctx.ability.mode !== 'actual') return;
    await ctx.interactions.emit({type: 'executionCommitted', event});
    if (!ctx.self.alive || !ctx.ability.active || impaired(ctx)) return;
    const execution = ctx.history.executions.length + 1;
    if (ctx.state.leviathanCommitted === execution) return;
    const identity = await ctx.registration.identity(event.player, 'alignment', 'executedRole');
    await ctx.update(draft => {draft.state.leviathanCommitted = execution;
      if (identity.alignment === 'good') draft.state.leviathanGoodExecutions = Number(draft.state.leviathanGoodExecutions ?? 0) + 1;
    });
  },
  winClaim: async (ctx, event) => {
    if (ctx.ability.mode !== 'actual') return null;
    const special = await ctx.interactions.winCondition(event);
    if (special && special !== 'defer') return special;
    if (!ctx.self.alive || !ctx.ability.active || impaired(ctx)) return null;
    if (Number(ctx.state.leviathanGoodExecutions ?? 0) > 1) return {winner: 'evil', reason: 'leviathan-good-executions'};
    if (ctx.clock.dayNumber > 5 || ctx.clock.phase === 'night' && ctx.clock.dayNumber >= 5 || event.trigger === 'dusk' && ctx.clock.dayNumber >= 5) return {winner: 'evil', reason: 'leviathan-day-five'};
    return null;
  },
  passive: {expectedNightWake: ctx => ctx.interactions.forecastWakes().includes(ctx.self.seat)},
}}));
