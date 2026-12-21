import { expect, it } from 'vitest';
import { createContextFactory, createDeathResolver, createNightScheduler, createDayBus, evaluateWinCondition, recordGameEvent, runNight, type ContextFactory, type NightScheduler, type PluginState, type PublicClaim } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createOfficialRegistry } from '../src/registry.js';
import { executeSeat } from '../../core/src/day/execution.js';

function harness(answers: unknown[], roles = ['philosopher', 'fixture', 'imp', 'fixture'], script = ['philosopher', 'monk', 'imp', 'fixture'], day = 1) {
  const registry = createOfficialRegistry();
  registry.register({ id: 'fixture', team: 'townsfolk', hooks: {} });
  const state = testState('night', day, roles.map((role, index) => testPlayer(index + 1, { role, alignment: ['minion', 'demon'].includes(registry.get(role)!.team) ? 'evil' : 'good' })));
  const memories = new Map<number, PluginState>(state.players.map(player => [player.seat, {}]));
  let factory!: ContextFactory; let scheduler: NightScheduler | undefined;
  const death = createDeathResolver(state, { registry, buildContext: player => factory.buildContext(player), buildGrantedContext: grant => factory.buildGrantedContext!(grant) });
  factory = createContextFactory({ state, registry, scriptRoles: script, pluginStates: memories, deathResolver: death,
    gateway: createStubDecisionGateway(answers, { autoConfirm: true }), random: { next: () => 0, int: min => min, pick: values => values[0]!, shuffle: values => values },
    onRoleChanged: seat => scheduler?.rescheduleAfterRoleChange(seat),
    onAbilityGranted: grant => scheduler?.enqueueGranted?.(grant),
    onAbilityRevoked: id => scheduler?.removeGranted?.(id),
    activeNightControl: (seat, role, grant) => scheduler?.controlFor(seat, role, grant),
  });
  const ctx = (seat = 1) => factory.buildContext(state.players[seat - 1]!);
  const bus = createDayBus(state, { registry, buildContext: player => factory.buildContext(player), buildGrantedContext: grant => factory.buildGrantedContext!(grant) });
  const claim = (claim: PublicClaim) => bus.emit({ type: 'publicClaim', player: { seat: 1, alive: state.players[0]!.alive }, claim });
  const received = (seat = 1) => state.journal.entries.flatMap(entry => entry.event.type === 'information.received' && entry.event.recipientSeat === seat ? [entry.event.actualMessage] : []);
  const run = async (keepSeats: readonly number[] = []) => {
    scheduler = createNightScheduler(state, registry);
    // Isolate the real philosopher pipeline, retaining all production passive/event behavior.
    for (const player of state.players.slice(1)) if (!keepSeats.includes(player.seat)) scheduler.controlFor(1, state.players[0]!.role).suppress({ seat: player.seat, alive: player.alive });
    await runNight(state, { registry, scheduler, buildContext: request => factory.buildNightContext(request) });
    scheduler = undefined;
  };
  return { registry, state, ctx, memories, factory, bus, claim, received, run, death };
}

it.each([false,true])('acquired Balloonist keeps its own information chain and Philosopher identity (Brewer %s)', async withBrewer => {
  const answers = ['balloonist', ...(withBrewer ? ['balloonist','4'] : []),
    {type:'balloonistPlayer',player:{seat:2}}, {type:'balloonistPlayer',player:{seat:3}}];
  const roles = ['philosopher','fixture','imp',withBrewer ? 'niangjiushi' : 'fixture'];
  const h = harness(answers,roles,[...new Set([...roles,'balloonist'])]);
  await h.run(withBrewer ? [4] : []); h.state.dayNumber++; await h.run();
  expect(h.received()).toEqual([{type:'balloonistPlayer',player:{seat:2}},{type:'balloonistPlayer',player:{seat:3}}]);
  expect(h.state.players[0]!.role).toBe('philosopher');
  expect((h.memories.get(1)?.philosopherAbility as PluginState).balloonist).toEqual({previousSeat:3});
  if (withBrewer) expect(h.ctx(4).gameFlags.get('niangjiushi.balloonist')).toMatchObject({value:'4'});
});

it('acquiring Monk after night one acts that same night and protects a different player', async () => {
  const h = harness(['monk', [2]]);
  await h.run();
  expect(h.state.players[0]!.role).toBe('philosopher');
  const result = await h.death.submit({ target: { seat: 2, alive: true }, source: 'test:demon' as never, sourceSeat: 3, tags: ['demon-ability'] });
  expect(result.actuallyDied).toEqual([]);
  expect(h.state.journal.entries).toContainEqual(expect.objectContaining({ actorSeat: 1, event: expect.objectContaining({ type: 'action.started', role: 'monk', mode: 'actual', sourceRole: 'philosopher' }) }));
});

it('a first-night information ability fires on the actual night the Philosopher acquires it', async () => {
  const h = harness(['chef'], undefined, ['philosopher', 'chef', 'imp', 'fixture'], 3);
  await h.run();
  expect(h.received()).toContainEqual({ type: 'evilNeighborPairs', count: 0 });
  expect(h.state.players[0]!.role).toBe('philosopher');
});

it('acquired Slayer is a real public kill with its own once-per-game use', async () => {
  const h = harness(['slayer'], undefined, ['philosopher', 'slayer', 'imp', 'fixture']);
  await h.run(); h.state.phase = 'day';
  await h.claim({ type: 'slayer', target: 3, intentId: 'philo-shot' });
  expect(h.state.players[2]!.alive).toBe(false);
  expect(h.state.players[0]!.role).toBe('philosopher');
  expect((h.memories.get(1)?.philosopherAbility as PluginState).usesRemaining?.slayer).toBe(0);
});

it('acquired Virgin returns the immediate execution response through the real day bus', async () => {
  const h = harness(['virgin'], undefined, ['philosopher', 'virgin', 'imp', 'fixture']); await h.run(); h.state.phase = 'day';
  const response = await h.bus.emit({ type: 'nomination', nominator: { seat: 2, alive: true }, nominee: { seat: 1, alive: true } });
  expect(response.immediateExecution).toEqual({ seat: 2, alive: true });
});

it('acquired Moonchild survives the Philosopher death lifecycle and kills after a public choice', async () => {
  const h = harness(['moonchild'], undefined, ['philosopher', 'moonchild', 'imp', 'fixture']); await h.run();
  await h.ctx(3).kill({ seat: 1, alive: true });
  h.state.phase = 'day'; h.state.dayNumber = 2;
  await h.bus.emit({ type: 'dawn' });
  await h.claim({ type: 'moonchild', target: 2, intentId: 'philo-moonchild' });
  h.state.phase = 'night'; await h.run();
  expect(h.state.players[1]!.alive).toBe(false);
});

it('acquired Sage triggers from a real Demon kill while keeping Philosopher identity', async () => {
  const h = harness(['sage', { type: 'demonKillerAmongTwo', players: [{ seat: 2 }, { seat: 3 }] }], undefined, ['philosopher', 'sage', 'imp', 'fixture']); await h.run();
  await h.death.submit({ target: { seat: 1, alive: true }, source: 'test:demon' as never, sourceSeat: 3, tags: ['demon-ability'] });
  expect(h.received()).toContainEqual({ type: 'demonKillerAmongTwo', players: [{ seat: 2 }, { seat: 3 }] });
  expect(h.state.players[0]!.role).toBe('philosopher');
});

it('acquired Saint retains its execution-loss verdict through the death cleanup', async () => {
  const h = harness(['saint'], undefined, ['philosopher', 'saint', 'imp', 'fixture']); await h.run(); h.state.phase = 'day';
  await h.death.submit({ target: { seat: 1, alive: true }, source: 'test:execution' as never, sourceSeat: null, tags: ['execution'] });
  const outcome = await evaluateWinCondition(h.state, { registry: h.registry, buildContext: player => h.factory.buildContext(player), buildGrantedContext: grant => h.factory.buildGrantedContext!(grant) }, { trigger: 'execution' });
  expect(outcome.verdict).toMatchObject({ winner: 'evil', reason: 'saint-executed' });
});

it('acquired Recluse forwards identity registration rather than always reading as a good Philosopher', async () => {
  const h = harness(['recluse', { role: 'philosopher', team: 'townsfolk', alignment: 'evil' }], undefined, ['philosopher', 'recluse', 'imp', 'fixture']); await h.run();
  const registered = await h.ctx(2).registration.identity({ seat: 1, alive: true }, 'alignment');
  expect(registered.alignment).toBe('evil');
  expect(h.state.players[0]!.role).toBe('philosopher');
});

it('acquired Undertaker observes the execution already resolved before acquisition', async () => {
  const h = harness(['undertaker'], undefined, ['philosopher', 'undertaker', 'imp', 'fixture']);
  h.state.phase = 'day'; await executeSeat(h.state, 2, { bus: h.bus, deathResolver: h.death });
  h.state.phase = 'night';
  await h.run();
  expect(h.received()).toContainEqual({ type: 'executedRole', player: { seat: 2 }, role: 'fixture' });
});

it('a poisoned choice never becomes a real Soldier ability after the Philosopher recovers', async () => {
  const h = harness(['soldier'], undefined, ['philosopher', 'soldier', 'imp', 'fixture']);
  let effect!: import('@ticktale/core').EffectId;
  await h.ctx(4).update(draft => { effect = draft.effects.create({ target: 1, kind: 'poisoned' }); });
  await h.run(); await h.ctx(4).update(draft => draft.effects.end(effect));
  await h.death.submit({ target: { seat: 1, alive: true }, source: 'test:demon' as never, sourceSeat: 3, tags: ['demon-ability'] });
  expect(h.state.players[0]!.alive).toBe(false);
});

it('acquiring Drunk preserves the Philosopher true identity and never grants the imagined Soldier immunity', async () => {
  const h = harness(['drunk', 'soldier'], undefined, ['philosopher', 'drunk', 'soldier', 'imp', 'fixture']);
  await h.run();
  expect(h.state.players[0]!.role).toBe('philosopher');
  expect(h.ctx().self.status.drunk).toBe(true);
  expect(h.received()).toContainEqual({ type: 'identity', role: 'soldier', alignment: 'good' });
  await h.death.submit({ target: { seat: 1, alive: true }, source: 'test:demon' as never, sourceSeat: 3, tags: ['demon-ability'] });
  expect(h.state.players[0]!.alive).toBe(false);
});

it('acquiring Lunatic simulates Demon choices and privately forwards them without changing true alignment', async () => {
  const h = harness(['lunatic', 'imp', [2]], undefined, ['philosopher', 'lunatic', 'imp', 'fixture']);
  await h.run();
  // This small-game fixture skips setup information; the following night has a fake kill.
  h.state.dayNumber = 2; await h.run();
  expect(h.state.players[0]!.role).toBe('philosopher');
  expect(h.state.players[0]!.alignment).toBe('good');
  expect(h.state.players[1]!.alive).toBe(true);
  expect(h.received()).toContainEqual({ type: 'identity', role: 'imp', alignment: 'evil' });
  expect(h.received(3)).toContainEqual({ type: 'lunaticChoice', player: { seat: 1 }, targets: [{ seat: 2 }] });
});

it('changing away from Philosopher ends acquired Monk protection and invalidates its bound context', async () => {
  const h = harness(['monk', [2]], undefined, ['philosopher', 'monk', 'imp', 'fixture']);
  await h.run();
  const grant = h.state.grantedAbilities!.find(item => item.role === 'monk')!;
  const borrowed = h.factory.buildGrantedContext!(grant);
  expect(borrowed.ability.active).toBe(true);
  await h.ctx(4).changeRole({ seat: 1, alive: true }, 'fixture');
  expect(borrowed.ability.active).toBe(false);
  await h.death.submit({ target: { seat: 2, alive: true }, source: 'test:demon' as never, sourceSeat: 3, tags: ['demon-ability'] });
  expect(h.state.players[1]!.alive).toBe(false);
});

it('multiple poison and recovery cycles suspend and resume exactly one duplicate-role drunkenness', async () => {
  const h = harness(['soldier'], ['philosopher', 'soldier', 'imp', 'fixture'], ['philosopher', 'soldier', 'imp', 'fixture']); await h.run();
  for (let index = 0; index < 3; index++) {
    let effect!: import('@ticktale/core').EffectId;
    await h.ctx(4).update(draft => { effect = draft.effects.create({ target: 1, kind: 'poisoned' }); });
    expect(h.ctx(2).self.status.drunk).toBe(false);
    await h.ctx(4).update(draft => draft.effects.end(effect));
    expect(h.ctx(2).self.status.drunk).toBe(true);
  }
  expect(h.state.players[1]!.status.effects.filter(effect => effect.state === 'active' && effect.kind === 'drunk')).toHaveLength(1);
});

it('a resurrected Philosopher obtains a fresh limited-use ability without inheriting the old Slayer use', async () => {
  const h = harness(['slayer', 'seamstress', [2, 4]], undefined, ['philosopher', 'slayer', 'seamstress', 'imp', 'fixture']);
  await h.run(); h.state.phase = 'day'; await h.claim({ type: 'slayer', target: 3, intentId: 'first-life' });
  await h.ctx(4).kill({ seat: 1, alive: true }); await h.ctx(4).revive({ seat: 1, alive: false });
  h.state.phase = 'night'; h.state.dayNumber = 2; await h.run();
  expect(h.received()).toContainEqual({ type: 'sameAlignment', players: [{ seat: 2 }, { seat: 4 }], yes: true });
  expect((h.memories.get(1)?.philosopherAbility as PluginState).usesRemaining?.seamstress).toBe(0);
});

it('Chambermaid at 312 detects the Mathematician who will wake at 316', async () => {
  const h = harness([[1, 3], { reference: { type: 'abilityMalfunctionCount', count: 0 }, message: { type: 'abilityMalfunctionCount', count: 0 } }], ['mathematician', 'chambermaid', 'fixture', 'fixture'], ['mathematician', 'chambermaid', 'fixture']);
  await h.run([2]);
  expect(h.received(2)).toContainEqual({ type: 'wokeCount', count: 1 });
  const information = h.state.journal.entries.filter(entry => entry.event.type === 'information.received');
  expect(information.map(entry => entry.event.type === 'information.received' ? entry.event.displayRole : '')).toEqual(['chambermaid', 'mathematician']);
});

it('Chambermaid also detects a previously acquired Mathematician ability on a Philosopher', async () => {
  const h = harness(['mathematician', { reference: { type: 'abilityMalfunctionCount', count: 0 }, message: { type: 'abilityMalfunctionCount', count: 0 } }, [1, 4], { reference: { type: 'abilityMalfunctionCount', count: 0 }, message: { type: 'abilityMalfunctionCount', count: 0 } }], ['philosopher', 'chambermaid', 'imp', 'fixture'], ['philosopher', 'chambermaid', 'mathematician', 'imp', 'fixture']);
  await h.run(); h.state.dayNumber = 2;
  await h.run([2]);
  expect(h.received(2)).toContainEqual({ type: 'wokeCount', count: 1 });
});

it('both twin alignments changing to the same side triggers a new opposite partner', async () => {
  const h = harness([[2], [4]], ['eviltwin', 'fixture', 'imp', 'fixture'], ['eviltwin', 'fixture', 'imp']);
  await h.registry.get('eviltwin')!.hooks.onSetup!(h.ctx());
  await h.ctx(3).changeAlignment({ seat: 2, alive: true }, 'evil');
  await h.registry.get('eviltwin')!.hooks.winCondition!(h.ctx(), { trigger: 'death', current: { winner: 'good', reason: 'all-demons-dead' } });
  expect((h.ctx().state.evilTwin as { seat: number }).seat).toBe(4);
});

it('Klutz may make a fresh choice on a later death after resurrection', async () => {
  const h = harness([], ['klutz', 'fixture', 'imp', 'fixture'], ['klutz', 'fixture', 'imp']);
  await h.ctx(3).kill({ seat: 1, alive: true }); h.state.phase = 'day';
  recordGameEvent(h.state, { audience: { kind: 'public' }, event: { type: 'life.announced', seat: 1, alive: false } });
  await h.claim({ type: 'custom', tag: 'klutz', text: '2' });
  await h.ctx(4).revive({ seat: 1, alive: false });
  recordGameEvent(h.state, { audience: { kind: 'public' }, event: { type: 'life.announced', seat: 1, alive: true } });
  await h.ctx(3).kill({ seat: 1, alive: true });
  recordGameEvent(h.state, { audience: { kind: 'public' }, event: { type: 'life.announced', seat: 1, alive: false } });
  await h.claim({ type: 'custom', tag: 'klutz', text: '3' });
  expect(await h.registry.get('klutz')!.hooks.winClaim!(h.ctx(), { trigger: 'publicClaim', current: null })).toMatchObject({ winner: 'evil' });
});
