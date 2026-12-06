import type { GameInformation, InformationForm, NightContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { forcedFalseInformation, impaired, learnInformation } from '../ability/ability.js';
import { informationEqual, informationSchema } from '../validation/fake-info.js';

async function calculate(ctx: NightContext): Promise<void> {
  return ctx.action.run('information', async () => {
    const resolutions = ctx.history.resolutions.filter(event => event.day === ctx.clock.dayNumber && event.actor !== ctx.self.seat);
    const evidence = await ctx.interactions.malfunctions();
    const uncertainty = evidence.filter(event => event.certainty === 'assisted' && event.seat !== ctx.self.seat);
    const candidates = [...new Set([
      ...resolutions.filter(event => event.referenceMessage && event.actualMessage
        && !informationEqual(event.referenceMessage, event.actualMessage)).map(event => event.actor),
      ...evidence.filter(event => event.certainty === 'automatic' && event.seat !== ctx.self.seat).map(event => event.seat),
    ])];
    const truth: GameInformation = { type: 'abilityMalfunctionCount', count: candidates.length };
    const form: InformationForm = { type: 'information', shape: 'number', field: 'count', min: 0, max: Math.max(0, ctx.players.length - 1), editable: true, targets: [], value: truth };
    const schema = informationSchema(form);
    // Canonical outputs identify observable deviations. Protections, registration, death and non-output
    // abilities still require the storyteller's judgment; status flags alone are never evidence.
    const answer = await ctx.storyteller.decide({ type: 'freeform', prompt: '数学家：核定自上个黎明到现在，因其他角色能力而未正常生效的不同玩家人数。排除数学家自身、同一玩家重复异常、醉毒但实际正常的能力；结合能力记录补入登记干扰、保护失效等不能自动推导的异常。',
      form, schema, reference: { reason: 'mathematician', candidates, resolutions: JSON.parse(JSON.stringify(resolutions)),
        evidence: JSON.parse(JSON.stringify(evidence)), uncertainty: JSON.parse(JSON.stringify(uncertainty)), truth } });
    const reference = schema.parse(answer);
    if (forcedFalseInformation(ctx) || impaired(ctx)) { await learnInformation(ctx, reference); return; }
    await ctx.inform(reference); ctx.action.resolve({ outcome: 'effective', referenceMessage: reference, consideredSeats: candidates });
  });
}
export const mathematician = defineCharacter('mathematician', '数学家', { team: 'townsfolk', firstNightOrder: 316, order: 316, hooks: {
  onFirstNight: calculate, onNight: calculate,
  passive: { expectedNightWake: ctx => ctx.self.alive && ctx.ability.active },
} });
