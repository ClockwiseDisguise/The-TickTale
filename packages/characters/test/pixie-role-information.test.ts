import { describe, expect, it } from 'vitest';
import type { CharacterPlugin, DecisionGateway, InformationPlanForm, NightContext, StorytellerQuestion } from '@ticktale/core';
import { createTestHost } from '../../core/test/production-test-host.js';
import { makeRegistry, testPlayer, testState } from '../../core/test/night-test-kit.js';
import { pixie } from '../src/townsfolk/pixie.js';

const idle = (id: string, team: CharacterPlugin['team'] = 'townsfolk'): CharacterPlugin => ({ id, team, hooks: {} });

async function fixture(options: { role?: string; malady?: 'drunk' | 'poisoned'; vortox?: boolean; duplicate?: boolean } = {}) {
  const plugins = [pixie, idle('chef'), idle('monk'), idle('soldier'), idle('drunk', 'outsider'), idle('poisoner', 'minion'), idle('imp', 'demon')];
  const state = testState('night', 1, ['pixie', 'chef', 'monk', 'drunk', 'poisoner', 'imp'].map((role, index) => testPlayer(index + 1, { role })));
  if (options.duplicate) state.players[2]!.role = 'chef';
  const questions: StorytellerQuestion[] = [];
  let form!: InformationPlanForm;
  const gateway: DecisionGateway = { closed: false, pending: () => [], answer() {}, abandon() {}, close() {}, async open(request) {
    const question = request.question as StorytellerQuestion;
    questions.push(question);
    if (question.type !== 'freeform' || question.form?.type !== 'informationPlan') {
      // Keep the old implementation executable so the regression fails on its two-step behavior.
      if (question.type === 'choosePlayer') return request.parse([question.candidates.find(player => player.seat === 2)!]);
      if (question.type === 'freeform') return request.parse(true);
      throw new Error('Unexpected Pixie decision');
    }
    form = question.form;
    const option = form.plan.options.find(option => option.message.type === 'roleInPlay' && option.message.role === (options.role ?? 'chef'))!;
    expect(option, 'requested role must be a legal Pixie choice').toBeDefined();
    return request.parse({ planId: form.plan.id, revision: form.plan.revision, optionId: option.id });
  } };
  const host = createTestHost(state, makeRegistry(plugins), gateway);
  let ctx: NightContext = host.factory.buildNightContext({ owner: state.players[0]!, role: 'pixie', nightNumber: 1,
    night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} } });
  let effect: import('@ticktale/core').EffectId | undefined;
  if (options.malady) {
    await ctx.update(draft => { effect = draft.effects.create({ target: 1, kind: options.malady! }); });
    ctx = host.factory.buildNightContext({ owner: state.players[0]!, role: 'pixie', nightNumber: 1,
      night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} } });
  }
  if (options.vortox) ctx = { ...ctx, informationPolicy: { falseTownsfolk: true } };
  await pixie.hooks.onFirstNight!(ctx);
  return { state, host, ctx, questions, form: () => form, effect };
}

describe('Pixie role-only first-night information', () => {
  it('offers only other in-play Townsfolk roles in one decision and sends no player identity', async () => {
    const h = await fixture({ role: 'monk' });
    expect(h.form().plan.actionId).toEqual(expect.any(String));
    expect(h.form().plan.actionId).toBe(h.questions[0]!.presentation?.actionId);
    expect(h.questions.map(question => question.type === 'freeform' ? question.form?.type : question.type)).toEqual(['informationPlan']);
    expect(h.form().plan.options.map(option => option.message)).toEqual([
      { type: 'roleInPlay', role: 'chef' }, { type: 'roleInPlay', role: 'monk' },
    ]);
    expect(h.state.journal.entries.flatMap(entry => entry.event.type === 'information.received' ? [entry.event.actualMessage] : [])).toEqual([{ type: 'roleInPlay', role: 'monk' }]);
  });

  it('deduplicates repeated roles while retaining a stable death association', async () => {
    const h = await fixture({ duplicate: true });
    expect(h.form()?.plan.options.map(option => option.message)).toEqual([{ type: 'roleInPlay', role: 'chef' }]);
    await h.ctx.action.run('death', () => pixie.hooks.onOtherDeath!(h.ctx, { player: { seat: 3, alive: false }, sourceSeat: 6, phase: 'night', tags: [] }));
    expect(h.state.grantedAbilities ?? []).toEqual([]);
    await h.ctx.action.run('death', () => pixie.hooks.onOtherDeath!(h.ctx, { player: { seat: 2, alive: false }, sourceSeat: 6, phase: 'night', tags: [] }));
    expect(h.questions.at(-1)).toMatchObject({ form: { type: 'booleanRuling', yesLabel: '符合', noLabel: '不符合' } });
    expect(h.state.grantedAbilities).toContainEqual(expect.objectContaining({ seat: 1, role: 'chef', hiddenFromOwner: true }));
  });

  it.each(['drunk', 'poisoned'] as const)('allows out-of-play Townsfolk while %s, preserving the marked Townsfolk after recovery', async malady => {
    const h = await fixture({ role: 'soldier', malady });
    expect(h.form()?.plan.options.map(option => option.message)).toEqual(expect.arrayContaining([{ type: 'roleInPlay', role: 'soldier' }]));
    expect(h.form().plan.options.map(option => option.message)).toContainEqual({ type: 'roleInPlay', role: 'pixie' });
    expect(h.form().plan.options.every(option => option.message.type === 'roleInPlay' && !['drunk', 'poisoner', 'imp'].includes(option.message.role))).toBe(true);
    await h.ctx.update(draft => { draft.effects.end(h.effect!); });
    const recovered = h.host.factory.buildContext(h.state.players[0]!);
    await recovered.action.run('death', () => pixie.hooks.onOtherDeath!(recovered, { player: { seat: 2, alive: false }, sourceSeat: 6, phase: 'night', tags: [] }));
    expect(h.state.grantedAbilities).toContainEqual(expect.objectContaining({ seat: 1, role: 'soldier' }));
  });

  it.each([undefined, 'poisoned'] as const)('Vortox excludes every true in-play Townsfolk role even with %s impairment', async malady => {
    const h = await fixture({ role: 'soldier', vortox: true, malady });
    expect(h.form()?.plan.options.map(option => option.message)).toEqual([{ type: 'roleInPlay', role: 'soldier' }]);
  });
});
