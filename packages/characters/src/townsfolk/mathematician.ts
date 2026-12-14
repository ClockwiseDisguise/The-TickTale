import type { GameInformation, NightContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { informationEqual } from '../validation/fake-info.js';
import { decideSubjectiveInformation, deliverSubjectiveInformation } from '../ability/subjective-information.js';

async function calculate(ctx: NightContext): Promise<void> {
  return ctx.action.run('information', async () => {
    const others = new Set(ctx.players.filter(player => player.seat !== ctx.self.seat).map(player => player.seat));
    const resolutions = ctx.history.resolutions.filter(event => event.day === ctx.clock.dayNumber && others.has(event.actor));
    const records = (await ctx.interactions.malfunctions()).filter(event => others.has(event.seat));
    const candidates = [...new Set([
      ...resolutions.filter(event => event.referenceMessage && event.actualMessage
        && !informationEqual(event.referenceMessage, event.actualMessage)).map(event => event.actor),
      ...records.filter(event => event.certainty === 'automatic').map(event => event.seat),
    ])];
    // Once a player counts, a second uncertain action cannot change the number.
    const evidence = records.filter(event => event.certainty === 'automatic' || !candidates.includes(event.seat));
    const uncertainty = evidence.filter(event => event.certainty === 'assisted');
    const truth: GameInformation = { type: 'abilityMalfunctionCount', count: candidates.length };
    const references: GameInformation[] = Array.from({ length: ctx.players.length }, (_, count) => ({ type: 'abilityMalfunctionCount', count }));
    // Canonical outputs identify observable deviations. Protections, registration, death and non-output
    // abilities still require the storyteller's judgment; status flags alone are never evidence.
    const answer = await decideSubjectiveInformation(ctx, { label: '数学家', prompt: '数学家：自上个黎明以来，有几名其他玩家的能力因其他角色而未正常生效？',
      references, defaultReference: truth, referenceContext: { reason: 'mathematician', candidates,
        ...(ctx.ability.mode === 'simulated' ? { impairment: 'simulated' } : {}),
        evidence: JSON.parse(JSON.stringify(evidence)), uncertainty: JSON.parse(JSON.stringify(uncertainty)), truth } });
    await deliverSubjectiveInformation(ctx, answer, candidates);
  });
}
export const mathematician = defineCharacter('mathematician', '数学家', { team: 'townsfolk', firstNightOrder: 316, order: 316, hooks: {
  onFirstNight: calculate, onNight: calculate,
  passive: { expectedNightWake: ctx => ctx.self.alive && ctx.ability.active },
} });
