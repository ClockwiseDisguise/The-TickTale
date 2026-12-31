import type { NightContext, NominationEvent, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { planInformation } from '../ability/information-plan.js';

interface TowncrierRecord { day: number; minionNominated: boolean }
async function reset(ctx: PluginContext): Promise<void> {
  await ctx.update(draft => { draft.state.towncrier = { day: ctx.clock.dayNumber, minionNominated: false } satisfies TowncrierRecord; });
}
async function nominate(ctx: PluginContext, event: NominationEvent): Promise<void> {
  if (event.nominator.seat === 0) return;
  if ((ctx.state.towncrier as TowncrierRecord | undefined)?.day !== ctx.clock.dayNumber) await reset(ctx);
  if ((await ctx.registration.identity(event.nominator, 'role')).team !== 'minion') return;
  await ctx.update(draft => { draft.state.towncrier = { day: ctx.clock.dayNumber, minionNominated: true } satisfies TowncrierRecord; });
}
async function learn(ctx: NightContext): Promise<void> {
  return ctx.action.run('information', async () => {
    const record = ctx.state.towncrier as TowncrierRecord | undefined;
    const historical = ctx.history.nominations.some(nomination => nomination.day === ctx.clock.dayNumber && nomination.team === 'minion');
    const truth = { type: 'minionNominated' as const, yes: record?.day === ctx.clock.dayNumber ? record.minionNominated : historical };
    await planInformation(ctx, { prompt: '城镇公告员：选择是否有爪牙发起提名', reads: [], evaluate: () => [truth],
      messages: [{ type: 'minionNominated', yes: false }, { type: 'minionNominated', yes: true }] });
  });
}
export const towncrier = defineCharacter('towncrier', '城镇公告员', { team: 'townsfolk', order: 262, hooks: {
  onDawn: reset, onNomination: nominate, onNight: learn,
  onAbilityLost: async (ctx, event) => { if (event.reason === 'roleChange') await ctx.update(draft => { delete draft.state.towncrier; }); },
} });
