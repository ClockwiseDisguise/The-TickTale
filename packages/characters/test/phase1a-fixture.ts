import { createContextFactory, createDeathResolver, createInteractionRegistry, runNight, statusOf, type CharacterPlugin, type EffectId, type InteractionRule, type NightContext, type PluginState } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { makeRegistry, testPlayer, testState } from '../../core/test/night-test-kit.js';

/** Exercises production status, death, choice, registration and borrowed-context wiring. */
export function phase1aFixture(plugin: CharacterPlugin, answers: readonly unknown[] = [], extras: readonly CharacterPlugin[] = [], interactions: readonly InteractionRule[] = []) {
  const registry = Object.assign(makeRegistry([plugin,
    ...['target', 'other', 'controller'].map(id => ({ id, team: 'townsfolk' as const, hooks: {} })),
    { id: 'imp', team: 'demon' as const, hooks: {} }, { id: 'poisoner', team: 'minion' as const, hooks: {} }, ...extras]),
    { interactions: createInteractionRegistry(interactions, 'phase1a-test') });
  const state = testState('night', 0, [testPlayer(1, { role: plugin.id, alignment: plugin.team === 'demon' ? 'evil' : 'good' }),
    testPlayer(2, { role: 'target' }), testPlayer(3, { role: 'other' }), testPlayer(4, { role: 'poisoner', alignment: 'evil' }),
    testPlayer(5, { role: 'imp', alignment: 'evil' }), testPlayer(6, { role: 'controller' })]);
  let factory!: ReturnType<typeof createContextFactory>;
  const deathResolver = createDeathResolver(state, { registry, buildContext: player => factory.buildContext(player) });
  factory = createContextFactory({ state, registry, deathResolver, gateway: createStubDecisionGateway(answers, { autoConfirm: true }),
    pluginStates: new Map<number, PluginState>(state.players.map(p => [p.seat, {}])),
    random: { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items } });
  const player = (seat: number) => state.players[seat - 1]!;
  const ctx = (seat = 1) => factory.buildContext(player(seat));
  const night = (seat = 1, number = 1) => factory.buildNightContext({ owner: player(seat), role: player(seat).role, nightNumber: number,
    night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} } }, { tags: registry.get(player(seat).role)?.team === 'demon' ? ['demon-ability'] : [] });
  const bound = (mode: 'actual' | 'simulated', number = 1): NightContext => {
    if (mode === 'simulated') return Object.assign(ctx().simulate(plugin.id, ['simulated']), { nightNumber: number });
    const grant = { id: `${state.gameId}:grant:bound:${(state.grantedAbilities?.length ?? 0) + 1}` as never, seat: 1, role: plugin.id, mode: 'actual' as const, statePath: ['borrowed'] as const, impairmentMode: 'owner' as const };
    (state.grantedAbilities ??= []).push(grant);
    return Object.assign(factory.buildGrantedContext!(grant), { nightNumber: number });
  };
  const first = () => plugin.hooks.onFirstNight ? plugin.hooks.onFirstNight(night()) : plugin.hooks.onSetup?.(ctx());
  const run = () => runNight(state, { registry, buildContext: request => factory.buildNightContext(request) });
  const afflict = async (seat: number, kind: 'drunk' | 'poisoned') => { let effect!: EffectId; await ctx(6).update(d => { effect = d.effects.create({ target: seat, kind }); }); return effect; };
  const end = (id: EffectId) => ctx(6).update(d => { d.effects.end(id); });
  const received = (seat = 1) => state.journal.entries.flatMap(e => e.event.type === 'information.received' && e.event.recipientSeat === seat ? [e.event.actualMessage] : []);
  const kill = (seat: number, execution = false) => deathResolver.submit({ target: player(seat), source: 'test' as never, sourceSeat: null, tags: execution ? ['execution'] : [] });
  return { registry, state, factory, player, ctx, night, bound, first, run, afflict, end, received, kill, status: (seat: number) => statusOf(player(seat)) };
}
