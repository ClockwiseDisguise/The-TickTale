import type { CharacterPlugin, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { impaired, informationRef, playerRef } from '../ability/ability.js';
import { clearBmrMalady, synchronizeBmrMalady, type BmrMaladyRecord } from '../ability/bmr-malady.js';
import { planInformation } from '../ability/information-plan.js';
import { actualDayUse, knowledgeWindow, privateVisitStages } from '../ability/day-knowledge.js';

const record = (ctx: PluginContext) => ctx.state.puzzlemaster as BmrMaladyRecord | undefined;
async function prepare(ctx: PluginContext): Promise<void> {
  if (record(ctx) || !ctx.self.alive || !ctx.ability.active) return;
  await ctx.action.run('drunk', async () => {
    const [target] = await ctx.storyteller.decide({ type: 'choosePlayer', prompt: '解谜大师：选择一名持续醉酒的玩家', candidates: ctx.players.map(playerRef), count: { min: 1, max: 1 } });
    if (!target) return;
    await ctx.update(d => {
      const effectId = d.effects.create({ target, kind: 'drunk', key: 'puzzlemaster-drunk' });
      d.state.puzzlemaster = { target: target.seat, effectId } satisfies BmrMaladyRecord;
      if (impaired(ctx) && target.seat !== ctx.self.seat) d.effects.suspend(effectId, { reason: 'source-impaired' });
    });
  });
}
const targetSeat = (question: string | undefined) => question && /^[1-9][0-9]*$/.test(question) ? Number(question) : undefined;
async function visit(ctx: PluginContext, event: Parameters<NonNullable<CharacterPlugin['hooks']['onPrivateVisit']>>[1]): Promise<void> {
  if (event.request.type !== 'puzzlemaster' || event.player.seat !== ctx.self.seat || ctx.clock.phase !== 'day' || !ctx.self.alive || !ctx.ability.active || (ctx.state.usesRemaining?.puzzlemaster ?? 1) <= 0) return;
  const guess = targetSeat(event.request.question);
  if (!ctx.players.some(p => p.seat === guess)) return;
  await ctx.action.run('information', async () => {
    const correct = record(ctx)?.target === guess;
    const messages = ctx.players.map(p => ({ type: 'puzzlemasterDemon' as const, player: informationRef(p) }));
    await planInformation(ctx, { prompt: '解谜大师：选择私密告知的恶魔玩家', messages,
      reads: ctx.players.map(player => ({ player, reading: 'role', purpose: 'firstNightInformation' })),
      registrationEquivalence: identity => identity.team === 'demon' ? 'demon' : 'other',
      evaluate: identities => messages.filter(m => (identities.get(m.player.seat)!.team === 'demon') === correct) });
    await ctx.update(d => { d.state.usesRemaining = { ...d.state.usesRemaining, puzzlemaster: 0 }; });
  });
}
export const puzzlemaster = defineCharacter('puzzlemaster', '解谜大师', {
  team: 'outsider', actsWhileDead: true,
  dayAbilities: { visits: [{ id: 'puzzlemaster', matches: r => r.type === 'puzzlemaster', stages: privateVisitStages,
    validate: r => { if (!targetSeat(r.question)) throw new Error('解谜大师：须提供猜测座位'); } }],
    actual: (ctx, id) => id === 'puzzlemaster' ? actualDayUse(ctx, ctx.state.usesRemaining?.puzzlemaster ?? 1) : undefined,
    project: view => { const { since, epoch } = knowledgeWindow(view); return { abilities: [{ role: 'puzzlemaster', epoch,
      remaining: since.some(entry => entry.event.type === 'information.received' && entry.event.recipientSeat === view.seat && entry.event.actualMessage.type === 'puzzlemasterDemon') ? 0 : 1 }] }; },
  },
  hooks: { onSetup: prepare,
    onNightSchedule: view => !view.state.puzzlemaster && view.self.alive && view.nightNumber > 1 ? [{ order: 1, action: prepare }] : [],
    onPrivateVisit: visit,
    onStatusChanged: (ctx, event) => synchronizeBmrMalady(ctx, event, record(ctx)),
    onAbilityLost: async (ctx, event) => { if (event.reason === 'roleChange') { await clearBmrMalady(ctx, 'puzzlemaster'); await ctx.update(d => { delete d.state.usesRemaining?.puzzlemaster; }); } },
  },
});
