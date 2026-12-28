import { pendingBrew } from '../ability/role-information.js';
import type { GameInformation, NightContext } from '@ticktale/core';
import { characterName, defineCharacter } from '../define-character.js';
import { adjustableInformation, forcedFalseInformation } from '../ability/ability.js';
import { informationEqual } from '../validation/fake-info.js';
import { decideSubjectiveInformation, deliverSubjectiveInformation } from '../ability/subjective-information.js';

async function calculate(ctx: NightContext): Promise<void> {
  return ctx.action.run('information', async () => {
    const others = new Set(ctx.players.filter(player => player.seat !== ctx.self.seat).map(player => player.seat));
    const resolutions = ctx.history.resolutions.filter(event => event.day === ctx.clock.dayNumber && others.has(event.actor));
    const records = (await ctx.interactions.malfunctions()).filter(event => others.has(event.seat));
    const candidates = [...new Set([
      ...ctx.history.redirectedActors.filter(seat => others.has(seat)),
      // A permitted answer can differ from the reference without a malfunction.
      ...resolutions.filter(event => event.outcome !== 'effective' && event.referenceMessage && event.actualMessage
        && !informationEqual(event.referenceMessage, event.actualMessage)).map(event => event.actor),
      ...records.filter(event => event.certainty === 'automatic').map(event => event.seat),
    ])];
    // Once a player counts, a second uncertain action cannot change the number.
    const evidence = records.filter(event => event.certainty === 'automatic'
      || event.certainty === 'assisted' && !candidates.includes(event.seat));
    const uncertainty = evidence.filter(event => event.certainty === 'assisted');
    const truth: GameInformation = { type: 'abilityMalfunctionCount', count: candidates.length };
    const references: GameInformation[] = Array.from({ length: ctx.players.length }, (_, count) => ({ type: 'abilityMalfunctionCount', count }));
    // A resolved jinx cannot settle an unrelated failed action or a protected attack.
    const resolved = new Set(records.flatMap(row => row.actionIds));
    const hasJinx = records.some(row => row.ruleId === 'mathematician-lunatic' || row.ruleId === 'mathematician-drunk' || row.ruleId === 'wudaozhe-mathematician');
    const outside = resolutions.filter(event => hasJinx && !candidates.includes(event.actor)
      && !(event.referenceMessage && event.actualMessage)
      && (event.outcome === 'noChange' || event.outcome === 'ineffective')
      // The Imp can pick an already dead seat. A blocked kill is explicitly 'prevented'.
      && !(event.role === 'imp' && event.outcome === 'noChange' && event.deathOutcome === 'noChange')
      && !(event.mode === 'simulated' && event.actionId && resolved.has(event.actionId)));
    const pending = outside.map(event => ({ seat: event.actor, certainty: 'assisted',
      reason: `${characterName(event.role) ?? '该角色'}的行动没有生效，请核对是否由其他角色造成。` }));
    const referenceContext = { reason: 'mathematician', candidates, truth,
      evidence: JSON.parse(JSON.stringify([...evidence, ...pending])),
      uncertainty: JSON.parse(JSON.stringify([...uncertainty, ...pending])) };
    const determined = hasJinx && !uncertainty.length && !pending.length;
    if (!pendingBrew(ctx) && determined && ctx.ability.mode === 'actual' && !adjustableInformation(ctx) && !forcedFalseInformation(ctx)) {
      await ctx.inform(truth);
      ctx.action.rule({ type: 'information.rulingRecorded', policy: 'truthful',
        reference: { ...referenceContext, reference: truth, message: truth } });
      ctx.action.resolve({ outcome: 'effective', referenceMessage: truth, consideredSeats: candidates });
      return;
    }
    const answer = await decideSubjectiveInformation(ctx, { label: '数学家', prompt: '数学家：自上个黎明以来，有几名其他玩家的能力因其他角色而未正常生效？',
      references: determined ? [truth] : references, ...(determined ? { messages: references } : {}),
      defaultReference: truth, referenceContext });
    await deliverSubjectiveInformation(ctx, answer, candidates);
  });
}
export const mathematician = defineCharacter('mathematician', '数学家', { team: 'townsfolk', firstNightOrder: 316, order: 316, hooks: {
  onFirstNight: calculate, onNight: calculate,
  passive: { expectedNightWake: ctx => ctx.self.alive && ctx.ability.active },
} });
