import { describe, expect, it } from 'vitest';
import type { CharacterPlugin, DecisionGateway, InformationPlanForm, NightContext, StorytellerQuestion } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { runNight } from '../../core/src/night/night-pipeline.js';
import { createTestHost } from '../../core/test/production-test-host.js';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createCharacterRegistry } from '../src/registry.js';
import { recluse } from '../src/outsiders/recluse.js';
import { spy } from '../src/minions/spy.js';
import { noble } from '../src/townsfolk/noble.js';
import { steward } from '../src/townsfolk/steward.js';
import { knight } from '../src/townsfolk/knight.js';
import { shugenja } from '../src/townsfolk/shugenja.js';
import { general } from '../src/townsfolk/general.js';
import { highPriestess } from '../src/townsfolk/high-priestess.js';

const plugins = new Map([noble, steward, knight, shugenja, general, highPriestess].map(plugin => [plugin.id, plugin]));

const nobleInfo = (...seats: number[]) => ({ type: 'noblePlayers', players: seats.map(seat => ({ seat })) });
const knightInfo = (...seats: number[]) => ({ type: 'knightPlayers', players: seats.map(seat => ({ seat })) });
const stewardInfo = (seat: number) => ({ type: 'stewardPlayer', player: { seat } });
const highPriestessInfo = (seat: number) => ({ type: 'highPriestessPlayer', player: { seat } });
const directionInfo = (direction: 'clockwise' | 'counterclockwise') => ({ type: 'shugenjaDirection', direction });
const advantageInfo = (advantage: 'good' | 'evil' | 'neither') => ({ type: 'generalAdvantage', advantage });

function harness(role: string, answers: readonly unknown[], day = 0, choosePlan?: (form: InformationPlanForm) => unknown) {
  const plugin = plugins.get(role);
  expect(plugin, `缺少完整的 ${role} 插件`).toBeDefined();
  const registry = createCharacterRegistry([plugin!, recluse, spy,
    { id: 'monk', team: 'townsfolk', hooks: {} }, { id: 'saint', team: 'outsider', hooks: {} },
    { id: 'poisoner', team: 'minion', hooks: {} }, { id: 'imp', team: 'demon', hooks: {} },
  ]);
  const state = testState('night', day, [testPlayer(1, { role }), testPlayer(2, { role: 'monk' }),
    testPlayer(3, { role: 'imp', alignment: 'evil' }), testPlayer(4, { role: 'poisoner', alignment: 'evil' }),
    testPlayer(5, { role: 'saint', alive: false })]);
  const questions: StorytellerQuestion[] = [];
  const stub = createStubDecisionGateway(answers);
  const gateway: DecisionGateway = { ...stub, open(request) {
    const question = request.question as StorytellerQuestion; questions.push(question);
    if (choosePlan && question.type === 'freeform' && question.form?.type === 'informationPlan') return Promise.resolve(request.parse(choosePlan(question.form)));
    return stub.open(request);
  } };
  const host = createTestHost(state, registry, gateway);
  const context = () => host.factory.buildNightContext({ owner: state.players[0]!, role, nightNumber: state.dayNumber + 1,
    night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} } });
  const received = () => state.journal.entries.flatMap(entry => entry.event.type === 'information.received' ? [entry.event.actualMessage] : []);
  const run = (ctx = context()) => plugin!.hooks.onFirstNight!(ctx);
  const poison = () => host.factory.buildContext(state.players[0]!).update(draft => { draft.effects.create({ target: 1, kind: 'poisoned' }); });
  return { plugin: plugin!, registry, state, host, questions, context, received, run, poison };
}

describe('experimental information roles', () => {

  it('Noble accepts exactly one registered evil player, including self and dead players', async () => {
    const h = harness('noble', [nobleInfo(1, 3, 5)]);
    await h.run();
    expect(h.received()).toEqual([nobleInfo(1, 3, 5)]);
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'information.received').every(entry => entry.audience.kind === 'seat' && entry.audience.seat === 1)).toBe(true);
    const resolution = h.context().history.resolutions.at(-1)!;
    expect(resolution.outcome).toBe('effective');
  });

  it.each([[1, 2, 5], [1, 3, 4], [1, 1, 3], [1, 3, 99]].map(seats => [seats]))('Noble rejects unauthorized combinations %j', async seats => {
    const h = harness('noble', [nobleInfo(...seats)]);
    await expect(h.run()).rejects.toThrow();
    expect(h.received()).toEqual([]);
  });

  it.each([[1, 2, 5], [1, 3, 4]].map(seats => [seats]))('Vortox Noble accepts semantic falsehood %j', async seats => {
    const h = harness('noble', [nobleInfo(...seats)]);
    await h.run({ ...h.context(), informationPolicy: { falseTownsfolk: true } });
    expect(h.received()).toEqual([nobleInfo(...seats)]);
    expect(h.context().history.resolutions.at(-1)).toMatchObject({ outcome: 'ineffective', reason: 'vortox' });
  });

  it('Vortox rejects a different but still true Noble triple even when poisoned', async () => {
    const h = harness('noble', [nobleInfo(1, 3, 5)]);
    await h.poison();
    await expect(h.run({ ...h.context(), informationPolicy: { falseTownsfolk: true } })).rejects.toThrow();
  });

  it.each([nobleInfo(1, 3, 5), nobleInfo(1, 3, 4)])('poisoned Noble may receive true or false information', async answer => {
    const h = harness('noble', [answer]); await h.poison(); await h.run();
    expect(h.received()).toEqual([answer]);
  });

  it('Steward permits a good self and a dead good player', async () => {
    for (const seat of [1, 5]) { const h = harness('steward', [stewardInfo(seat)]); await h.run(); expect(h.received()).toEqual([stewardInfo(seat)]); }
  });

  it('healthy Steward rejects evil and Vortox Steward requires evil', async () => {
    const healthy = harness('steward', [stewardInfo(3)]); await expect(healthy.run()).rejects.toThrow();
    const falseInfo = harness('steward', [stewardInfo(3)]); await falseInfo.run({ ...falseInfo.context(), informationPolicy: { falseTownsfolk: true } });
    const stillTrue = harness('steward', [stewardInfo(2)]); await expect(stillTrue.run({ ...stillTrue.context(), informationPolicy: { falseTownsfolk: true } })).rejects.toThrow();
    expect(falseInfo.received()).toEqual([stewardInfo(3)]);
  });

  it('Knight can learn a Minion, self and dead non-Demons', async () => {
    for (const seats of [[2, 4], [1, 5]]) { const h = harness('knight', [knightInfo(...seats)]); await h.run(); expect(h.received()).toEqual([knightInfo(...seats)]); }
  });

  it('Vortox Knight requires at least one registered Demon', async () => {
    const h = harness('knight', [knightInfo(2, 3)]); await h.run({ ...h.context(), informationPolicy: { falseTownsfolk: true } });
    const truePair = harness('knight', [knightInfo(2, 4)]); await expect(truePair.run({ ...truePair.context(), informationPolicy: { falseTownsfolk: true } })).rejects.toThrow();
    expect(h.received()).toEqual([knightInfo(2, 3)]);
  });

  it.each(['noble', 'steward', 'knight'])('%s rejects wrong information shapes', async role => {
    const h = harness(role, [{ type: 'balloonistPlayer', player: { seat: 2 } }]);
    await expect(h.run()).rejects.toThrow();
  });

  it('Noble uses actual Recluse and Spy alignment rulings', async () => {
    const h = harness('noble', [], 0, form => {
      const variant = form.registrationVariants.find(variant => variant.changes.some(change => change.targetSeat === 2 && change.alignment === 'evil')
        && variant.changes.some(change => change.targetSeat === 4 && change.alignment === 'good'))!;
      const option = form.plan.options.find(option => JSON.stringify(option.message) === JSON.stringify(nobleInfo(1, 2, 4)))!;
      return { planId: form.plan.id, revision: form.plan.revision, optionId: option.id, registrationVariantId: variant.id };
    });
    h.state.players[1]!.role = 'recluse'; h.state.players[3]!.role = 'spy';
    await h.run();
    expect(h.received()).toEqual([nobleInfo(1, 2, 4)]);
    expect(h.questions).toHaveLength(1);
    const registrations = h.state.journal.entries.flatMap(entry => entry.event.type === 'registration.resolved' ? [entry.event] : []);
    expect(registrations).toHaveLength(2);
    expect(registrations.every(event => event.query?.reading === 'alignment' && event.query.abilityRole === 'noble' && !!event.query.actionId)).toBe(true);
  });

  it('Knight rejects a true pair combined with a conflicting Demon registration', async () => {
    const h = harness('knight', [], 0, form => {
      const variant = form.registrationVariants.find(variant => variant.changes.some(change => change.targetSeat === 2 && change.team === 'demon'))!;
      const option = form.plan.options.find(option => JSON.stringify(option.message) === JSON.stringify(knightInfo(2, 4)))!;
      return { planId: form.plan.id, revision: form.plan.revision, optionId: option.id, registrationVariantId: variant.id };
    });
    h.state.players[1]!.role = 'recluse';
    await expect(h.run()).rejects.toThrow();
    const question = h.questions.find(q => q.type === 'freeform' && q.form?.type === 'informationPlan');
    expect(question?.type === 'freeform' && question.form?.type === 'informationPlan' && question.form.registrationVariants.some(variant => variant.changes.some(change => change.reading === 'role'))).toBe(true);
  });

  it.each(['clockwise', 'counterclockwise'] as const)('Shugenja handles seat-ring wrapping (%s)', async direction => {
    const h = harness('shugenja', [directionInfo(direction)]);
    for (const player of h.state.players) player.alignment = 'good';
    h.state.players[direction === 'clockwise' ? 1 : 4]!.alignment = 'evil';
    await h.run(); expect(h.received()).toEqual([directionInfo(direction)]);
    expect(h.questions.at(-1)).toMatchObject({ reference: { truth: directionInfo(direction), truthCount: 1 } });
  });

  it.each(['clockwise', 'counterclockwise'] as const)('Shugenja permits either equidistant direction (%s)', async direction => {
    const h = harness('shugenja', [directionInfo(direction)]); await h.run(); expect(h.received()).toEqual([directionInfo(direction)]);
    expect(h.questions.at(-1)).toMatchObject({ reference: { truthCount: 2 } });
  });

  it.each(['clockwise', 'counterclockwise'] as const)('Vortox preserves arbitrary tied Shugenja information (%s)', async direction => {
    // Both directions are explicitly arbitrary under the ability; neither asserts a unique truth.
    const h = harness('shugenja', [directionInfo(direction)]);
    await h.run({ ...h.context(), informationPolicy: { falseTownsfolk: true } });
    expect(h.received()).toEqual([directionInfo(direction)]);
    expect(h.context().history.resolutions.at(-1)?.reason).not.toBe('vortox');
  });

  it('Vortox Shugenja reverses a definite nearest direction', async () => {
    const h = harness('shugenja', [directionInfo('counterclockwise')]);
    h.state.players[1]!.alignment = 'evil';
    await h.run({ ...h.context(), informationPolicy: { falseTownsfolk: true } });
    expect(h.received()).toEqual([directionInfo('counterclockwise')]);
  });

  it.each(['general', 'highpriestess'])('%s asks for a fresh subjective reference each night', async role => {
    const answers = role === 'general' ? [advantageInfo('evil'), advantageInfo('neither')] : [highPriestessInfo(5), highPriestessInfo(5)];
    const h = harness(role, answers.map(message => ({ reference: message, message }))); await h.run(); h.state.dayNumber++;
    await h.plugin.hooks.onNight!(h.context()); expect(h.received()).toEqual(answers);
  });

  it.each(['general', 'highpriestess'])('%s Vortox alternatives exclude the storyteller reference', async role => {
    const truth = role === 'general' ? advantageInfo('good') : highPriestessInfo(5);
    const lie = role === 'general' ? advantageInfo('evil') : highPriestessInfo(3);
    const h = harness(role, [{ reference: truth, message: lie }]); await h.run({ ...h.context(), informationPolicy: { falseTownsfolk: true } });
    expect(h.questions).toHaveLength(1);
    expect(h.questions[0]).toMatchObject({ form: { type: 'subjectiveInformation', policy: 'false' } });
    expect(h.received()).toEqual([lie]);
    expect(h.context().history.resolutions.at(-1)).toMatchObject({ referenceMessage: truth, actualMessage: lie, reason: 'vortox' });
    const same = harness(role, [{ reference: truth, message: truth }]); await expect(same.run({ ...same.context(), informationPolicy: { falseTownsfolk: true } })).rejects.toThrow();
  });

  it.each(['general', 'highpriestess'])('%s poison permits retaining the subjective reference', async role => {
    const truth = role === 'general' ? advantageInfo('neither') : highPriestessInfo(1);
    const h = harness(role, [{ reference: truth, message: truth }]); await h.poison(); await h.run(); expect(h.received()).toEqual([truth]);
    expect(h.questions).toHaveLength(1);
  });

  it('records the direct General answer without inventing a reference or relaxing other questions', async () => {
    const message = advantageInfo('neither');
    const h = harness('general', [{message}]);
    await h.run({ ...h.context(), informationPolicy: { falseTownsfolk: true } });
    expect(h.questions).toHaveLength(1);
    expect(h.received()).toEqual([message]);
    expect(h.context().history.resolutions.at(-1)).toMatchObject({actualMessage:message, reason:'vortox'});
    expect(h.context().history.resolutions.at(-1)?.referenceMessage).toBeUndefined();
    const other = harness('highpriestess', [{message: highPriestessInfo(1)}]);
    await expect(other.run()).rejects.toThrow();
    expect(other.received()).toEqual([]);
  });

  it('rejects an unknown subjective reference without delivering or recording a ruling', async () => {
    const h = harness('general', [{ reference: highPriestessInfo(1), message: advantageInfo('good') }]);
    await h.poison(); await expect(h.run()).rejects.toThrow();
    expect(h.received()).toEqual([]);
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'information.rulingRecorded')).toEqual([]);
  });

  it.each(['noble', 'steward', 'knight', 'shugenja'])('%s schedules its first information on a later night only once', async role => {
    const answer = role === 'noble' ? nobleInfo(1, 3, 5) : role === 'steward' ? stewardInfo(2) : role === 'knight' ? knightInfo(2, 4) : directionInfo('clockwise');
    const h = harness(role, [answer], 3);
    await runNight(h.state, { registry: h.registry, buildContext: request => h.host.factory.buildNightContext(request) });
    h.state.dayNumber++;
    await runNight(h.state, { registry: h.registry, buildContext: request => h.host.factory.buildNightContext(request) });
    expect(h.received()).toEqual([answer]);
    await h.plugin.hooks.onAbilityLost!(h.host.factory.buildContext(h.state.players[0]!), { reason: 'roleChange' });
    expect(h.plugin.hooks.onNightSchedule!({ self: h.context().self, players: h.context().players, state: h.context().state, ability: h.context().ability, nightNumber: 6 })).toHaveLength(1);
  });

  it.each(['noble', 'steward', 'knight', 'shugenja'])('%s receives its first information when created after its normal slot', async role => {
    const answer = role === 'noble' ? nobleInfo(1, 3, 5) : role === 'steward' ? stewardInfo(2) : role === 'knight' ? knightInfo(2, 4) : directionInfo('clockwise');
    const h = harness(role, [answer], 3);
    h.state.players[0]!.role = 'monk';
    const changer: CharacterPlugin = { id: 'changer', team: 'townsfolk', order: 400, hooks: {
      onNight: async ctx => { await ctx.changeRole({ seat: 1, alive: true }, role); },
    } };
    h.registry.register(changer); h.state.players.push(testPlayer(6, { role: 'changer' })); h.host.pluginStates.set(6, {});
    await runNight(h.state, { registry: h.registry, buildContext: request => h.host.factory.buildNightContext(request) });
    expect(h.received()).toEqual([answer]);
    expect(h.state.nightAwakened).toContain(1);
  });

  it('revival lets a first-information ability start again', async () => {
    const h = harness('steward', [stewardInfo(2), stewardInfo(5)]);
    await h.run(); h.state.dayNumber = 2;
    await h.host.factory.buildContext(h.state.players[1]!).kill({ seat: 1, alive: true });
    await h.host.factory.buildContext(h.state.players[1]!).revive({ seat: 1, alive: false });
    await runNight(h.state, { registry: h.registry, buildContext: request => h.host.factory.buildNightContext(request) });
    expect(h.received()).toEqual([stewardInfo(2), stewardInfo(5)]);
  });

  it.each(['noble', 'steward', 'knight', 'shugenja', 'general', 'highpriestess'])('%s skips dead or inactive owners', async role => {
    const h = harness(role, []); h.state.players[0]!.alive = false; await h.run();
    h.state.players[0]!.alive = true; const ctx = h.context(); await h.run({ ...ctx, ability: { ...ctx.ability, active: false } } as NightContext);
    expect(h.questions).toEqual([]);
  });
});
