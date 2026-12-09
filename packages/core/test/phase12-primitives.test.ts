import { expect, it } from 'vitest';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';
import { createTestHost } from './production-test-host.js';
import { createDayBus } from '../src/day/day-bus.js';
import { executeSeat } from '../src/day/execution.js';
import { createStubDecisionGateway } from '../src/testing/stub-decision-gateway.js';
import { evaluateWinCondition } from '../src/rules/win-condition.js';

it('applies declared reception eligibility to both role and system private information', async () => {
  const plugins = [
    { id: 'sender', team: 'townsfolk', hooks: {} },
    { id: 'concealed', team: 'minion', hooks: {}, informationReception: () => false },
    { id: 'recipient', team: 'minion', hooks: {} },
  ] as unknown as CharacterPlugin[];
  const state = testState('night', 0, plugins.map((plugin, index) => testPlayer(index + 1, { role: plugin.id })));
  const host = createTestHost(state, makeRegistry(plugins));
  await host.factory.buildContext(state.players[0]!).informAbilityPlayer({ seat: 2, alive: true }, { type: 'roleInPlay', role: 'sender' });
  await host.factory.runSystemAction('test-system', {
    key: 'notice', actorSeat: 1, order: 1,
    run: async ctx => ctx.inform([2, 3], { type: 'roleInPlay', role: 'sender' }),
  }, 'notice');
  expect(state.journal.entries.filter(entry => entry.event.type === 'information.received')
    .map(entry => entry.audience)).toEqual([{ kind: 'seat', seat: 3 }]);
});

it('runs global transforms after constraints and resolves individuals last', async () => {
  const calls: string[] = [];
  const plugins = [{ id: 'transform', team: 'outsider', hooks: {
    winTransform: (_ctx: unknown, verdict: { winner: string }) => { calls.push('transform'); return { ...verdict, winner: 'evil' }; },
  } }, { id: 'constraint', team: 'minion', hooks: {
    winCondition: () => { calls.push('constraint'); return { winner: 'good', reason: 'constraint' }; },
    onFinalVerdict: (_ctx: unknown, verdict: object) => { calls.push('individual'); return { ...verdict, playerVerdicts: { 2: 'win' } }; },
  } }] as unknown as CharacterPlugin[];
  const registry = makeRegistry(plugins);
  const state = testState('day', 1, plugins.map((plugin, index) => testPlayer(index + 1, { role: plugin.id })));
  const host = createTestHost(state, registry);
  const result = await evaluateWinCondition(state, { registry, buildContext: host.factory.buildContext }, { trigger: 'death', base: { winner: 'evil', reason: 'base' } });
  expect(calls).toEqual(['constraint', 'transform', 'individual']);
  expect(result.verdict).toMatchObject({ winner: 'evil', playerVerdicts: { 2: 'win' } });
});

it('lets the storyteller review granted choices before final target reactions', async () => {
  const seen: number[] = [];
  const registry = makeRegistry([
    { id: 'source', team: 'townsfolk', hooks: {} },
    { id: 'extra', team: 'minion', hooks: {} },
    { id: 'target', team: 'townsfolk', hooks: { onChosen: async ctx => { seen.push(ctx.self.seat); } } },
  ]);
  const state = testState('night', 0, ['source', 'target', 'target'].map((role, index) => testPlayer(index + 1, { role })));
  const gateway = createStubDecisionGateway([[2], { confirmed: false }, [3], { confirmed: true }]);
  const host = createTestHost(state, registry, gateway);
  const grant = await host.factory.buildContext(state.players[0]!).grantAbility!({ role: 'extra', allowStorytellerOverrideChoice: true });
  const chosen = await host.factory.buildGrantedContext!(grant).choose.player({ prompt: 'choose', candidates: state.players });
  expect(chosen.seat).toBe(3);
  expect(seen).toEqual([3]);
});

it('keeps self-inflicted granted-ability malady local to the granted instance', async () => {
  const registry = makeRegistry(['source', 'carrier', 'extra'].map(id => ({ id, team: 'townsfolk', hooks: {} })));
  const state = testState('night', 0, [testPlayer(1, { role: 'source' }), testPlayer(2, { role: 'carrier' })]);
  const host = createTestHost(state, registry);
  const grant = await host.factory.buildContext(state.players[0]!).grantAbility!({ seat: 2, role: 'extra', impairmentMode: 'granter' });
  const extra = host.factory.buildGrantedContext!(grant);
  await extra.update(draft => { draft.effects.create({ target: 2, kind: 'drunk' }); });
  expect(extra.ability.impaired).toBe(true);
  expect(host.factory.buildContext(state.players[1]!).ability.impaired).toBe(false);
});

it('uses external registration in both direct reads and pure candidate plans', async () => {
  const registry = makeRegistry([
    { id: 'mask', team: 'townsfolk', hooks: { passive: {
      externalIdentityRegistration: (_ctx: unknown, target: { seat: number }, event: { reading: string }, current: object) =>
        target.seat === 2 && event.reading === 'alignment' ? { ...current, alignment: 'evil' } : current,
    } } } as unknown as CharacterPlugin,
    { id: 'target', team: 'townsfolk', hooks: {} },
  ]);
  const state = testState('night', 0, [testPlayer(1, { role: 'mask' }), testPlayer(2, { role: 'target' })]);
  const host = createTestHost(state, registry);
  const ctx = host.factory.buildContext(state.players[0]!);
  expect(await ctx.registration.identity({ seat: 2, alive: true }, 'alignment')).toMatchObject({ alignment: 'evil' });
  const plan = await ctx.registration.prepare([{ player: { seat: 2, alive: true }, reading: 'alignment' }]);
  expect(plan.queries[0]?.candidates).toEqual([expect.objectContaining({ alignment: 'evil' })]);
});

it('suspends a declared silence when its source is impaired without poisoning the target', async () => {
  const registry = makeRegistry([
    { id: 'source', team: 'townsfolk', hooks: {} },
    { id: 'target', team: 'minion', hooks: {} },
  ]);
  const state = testState('night', 0, [testPlayer(1, { role: 'source' }), testPlayer(2, { role: 'target' })]);
  const host = createTestHost(state, registry);
  const source = host.factory.buildContext(state.players[0]!);
  await (source as unknown as { silenceAbility(target: { seat: number; alive: boolean }): Promise<void> }).silenceAbility({ seat: 2, alive: true });
  expect(host.factory.buildContext(state.players[1]!).ability.active).toBe(false);
  expect(host.factory.buildContext(state.players[1]!).self.status.poisoned).toBe(false);
  await source.update(draft => { draft.effects.create({ target: 1, kind: 'drunk' }); });
  expect(host.factory.buildContext(state.players[1]!).ability.active).toBe(true);
});

it('fixes execution identity before death reactions and distinguishes prevented execution', async () => {
  const events: unknown[] = [];
  const registry = makeRegistry([
    { id: 'executee', team: 'townsfolk', hooks: { onDeath: async ctx => { await ctx.changeRole(ctx.self, 'changed'); } } },
    { id: 'changed', team: 'outsider', hooks: {} },
    { id: 'observer', team: 'townsfolk', hooks: { onExecution: async (_ctx, event) => { events.push(event); } } },
    { id: 'protected', team: 'townsfolk', hooks: { passive: { deathImmunity: (ctx, intent) => intent.target.seat === ctx.self.seat } } },
  ]);
  const state = testState('day', 1, ['executee', 'observer', 'protected'].map((role, index) => testPlayer(index + 1, { role })));
  const host = createTestHost(state, registry);
  const bus = createDayBus(state, { registry, buildContext: host.factory.buildContext });
  await executeSeat(state, 1, { bus, registry, deathResolver: host.deathResolver });
  expect(events[0]).toMatchObject({ died: true, deceasedIdentity: { role: 'executee', team: 'townsfolk', alignment: 'good' } });
  await executeSeat(state, 3, { bus, registry, deathResolver: host.deathResolver });
  expect(events[1]).toMatchObject({ died: false });
  expect(events[1]).not.toHaveProperty('deceasedIdentity');
});

it('suppresses primary day listeners and vote modifiers while silence is effective', async () => {
  let calls = 0;
  const registry = makeRegistry([
    { id: 'source', team: 'townsfolk', hooks: {} },
    { id: 'target', team: 'minion', hooks: {
      onDawn: async () => { calls++; },
      passive: { voteSettlement: async () => { calls++; return true; } },
    } },
  ]);
  const state = testState('day', 1, [testPlayer(1, { role: 'source' }), testPlayer(2, { role: 'target' })]);
  const host = createTestHost(state, registry);
  const source = host.factory.buildContext(state.players[0]!);
  await source.silenceAbility!({ seat: 2, alive: true });
  const bus = createDayBus(state, { registry, buildContext: host.factory.buildContext });
  await bus.emit({ type: 'dawn' });
  expect(await bus.settleVotes({ nominator: { seat: 1, alive: true }, nominee: { seat: 2, alive: true }, ballots: [] })).toBe(false);
  expect(calls).toBe(0);
  await source.releaseSilencedAbilities!();
  await bus.emit({ type: 'dawn' });
  expect(calls).toBe(1);
});

it('invalidates prepared registration when the source of an external registration is revoked', async () => {
  const registry = makeRegistry([
    { id: 'source', team: 'townsfolk', hooks: {} },
    { id: 'target', team: 'townsfolk', hooks: {} },
    { id: 'mask', team: 'townsfolk', hooks: { passive: {
      externalIdentityRegistration: (_ctx, _target, event, identity) => event.reading === 'alignment'
        ? { ...identity, alignment: 'evil' } : identity,
    } } },
  ]);
  const state = testState('night', 0, [testPlayer(1, { role: 'source' }), testPlayer(2, { role: 'target' })]);
  const host = createTestHost(state, registry);
  const ctx = host.factory.buildContext(state.players[0]!);
  const grant = await ctx.grantAbility!({ role: 'mask' });
  const plan = await ctx.registration.prepare([{ player: { seat: 2, alive: true }, reading: 'alignment' }]);
  expect(plan.queries[0]!.candidates[0]!.alignment).toBe('evil');
  await ctx.revokeAbility!(grant.id);
  await expect(ctx.registration.commit(plan, plan.queries.map(query => ({ queryId: query.id, identity: query.candidates[0]! })))).rejects.toThrow('stale');
});

it('captures execution identity at actual death after will-death changes and before death reactions', async () => {
  let observed: unknown;
  const registry = makeRegistry([
    { id: 'before', team: 'townsfolk', hooks: { onWillDeath: async ctx => { await ctx.changeRole(ctx.self, 'at-death'); return false; } } },
    { id: 'at-death', team: 'outsider', hooks: { onDeath: async ctx => { await ctx.changeRole(ctx.self, 'after'); } } },
    { id: 'after', team: 'townsfolk', hooks: {} },
    { id: 'observer', team: 'townsfolk', hooks: { onExecution: async (_ctx, event) => { observed = event.deceasedIdentity; } } },
  ]);
  const state = testState('day', 1, [testPlayer(1, { role: 'before' }), testPlayer(2, { role: 'observer' })]);
  const host = createTestHost(state, registry);
  const bus = createDayBus(state, { registry, buildContext: host.factory.buildContext });
  await executeSeat(state, 1, { bus, registry, deathResolver: host.deathResolver });
  expect(state.players[0]!.role).toBe('after');
  expect(observed).toEqual({ role: 'at-death', team: 'outsider', alignment: 'good' });
});
