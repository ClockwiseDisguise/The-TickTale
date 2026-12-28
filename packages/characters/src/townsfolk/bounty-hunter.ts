import { defineCharacter } from '../define-character.js';
import type { NightContext, PluginContext } from '@ticktale/core';
import { adjustableInformation, forcedFalseInformation, informationRef } from '../ability/ability.js';
import { planInformation } from '../ability/information-plan.js';
import { characterSetupModifiers } from '../setup-modifiers.js';
interface Hunt { knownSeats: number[]; currentTargetSeat?: number; pendingNext: boolean }
const record = (ctx: PluginContext) => ctx.state.bountyHunter as Hunt | undefined;
async function learn(ctx: NightContext): Promise<void> {
  if (!ctx.self.alive || !ctx.ability.active || record(ctx)?.pendingNext === false) return;
  await ctx.action.run('information', async () => {
    const previous = record(ctx);
    const candidates = ctx.players.filter(p => !previous?.knownSeats.includes(p.seat));
    const messages = candidates.map(p => ({ type: 'bountyHunterPlayer' as const, player: informationRef(p) }));
    if (!messages.length) return;
    const eligibility = await ctx.registration.prepare(candidates.map(player => ({ player, reading: 'alignment', purpose: 'firstNightInformation' })));
    if (!adjustableInformation(ctx) && !forcedFalseInformation(ctx) && !eligibility.queries.some(query => query.candidates.some(identity => identity.alignment === 'evil'))) return;
    const message = await planInformation(ctx, { prompt: '赏金猎人：选择一名尚未告知的邪恶玩家', messages,
      reads: candidates.map(player => ({ player, reading: 'alignment', purpose: 'firstNightInformation' })),
      registrationEquivalence: identity => identity.alignment,
      evaluate: identities => messages.filter(m => identities.get(m.player.seat)!.alignment === 'evil') });
    if (message.type !== 'bountyHunterPlayer') return;
    await ctx.update(d => { d.state.bountyHunter = { knownSeats: [...(previous?.knownSeats ?? []), message.player.seat], currentTargetSeat: message.player.seat,
      pendingNext: !ctx.players.find(p => p.seat === message.player.seat)!.alive } satisfies Hunt; });
  });
}
export const bountyHunter = defineCharacter('bountyhunter', '赏金猎人', {
  team: 'townsfolk', firstNightOrder: 288, order: 288, setup: characterSetupModifiers.bountyhunter,
  hooks: { onSetup: async ctx => { await ctx.interactions.onAbilityAcquired(); }, onFirstNight: learn, onNight: learn,
    onOtherDeath: async (ctx, event) => { if (record(ctx)?.currentTargetSeat === event.player.seat) await ctx.update(d => { (d.state.bountyHunter as Hunt).pendingNext = true; }); },
    onAbilityLost: async (ctx, event) => { if (event.reason === 'roleChange') await ctx.update(d => { delete d.state.bountyHunter; }); },
  },
});
