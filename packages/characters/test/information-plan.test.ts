import { expect, it } from 'vitest';
import type { CharacterPlugin, DecisionGateway, GameInformation, InformationPlanForm, NightContext, StorytellerQuestion } from '@ticktale/core';
import { createTestHost } from '../../core/test/production-test-host.js';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createCharacterRegistry } from '../src/registry.js';
import { empath } from '../src/townsfolk/empath.js';
import { chef } from '../src/townsfolk/chef.js';
import { fortuneTeller } from '../src/townsfolk/fortune-teller.js';
import { recluse } from '../src/outsiders/recluse.js';
import { spy } from '../src/minions/spy.js';
import { informationEqual } from '../src/validation/fake-info.js';
import { resolveInformationPlanAnswer } from '../src/ability/information-plan.js';

function harness(plugin: CharacterPlugin, desired: GameInformation, extraRegistrars = 0, invalidateFilter = false) {
  const registry = createCharacterRegistry([plugin, recluse, spy, { id: 'imp', team: 'demon', hooks: {} }, { id: 'monk', team: 'townsfolk', hooks: {} }]);
  const state = testState('night', 1, [testPlayer(1, { role: plugin.id }), testPlayer(2, { role: 'recluse' }),
    testPlayer(3, { role: 'imp', alignment: 'evil' }), testPlayer(4, { role: 'monk' }), testPlayer(5, { role: 'spy', alignment: 'evil' })]);
  state.players.push(...Array.from({ length: extraRegistrars }, (_, index) => testPlayer(index + 6, { role: 'recluse' })));
  const questions: StorytellerQuestion[] = [];
  let form: InformationPlanForm | undefined;
  const gateway: DecisionGateway = { closed: false, pending: () => [], answer() {}, abandon() {}, close() {}, async open(request) {
    const question = request.question as StorytellerQuestion;
    questions.push(question);
    if (request.kind === 'choose') return request.parse([2, 3]);
    if (question.type === 'registerPlayer') return request.parse(question.allowed[0]);
    if (question.type === 'freeform' && question.form?.type === 'informationPlanFilter') {
      expect(state.journal.entries.filter(entry => entry.event.type === 'registration.resolved' || entry.event.type === 'information.received')).toEqual([]);
      if (invalidateFilter) state.players[2]!.alignment = 'good';
      return request.parse({ planId: question.form.planId, revision: question.form.revision, queryId: question.form.queryId, candidateIndex: 0 });
    }
    if (question.type !== 'freeform' || question.form?.type !== 'informationPlan') throw new Error('expected informationPlan');
    form = question.form;
    const option = form.plan.options.find(option => informationEqual(option.message, desired));
    if (!option) throw new Error('requested information is not legal');
    return request.parse({ planId: form.plan.id, revision: form.plan.revision, optionId: option.id });
  } };
  const host = createTestHost(state, registry, gateway);
  if (plugin.id === 'fortuneteller') host.pluginStates.set(1, { fortuneTeller: { redHerringSeat: 4 } });
  const context = () => host.factory.buildNightContext({ owner: state.players[0]!, role: plugin.id, nightNumber: 2,
    night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} } });
  const run = async (ctx: NightContext = context()) => {
    await (plugin.hooks.onNight ?? plugin.hooks.onFirstNight)!(ctx);
  };
  const received = () => state.journal.entries.flatMap(entry => entry.event.type === 'information.received' ? [entry.event.actualMessage] : []);
  return { state, host, questions, context, run, received, form: () => form! };
}

it.each([
  { plugin: empath, message: { type: 'evilNeighborCount', count: 0 } },
  { plugin: chef, message: { type: 'evilNeighborPairs', count: 1 } },
] as const)('$plugin.id commits registration evidence and information in one storyteller submission', async ({ plugin, message }) => {
  const h = harness(plugin, message); await h.run();
  expect(h.questions).toHaveLength(1);
  expect(h.received()).toEqual([message]);
  expect(h.state.journal.entries.some(entry => entry.event.type === 'registration.resolved')).toBe(true);
  const plan = h.form().plan;
  expect(plan.options.length).toBeGreaterThan(1);
  expect(plan.defaultOptionId).toBeUndefined();
  expect(() => resolveInformationPlanAnswer(plan, { planId: plan.id, revision: plan.revision + 1, optionId: plan.options[0]!.id })).toThrow('stale');
  expect(() => resolveInformationPlanAnswer(plan, { planId: plan.id, revision: plan.revision, optionId: plan.options[0]!.id, registrationVariantId: 'foreign' })).toThrow();
});

it('a fixed Demon hit cannot become negative by changing the other target registration', async () => {
  const message: GameInformation = { type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: 3 }], yes: true };
  const h = harness(fortuneTeller, message); await h.run();
  expect(h.form().plan.options.map(option => option.message)).toEqual([message]);
  expect(h.received()).toEqual([message]);
  expect(h.state.journal.entries.filter(entry => entry.event.type === 'registration.resolved')).toEqual([]);
});

it('Vortox information remains a required single submission and excludes its chosen registered truth', async () => {
  const message: GameInformation = { type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: 3 }], yes: false };
  const h = harness(fortuneTeller, message); await h.run({ ...h.context(), informationPolicy: { falseTownsfolk: true } });
  expect(h.form().plan.options.map(option => option.message)).toEqual([message]);
  expect(h.received()).toEqual([message]);
  expect(h.context().history.resolutions.at(-1)).toMatchObject({ reason: 'vortox', referenceMessage: { yes: true } });
});

it('the same living neighbor is counted twice with one registration choice', async () => {
  const h = harness(empath, { type: 'evilNeighborCount', count: 2 });
  h.state.players.slice(2).forEach(player => { player.alive = false; });
  await h.run();
  expect(h.form().plan.options.map(option => 'count' in option.message ? option.message.count : undefined).sort()).toEqual([0, 2]);
  expect(h.state.journal.entries.filter(entry => entry.event.type === 'registration.resolved')).toHaveLength(1);
});

it('preparing actual Recluse and Spy candidates has no decisions or journal writes', async () => {
  const h = harness(empath, { type: 'evilNeighborCount', count: 0 }); const ctx = h.context();
  await ctx.action.run('information', async () => {
    const before = h.state.journal.entries.length;
    const plan = await ctx.registration.prepare([{ player: ctx.players[1]!, reading: 'alignment' }, { player: ctx.players[4]!, reading: 'alignment' }]);
    expect(plan.queries.map(query => query.candidates.length)).toEqual([2, 2]);
    expect(h.state.journal.entries).toHaveLength(before);
    expect(h.questions).toEqual([]);
  });
});

it('large registration products use private filtering without committing until final information', async () => {
  const h = harness(chef, { type: 'evilNeighborPairs', count: 0 }, 9);
  await h.run();
  expect(h.questions.some(question => question.type === 'freeform' && question.form?.type === 'informationPlanFilter')).toBe(true);
  expect(h.form().registrationVariants.length).toBeLessThanOrEqual(128);
  expect(h.received()).toEqual([{ type: 'evilNeighborPairs', count: 0 }]);
});

it('authority changes while filtering reject the old draft without committing registration or information', async () => {
  const h = harness(chef, { type: 'evilNeighborPairs', count: 0 }, 9, true);
  await expect(h.run()).rejects.toThrow('stale information plan');
  expect(h.received()).toEqual([]);
  expect(h.state.journal.entries.filter(entry => entry.event.type === 'registration.resolved')).toEqual([]);
});

it('reports interferenceSources only for seats whose misregistration can actually alter the plan options', async () => {
  // Empath (seat 1) has Recluse (seat 2) and Spy (seat 5) as neighbors: both can alter count (0 / 1 / 2).
  const empathHarness = harness(empath, { type: 'evilNeighborCount', count: 1 });
  await empathHarness.run();
  const empathRef = (empathHarness.questions[0] as { reference?: Record<string, unknown> }).reference;
  expect(empathRef?.interferenceSources).toEqual([{ seat: 2, roleId: 'recluse' }, { seat: 5, roleId: 'spy' }]);

  // Chef: Recluse (2) is next to Imp (3), so Recluse can raise count 0 -> 1; Spy (5) sits between Monk (4) and Chef (1), so Spy cannot alter pairs.
  const chefHarness = harness(chef, { type: 'evilNeighborPairs', count: 0 });
  await chefHarness.run();
  const chefRef = (chefHarness.questions[0] as { reference?: Record<string, unknown> }).reference;
  expect(chefRef?.interferenceSources).toEqual([{ seat: 2, roleId: 'recluse' }]);

  // Fortune Teller picking Recluse (2) + Imp (3): Imp guarantees yes:true, so Recluse cannot alter options.
  const ftHarness = harness(fortuneTeller, { type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: 3 }], yes: true });
  await ftHarness.run();
  const ftPlanQuestion = ftHarness.questions.find(q => q.type === 'freeform' && q.form?.type === 'informationPlan') as { reference?: Record<string, unknown> };
  expect(ftPlanQuestion.reference?.interferenceSources).toBeUndefined();

  // Impaired Empath: all options are already reachable with zero registration changes, so interferenceSources is omitted.
  const drunkEmpath = harness(empath, { type: 'evilNeighborCount', count: 2 });
  await drunkEmpath.context().update(draft => { draft.effects.create({ target: 1, kind: 'drunk' }); });
  await drunkEmpath.run();
  const drunkRef = (drunkEmpath.questions[0] as { reference?: Record<string, unknown> }).reference;
  expect(drunkRef?.interferenceSources).toBeUndefined();
});
