import { expect, it } from 'vitest';
import { createContextFactory, createDayBus, createDeathResolver, createNightScheduler, runNight, type ContextFactory, type PluginState } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createOfficialRegistry } from '../src/registry.js';
import { drunk } from '../src/outsiders/drunk.js';

async function harness(disguise: string, answers: unknown[] = []) {
  const registry = createOfficialRegistry(); registry.register({ id: 'fixture', team: 'townsfolk', hooks: {} });
  const state = { ...testState('night', 0, [testPlayer(1, { role: 'drunk' }), testPlayer(2, { role: 'fixture' }), testPlayer(3, { role: 'imp', alignment: 'evil' }), testPlayer(4, { role: 'fixture' })]),
    setup: { spectatorVisibility: 'public' as const, setupChoices: new Map([[1, { disguise }]]) } };
  const memories = new Map<number, PluginState>(state.players.map(player => [player.seat, {}]));
  let factory!: ContextFactory;
  const death = createDeathResolver(state, { registry, buildContext: player => factory.buildContext(player) });
  factory = createContextFactory({ state, registry, scriptRoles: ['drunk', disguise, 'imp', 'poisoner', 'fixture'], pluginStates: memories, deathResolver: death,
    gateway: createStubDecisionGateway(answers, { autoConfirm: true }), random: { next: () => 0, int: min => min, pick: values => values[0]!, shuffle: values => values },
  });
  const ctx = (seat = 1) => factory.buildContext(state.players[seat - 1]!);
  const bus = createDayBus(state, { registry, buildContext: player => factory.buildContext(player) });
  await drunk.hooks.onSetup!(ctx());
  await drunk.hooks.onFirstNight!(factory.buildNightContext({ owner: state.players[0]!, role: 'drunk', nightNumber: 1, night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} } }));
  state.phase = 'day'; state.dayNumber = 1;
  const received = () => state.journal.entries.flatMap(entry => entry.event.type === 'information.received' ? [entry.event.actualMessage] : []);
  const run = async () => {
    state.phase = 'night';
    const scheduler = createNightScheduler(state, registry);
    for (const player of state.players.slice(1)) scheduler.controlFor(1, 'drunk').suppress({ seat: player.seat, alive: player.alive });
    await runNight(state, { registry, scheduler, buildContext: request => factory.buildNightContext(request) });
  };
  return { state, ctx, bus, run, received, memories };
}

it('Drunk Balloonist receives private simulated players without exposing their character types', async () => {
  const h=await harness('balloonist',[{type:'balloonistPlayer',player:{seat:3}},{type:'balloonistPlayer',player:{seat:4}}]);
  await h.run();h.state.dayNumber++;await h.run();
  expect(h.received()).toEqual([{type:'balloonistPlayer',player:{seat:3}},{type:'balloonistPlayer',player:{seat:4}}]);
  expect(h.state.players[0]!.role).toBe('drunk');
});

it('Drunk Artist may privately ask a question and receive an impaired answer without changing true identity', async () => {
  const question = '3号是恶魔吗？';
  const h = await harness('artist', [{ reference: { type: 'artistAnswer', question, answer: 'yes' }, message: { type: 'artistAnswer', question, answer: 'no' } }]);
  expect(drunk.hooks.onPrivateVisit).toBeTypeOf('function');
  await drunk.hooks.onPrivateVisit!(h.ctx(), { player: { seat: 1, alive: true }, request: { type: 'artist', question } });
  expect(h.received()).toEqual([{ type: 'artistAnswer', question, answer: 'no' }]);
  expect(h.state.players[0]!.role).toBe('drunk');
  expect(h.state.journal.entries.filter(entry => entry.event.type === 'information.received').every(entry => entry.audience.kind === 'seat' && entry.audience.seat === 1)).toBe(true);
});

it('Drunk Savant accepts two true statements, keeps them private, and resets after resurrection', async () => {
  const message = { type: 'savantStatements', statements: ['2号是善良的', '4号是善良的'], truths: [true, true] };
  const h = await harness('savant', [message, message]);
  expect(drunk.hooks.onPrivateVisit).toBeTypeOf('function');
  const event = { player: { seat: 1, alive: true }, request: { type: 'savant' as const } };
  await drunk.hooks.onPrivateVisit!(h.ctx(), event); await drunk.hooks.onPrivateVisit!(h.ctx(), event);
  expect(h.received()).toEqual([{ type: 'savantStatements', statements: message.statements }]);
  await h.ctx(3).kill({ seat: 1, alive: true }); await h.ctx(4).revive({ seat: 1, alive: false });
  await drunk.hooks.onPrivateVisit!(h.ctx(), event);
  expect(h.received()).toHaveLength(2);
  expect(h.state.journal.entries.some(entry => entry.audience.kind === 'public')).toBe(false);
});

it('Drunk Juggler records public guesses but receives a storyteller-selected count that night', async () => {
  const h = await harness('juggler', [{ type: 'jugglerCount', count: 0 }]);
  await h.bus.emit({ type: 'dawn' });
  await h.bus.emit({ type: 'publicClaim', player: { seat: 1, alive: true }, claim: { type: 'roleGuess', guesses: [{ target: { seat: 2, alive: true }, role: 'fixture' }] } });
  await h.run();
  expect(h.received()).toEqual([{ type: 'jugglerCount', count: 0 }]);
  expect(h.state.journal.entries).toContainEqual(expect.objectContaining({ event: expect.objectContaining({ type: 'action.resolved', role: 'juggler', referenceMessage: { type: 'jugglerCount', count: 1 } }) }));
  const nested = (h.memories.get(1)?.drunk as { simulatedState: PluginState }).simulatedState;
  expect(nested.juggler).toMatchObject({ firstDay: 1, guesses: 1, correct: 1, learned: true });
});

it('Drunk Flowergirl observes the actual daytime vote before receiving a false answer', async () => {
  const h = await harness('flowergirl', [{ type: 'demonVoted', yes: false }]);
  await h.bus.emit({ type: 'dawn' });
  await h.bus.emit({ type: 'voteResult', nominator: { seat: 2, alive: true }, nominee: { seat: 4, alive: true }, ballots: [{ voter: { seat: 3, alive: true }, votes: 1 }], votes: 1, threshold: 2, result: 'rejected', tied: false, invalidated: false });
  await h.run();
  expect(h.received()).toEqual([{ type: 'demonVoted', yes: false }]);
  expect(h.state.journal.entries).toContainEqual(expect.objectContaining({ event: expect.objectContaining({ type: 'action.resolved', role: 'flowergirl', referenceMessage: { type: 'demonVoted', yes: true } }) }));
});

it('Drunk Town Crier observes a Minion nomination and the next dawn clears that day record', async () => {
  const h = await harness('towncrier', [{ type: 'minionNominated', yes: false }, { type: 'minionNominated', yes: true }]);
  h.state.players[3]!.role = 'poisoner'; h.state.players[3]!.alignment = 'evil';
  await h.bus.emit({ type: 'dawn' });
  await h.bus.emit({ type: 'nomination', nominator: { seat: 4, alive: true }, nominee: { seat: 2, alive: true } });
  expect((h.memories.get(1)?.drunk as { simulatedState?: PluginState }).simulatedState?.towncrier).toMatchObject({ day: 1, minionNominated: true });
  await h.run(); h.state.phase = 'day'; h.state.dayNumber = 2; await h.bus.emit({ type: 'dawn' }); await h.run();
  expect(h.received()).toEqual([{ type: 'minionNominated', yes: false }, { type: 'minionNominated', yes: true }]);
  expect(h.state.journal.entries.filter(entry => entry.event.type === 'action.resolved').map(entry => entry.event.type === 'action.resolved' ? entry.event.referenceMessage : undefined)).toContainEqual({ type: 'minionNominated', yes: false });
});

it('Drunk Slayer forwards the formal claim as a simulated action and cannot actually kill', async () => {
  const h = await harness('slayer');
  await h.bus.emit({ type: 'publicClaim', player: { seat: 1, alive: true }, claim: { type: 'slayer', target: 3, intentId: 'drunk-shot' } });
  expect(h.state.players[2]!.alive).toBe(true);
  expect(h.state.journal.entries).toContainEqual(expect.objectContaining({ actorSeat: 1, event: expect.objectContaining({ type: 'action.started', role: 'slayer', mode: 'simulated', sourceRole: 'drunk' }) }));
});

it('Drunk Sage killed by a Demon in daytime receives its simulated death information that night', async () => {
  const h = await harness('sage', [{ type: 'demonKillerAmongTwo', players: [{ seat: 2 }, { seat: 4 }] }]);
  await h.ctx(3).kill({ seat: 1, alive: true }, { tags: ['demon-ability'] });
  expect(h.received()).toEqual([]);
  await h.run();
  expect(h.received()).toEqual([{ type: 'demonKillerAmongTwo', players: [{ seat: 2 }, { seat: 4 }] }]);
  expect(h.state.players[0]!.alive).toBe(false);
});
