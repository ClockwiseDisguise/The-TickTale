import { expect, it } from 'vitest';
import { createContextFactory, journalEntriesFor, type PluginState, type StorytellerQuestion } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createCharacterRegistry, officialCharacters, fortuneTeller, slayer } from '../src/index.js';

function harness(answers: readonly unknown[]) {
  const state = testState('night', 1, [
    testPlayer(1, {role: 'soldier'}), testPlayer(2, {role: 'fortuneteller'}),
    testPlayer(3, {role: 'recluse'}), testPlayer(4, {role: 'slayer'}),
    testPlayer(5, {role: 'imp', alignment: 'evil'}), testPlayer(6, {role: 'drunk'}),
  ]);
  const questions: StorytellerQuestion[] = [];
  const gateway = createStubDecisionGateway(answers, {autoConfirm: true});
  const open = gateway.open.bind(gateway);
  gateway.open = request => { questions.push(request.question as StorytellerQuestion); return open(request); };
  const pluginStates = new Map<number, PluginState>(state.players.map(player => [player.seat, {}]));
  pluginStates.set(2, {fortuneTeller: {redHerringSeat: 1}});
  const factory = createContextFactory({state, registry: createCharacterRegistry(officialCharacters), gateway, pluginStates,
    random: {next: () => 0, int: () => 0, pick: items => items[0]!, shuffle: items => items},
    deathResolver: {submit: async intent => {
      state.players.find(player => player.seat === intent.target.seat)!.alive = false;
      return {actuallyDied: [intent.target], preventedBy: [], chainTriggered: []};
    }},
  });
  return {state, questions, factory};
}

it('keeps the source of a planned Fortune Teller reading and a separate Recluse ruling for the Slayer', async () => {
  // Neither seat is a real Demon or the red herring, so a positive reading requires a registration.
  const {state, questions, factory} = harness([
    [3, 4], {type: 'demonAmongTwo', players: [{seat: 3}, {seat: 4}], yes: true}, {team: 'demon'},
  ]);
  const night = factory.buildNightContext({owner: state.players[1]!, role: 'fortuneteller', nightNumber: 2,
    night: {insert() {}, suppress() {}, suppressWake() {}, awaken() {}}});
  await fortuneTeller.hooks.onNight!(night);
  await slayer.hooks.onPublicClaim!(factory.buildContext(state.players[3]!), {
    player: {seat: 4, alive: true}, claim: {type: 'slayer', target: 3, intentId: 'shot-1'},
  });
  const plans = questions.flatMap(question => question.type === 'freeform' && question.form?.type === 'informationPlan'
    ? [{actorSeat: question.actorSeat, roleId: question.roleId, plan: question.form.plan}] : []);
  expect(plans).toMatchObject([{actorSeat: 2, roleId: 'fortuneteller', plan: {actionId: expect.any(String)}}]);
  const registrations = questions.filter(question => question.type === 'registerPlayer');
  expect(registrations).toMatchObject([{actorSeat: 3, roleId: 'recluse', registrationQuery: {
    askerSeat: 4, abilityRole: 'slayer', actionKey: 'shot', purpose: 'slayerShot', targetSeat: 3, reading: 'team', actionId: expect.any(String),
  }}]);
  const divinationId = plans[0]!.plan.actionId;
  expect(divinationId).not.toBe(registrations[0]!.registrationQuery!.actionId);
  expect(state.players[2]?.alive).toBe(false);
  const truth = state.journal.entries.filter(entry => entry.event.type === 'registration.resolved');
  expect(truth.map(entry => entry.event)).toMatchObject([
    {seat: 3, after: {team: 'demon'}, query: {
      askerSeat: 2, abilityRole: 'fortuneteller', actionKey: 'divination', purpose: 'demonAmongTwo', targetSeat: 3, reading: 'role', actionId: divinationId,
    }},
    {seat: 3, after: {role: 'recluse', team: 'demon'}, query: registrations[0]!.registrationQuery},
  ]);
  expect(journalEntriesFor(state.journal, {kind: 'player', seat: 2}).some(entry => entry.event.type === 'registration.resolved')).toBe(false);
});

it('keeps simulated ability metadata on the team-only registration follow-up', async () => {
  const {state, questions, factory} = harness([{team: 'demon'}, 'imp']);
  const simulated = factory.buildContext(state.players[5]!).simulate('fortuneteller', ['drunk', 'ability']);
  await simulated.action.run('divination', () => simulated.registration.identity({seat: 3, alive: true}, 'role', 'demonAmongTwo'));
  expect(questions).toHaveLength(2);
  for (const question of questions) expect(question).toMatchObject({actorSeat: 3, roleId: 'recluse', registrationQuery: {
    askerSeat: 6, abilityRole: 'fortuneteller', abilityMode: 'simulated', actionKey: 'divination', purpose: 'demonAmongTwo', targetSeat: 3, reading: 'role',
  }});
  expect(questions[1]?.registrationQuery).toEqual(questions[0]?.registrationQuery);
});

it('reuses candidate registration in one action and asks again in a separate action', async () => {
  const {state, questions, factory} = harness([{role: 'imp'}, {role: 'recluse'}]);
  const context = factory.buildContext(state.players[1]!);
  await context.action.run('information', async () => {
    const candidates = await context.registration.candidates({team: 'demon', purpose: 'firstNightInformation'});
    expect(candidates.map(player => player.seat)).toContain(3);
    expect(await context.registration.identity({seat: 3, alive: true}, 'role', 'firstNightInformation')).toMatchObject({role: 'imp'});
  });
  expect(questions.filter(question => question.type === 'registerPlayer')).toHaveLength(1);
  await context.action.run('information', async () => {
    expect(await context.registration.identity({seat: 3, alive: true}, 'role', 'firstNightInformation')).toMatchObject({role: 'recluse'});
  });
  expect(questions.filter(question => question.type === 'registerPlayer')).toHaveLength(2);
});
